/**
 * web-76c: cómo se arma lo que recibe el LLM, igual en el worker (`workers/message.worker.ts`) y en la
 * vista previa (`routes/agents.ts`).
 *
 * El caché de prompts (Anthropic explícito; OpenAI y OpenRouter automático por prefijo) solo se
 * reaprovecha si el prefijo no cambia: herramientas → system → historial. Por eso:
 *  - el system lleva solo lo que es igual en toda la conversación, con las reglas de la plataforma al
 *    final y una sola vez (web-71c);
 *  - lo que cambia en cada mensaje (valores capturados, RAG, aviso fuera de horario, bloque de derivación
 *    con el nombre del cliente) va en el bloque del turno, dentro del mensaje nuevo del cliente
 *    (`ChatMessage.turnContext`). Ese bloque nunca se guarda en `messages` ni en el historial.
 */
import sharp from 'sharp';
import type { ChatMessage, ContentPart, ToolDefinition } from './llm.service';
import { buildContactValuesBlock } from '@gensmart/shared';
import { withPlatformRules } from './platform-rules.service';

export const TURN_CONTEXT_NOTICE =
  'Internal platform information for this turn (it was not written by the customer; use it, but never quote it literally):';
export const TURN_CONTEXT_OPEN = '<contexto_del_turno>';
export const TURN_CONTEXT_CLOSE = '</contexto_del_turno>';

type Block = string | null | undefined | false;

function present(blocks: Block[]): string[] {
  return blocks.filter((b): b is string => typeof b === 'string' && b.trim() !== '');
}

/** Los bloques del system estable, en orden, separados por una línea en blanco. */
export function joinPromptBlocks(blocks: Block[]): string {
  return present(blocks).join('\n\n');
}

/** System estable: los bloques en orden y las reglas de la plataforma al final, una sola vez. */
export function buildStableSystem(blocks: Block[]): string {
  return withPlatformRules(joinPromptBlocks(blocks));
}

/**
 * web-76d: el system en dos partes, igual en el worker y en la vista previa.
 *  - `system`: estable por agente (herramientas + esto llevan la marca de 1 hora). No contiene nada del
 *    cliente ni de la conversación: las variables `{{contacto.…}}` quedan escritas tal cual.
 *  - `conversationSystem`: lo que es igual en toda la conversación pero distinto entre conversaciones
 *    (valores de las variables de contacto que el system usa, contexto del anuncio). Va después, sin marca
 *    propia. undefined si no hay nada (Anthropic rechaza un bloque de texto vacío).
 */
export interface SystemParts {
  system: string;
  conversationSystem: string | undefined;
}

export function buildSystemParts(input: {
  stableBlocks: Block[];
  /** Teléfono del cliente (worker: `channel_metadata.wa_from`; vista previa: número de ejemplo) o null. */
  contactPhone: string | null;
  /** Otros bloques por conversación (contexto del anuncio…). */
  conversationBlocks?: Block[];
}): SystemParts {
  const system = buildStableSystem(input.stableBlocks);
  const parts = present([buildContactValuesBlock(system, { phone: input.contactPhone }), ...(input.conversationBlocks ?? [])]);
  return { system, conversationSystem: parts.length > 0 ? parts.join('\n\n') : undefined };
}

/** El system completo como un solo texto (proveedores sin bloques, estimación de tokens). */
export function joinSystemParts(system: string | undefined, conversationSystem: string | undefined): string {
  return present([system, conversationSystem]).join('\n\n');
}

/** El bloque del turno, o undefined si no hay nada que cambie en este mensaje. */
export function buildTurnContext(blocks: Block[]): string | undefined {
  const parts = present(blocks);
  if (parts.length === 0) return undefined;
  return `${TURN_CONTEXT_NOTICE}\n${TURN_CONTEXT_OPEN}\n${parts.join('\n\n')}\n${TURN_CONTEXT_CLOSE}`;
}

/** Herramientas en orden determinista (por nombre): el mismo prefijo en cada llamada. */
export function sortToolDefinitions<T extends Pick<ToolDefinition, 'name'>>(tools: T[]): T[] {
  return [...tools].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// ── Tope de tokens de entrada ────────────────────────────────────────────────

/** Haiku 5.5 cobra 5 veces más por encima de 100.000 tokens de prompt: se recorta antes de 90.000. */
export const INPUT_TOKEN_BUDGET = 90_000;
export const CHARS_PER_TOKEN = 3.5;
export const TOKENS_PER_IMAGE = 1_500;

function contentChars(content: string | ContentPart[]): { chars: number; images: number } {
  if (typeof content === 'string') return { chars: content.length, images: 0 };
  let chars = 0;
  let images = 0;
  for (const p of content) {
    if (p.type === 'text') chars += p.text.length;
    else images++;
  }
  return { chars, images };
}

function messageTokens(m: ChatMessage): number {
  const { chars, images } = contentChars(m.content);
  let total = chars + (m.turnContext?.length ?? 0);
  for (const tc of m.toolCalls ?? []) total += tc.name.length + JSON.stringify(tc.arguments).length;
  for (const tr of m.toolResults ?? []) total += tr.content.length;
  return total / CHARS_PER_TOKEN + images * TOKENS_PER_IMAGE;
}

/** Estimación gruesa de los tokens de entrada (caracteres / 3,5 + ~1.500 por imagen). */
export function estimateInputTokens(system: string, tools: ToolDefinition[] | undefined, messages: ChatMessage[]): number {
  const fixed = (system.length + (tools && tools.length > 0 ? JSON.stringify(tools).length : 0)) / CHARS_PER_TOKEN;
  return Math.ceil(fixed + messages.reduce((acc, m) => acc + messageTokens(m), 0));
}

/**
 * Quita los mensajes más viejos del historial hasta quedar por debajo del presupuesto. Nunca toca el
 * system ni el último mensaje. No deja un resultado de herramienta sin su llamada al principio.
 */
export function fitMessagesToBudget(
  system: string,
  tools: ToolDefinition[] | undefined,
  messages: ChatMessage[],
  budget = INPUT_TOKEN_BUDGET
): { messages: ChatMessage[]; dropped: number; estimate: number } {
  let estimate = estimateInputTokens(system, tools, messages);
  if (estimate <= budget || messages.length <= 1) return { messages, dropped: 0, estimate };
  const out = [...messages];
  let dropped = 0;
  const dropFirst = () => {
    const m = out.shift()!;
    dropped++;
    estimate -= messageTokens(m);
  };
  while (out.length > 1 && estimate > budget) dropFirst();
  // Un tool_result sin su tool_use (o una respuesta del asistente suelta al principio) no sirve: fuera.
  while (out.length > 1 && (out[0]!.toolResults?.length || out[0]!.role !== 'user')) dropFirst();
  return { messages: out, dropped, estimate: Math.ceil(estimate) };
}

// ── Imágenes para el LLM ─────────────────────────────────────────────────────

export const LLM_IMAGE_MAX_SIDE = 1024;
export const LLM_IMAGE_JPEG_QUALITY = 85;

/**
 * Copia reducida de una imagen solo para el LLM (máx. 1024 px de lado mayor, JPEG calidad 85). Lo que se
 * guarda o se muestra no cambia. Si sharp no la puede leer, devuelve la original.
 */
export async function resizeImageForLlm(img: { mimeType: string; data: string }): Promise<{ mimeType: string; data: string }> {
  try {
    const out = await sharp(Buffer.from(img.data, 'base64'), { animated: false })
      .rotate()
      .resize({ width: LLM_IMAGE_MAX_SIDE, height: LLM_IMAGE_MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: LLM_IMAGE_JPEG_QUALITY })
      .toBuffer();
    return { mimeType: 'image/jpeg', data: out.toString('base64') };
  } catch {
    return img;
  }
}

// ── Resultados de herramientas ───────────────────────────────────────────────

export const TOOL_RESULT_MAX_CHARS = 12_000;

/** Recorta un resultado de herramienta muy largo dentro de la misma respuesta. */
export function capToolResult(result: string, max = TOOL_RESULT_MAX_CHARS): string {
  if (result.length <= max) return result;
  return `${result.slice(0, max)}\n[resultado recortado: ${result.length} caracteres]`;
}

/** Campos de catálogo (WooCommerce, Tiendanube, Venndelo…) que el agente no usa para vender. */
const CATALOG_DROP_KEYS = new Set([
  'meta_data',
  'metafields',
  '_links',
  'yoast_head',
  'yoast_head_json',
  'seo_title',
  'seo_description',
]);
const CATALOG_HTML_KEYS = new Set(['description', 'short_description', 'body_html']);
export const CATALOG_DESCRIPTION_MAX_CHARS = 600;

function stripHtml(s: string): string {
  return s
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pruneCatalogValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(pruneCatalogValue);
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (CATALOG_DROP_KEYS.has(k)) continue;
    if (CATALOG_HTML_KEYS.has(k) && typeof v === 'string') {
      const text = /<[a-z!/][^>]*>/i.test(v) ? stripHtml(v) : v;
      out[k] = text.length > CATALOG_DESCRIPTION_MAX_CHARS ? `${text.slice(0, CATALOG_DESCRIPTION_MAX_CHARS)}…` : text;
      continue;
    }
    out[k] = pruneCatalogValue(v);
  }
  return out;
}

/**
 * Resultado de una herramienta MCP de catálogo, sin lo que el agente no usa: metadatos, enlaces internos
 * de la API, campos SEO y el HTML de las descripciones (queda el texto, hasta 600 caracteres). Nombre,
 * precio, stock, variantes, enlace e imágenes no se tocan. Si no es JSON, se devuelve igual.
 */
export function pruneCatalogResult(result: string): string {
  const trimmed = result.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return result;
  try {
    const pruned = JSON.stringify(pruneCatalogValue(JSON.parse(trimmed)));
    return pruned.length < trimmed.length ? pruned : result;
  } catch {
    return result;
  }
}
