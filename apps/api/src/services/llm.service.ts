import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { estimateLlmCallCostUsd } from '@gensmart/shared';

/**
 * web-80: catálogo de los modelos de los agentes = `AGENT_LLM_MODELS` (los mismos en todos los planes y con
 * clave propia). Sonnet 5, Sonnet 4, Haiku 4.5 y GPT-4o se quitaron; un agente que aún los tenga responde
 * con Haiku 5.5 (`resolveAgentLlmModel` en el worker y en el chat de prueba).
 */
export const LLM_MODELS = {
  openai: {
    'gpt-4o-mini': { name: 'GPT-4o Mini', plans: ['solo', 'starter', 'pro', 'enterprise'] },
  },
  anthropic: {
    'claude-haiku-5-5': { name: 'Claude Haiku 5.5', plans: ['solo', 'starter', 'pro', 'enterprise'] },
  },
  openrouter: {
    'z-ai/glm-4.6': { name: 'GLM-4.6', plans: ['solo', 'starter', 'pro', 'enterprise'] },
    'deepseek/deepseek-v3.2': { name: 'DeepSeek V3.2', plans: ['solo', 'starter', 'pro', 'enterprise'] },
  },
} as const;

// ── Vision / Multimodal types ─────────────────────────────────────────────────

export interface TextPart {
  type: 'text';
  text: string;
}

export interface ImagePart {
  type: 'image';
  mimeType: string;  // 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif'
  data: string;       // base64-encoded image data (NO data: URI prefix)
}

export type ContentPart = TextPart | ImagePart;

/** Models that support image/vision input */
const VISION_MODELS = new Set([
  'gpt-4o',
  'claude-sonnet-5',
  // web-76b: Haiku 4.5 y 5.5 aceptan imágenes ("Text and images → text", platform.claude.com/docs/en/models/haiku-5-5/overview)
  'claude-haiku-4-5-20251001',
  'claude-haiku-5-5',
  'claude-sonnet-4-20250514', // legacy
]);

/**
 * Anthropic models that no longer accept the `temperature` parameter.
 * Verified empirically: Sonnet 5 returns 400 invalid_request_error when temperature is present.
 * TODO: verify Opus 4.7/4.8 and Fable 5 when we start using them.
 */
const ANTHROPIC_MODELS_WITHOUT_TEMPERATURE = new Set<string>([
  'claude-sonnet-5',
  // web-76b: la ficha del modelo dice "Omit `temperature`, `top_p`, and `top_k`."
  'claude-haiku-5-5',
]);

function anthropicModelSupportsTemperature(model: string): boolean {
  return !ANTHROPIC_MODELS_WITHOUT_TEMPERATURE.has(model);
}

export function supportsVision(provider: string, model: string): boolean {
  void provider;
  return VISION_MODELS.has(model);
}

/** Extract plain text from string or ContentPart[] */
export function getTextContent(content: string | ContentPart[]): string {
  if (typeof content === 'string') return content;
  return content
    .filter((p): p is TextPart => p.type === 'text')
    .map((p) => p.text)
    .join('\n');
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string | ContentPart[];
  // For tool call responses (assistant message that invoked tools)
  toolCalls?: ToolCall[];
  // For tool result messages
  toolResults?: Array<{
    toolCallId: string;
    content: string;
  }>;
  /**
   * web-76c: bloque del turno (lo que cambia en cada mensaje: valores capturados, RAG, horario…). Solo en el
   * mensaje nuevo del cliente; va delante de su texto y nunca se guarda ni entra en el historial.
   */
  turnContext?: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ChatParams {
  provider: 'openai' | 'anthropic' | 'openrouter';
  model: string;
  messages: ChatMessage[];
  tools?: ToolDefinition[];
  temperature?: number;
  maxTokens?: number;
  system?: string;
  /**
   * web-76c: el system es estable en toda la conversación (lo que cambia va en `turnContext`). En Anthropic,
   * herramientas y system se cachean 1 hora. Sin esto, el system va como string y las herramientas con
   * caché de 5 minutos, como antes.
   */
  cacheSystem?: boolean;
  /**
   * web-76d: parte del system igual en toda la conversación pero distinta entre conversaciones (valores de
   * las variables de contacto, anuncio). Va después de `system`: en Anthropic como bloque aparte sin marca
   * de caché; en los demás proveedores, concatenada con "\n\n".
   */
  conversationSystem?: string;
  byoApiKey?: string; // BYO key overrides system key (Enterprise)
  /**
   * web-99c: Anthropic sin razonamiento (`thinking: {type: "disabled"}`). Haiku 5.5 piensa por defecto y ese
   * razonamiento consume `max_tokens`: para salidas cortas (un JSON) la respuesta se cortaba. Solo con el
   * esfuerzo por defecto (la API lo acepta en `high` o menos). Los demás proveedores lo ignoran.
   */
  disableThinking?: boolean;
}

export interface ChatResponse {
  content: string;
  toolCalls?: ToolCall[];
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    /** web-76b: entrada sin caché (Anthropic: input_tokens; OpenAI/OpenRouter: prompt_tokens). */
    inputTokens?: number;
    /** web-76b: Anthropic cache_read_input_tokens (0 en otros proveedores). */
    cacheReadTokens?: number;
    /** web-76b: Anthropic cache_creation_input_tokens (0 en otros proveedores). */
    cacheWriteTokens?: number;
    /** web-76c: desglose de Anthropic (usage.cache_creation), si viene. */
    cacheWrite5mTokens?: number;
    cacheWrite1hTokens?: number;
    /** web-76c: costo estimado de esta llamada en USD (tabla de `@gensmart/shared`); null si no hay precio. */
    costUsd?: number | null;
  };
  finishReason: string;
}

function getOpenAIClient(byoKey?: string): OpenAI {
  return new OpenAI({ apiKey: byoKey ?? process.env['OPENAI_API_KEY'] });
}

function getOpenRouterClient(byoKey?: string): OpenAI {
  return new OpenAI({
    apiKey: byoKey ?? process.env['OPENROUTER_API_KEY'],
    baseURL: 'https://openrouter.ai/api/v1',
  });
}

function getAnthropicClient(byoKey?: string): Anthropic {
  return new Anthropic({ apiKey: byoKey ?? process.env['ANTHROPIC_API_KEY'] });
}

/**
 * web-70: fábricas de clientes. Las pruebas las cambian por un cliente simulado (sin llamar a ningún
 * modelo); el código de producción no las toca.
 */
export const llmClients = {
  openai: getOpenAIClient,
  openrouter: getOpenRouterClient,
  anthropic: getAnthropicClient,
};

/**
 * web-70: preferencia de proveedor de OpenRouter. `data_collection: 'deny'` deja fuera a los
 * proveedores que guardan los datos o pueden entrenar con ellos. Solo OpenRouter: la API de OpenAI
 * rechaza un parámetro desconocido.
 */
export const OPENROUTER_PROVIDER_PREFS = { data_collection: 'deny' } as const;

/** El cuerpo de OpenAI más `provider`, que el SDK no tipa. */
type OpenRouterChatBody = OpenAI.ChatCompletionCreateParamsNonStreaming & {
  provider?: typeof OPENROUTER_PROVIDER_PREFS;
};

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastError = err;
      const statusCode = (err as { status?: number })?.status;
      if (statusCode && [429, 500, 503].includes(statusCode) && attempt < maxRetries) {
        const delay = Math.pow(2, attempt) * 1000 + Math.random() * 1000;
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

export async function chat(params: ChatParams): Promise<ChatResponse> {
  if (params.provider === 'anthropic') {
    return chatAnthropic(params);
  }
  if (params.provider === 'openrouter') {
    return chatOpenRouter(params);
  }
  return chatOpenAI(params);
}

function chatOpenAI(params: ChatParams): Promise<ChatResponse> {
  return chatOpenAICompatible(params, llmClients.openai(params.byoApiKey));
}

async function chatOpenRouter(params: ChatParams): Promise<ChatResponse> {
  try {
    return await chatOpenAICompatible(params, llmClients.openrouter(params.byoApiKey), OPENROUTER_PROVIDER_PREFS);
  } catch (err: unknown) {
    // web-70: sin contenido de la conversación; solo el modelo y lo que respondió OpenRouter
    const status = (err as { status?: number })?.status;
    const message = err instanceof Error ? err.message : String(err);
    if (/data policy|no endpoints/i.test(message)) {
      console.error(
        `[llm] OpenRouter: ningún proveedor cumple data_collection=deny para el modelo ${params.model} (status ${status ?? 'n/a'})`
      );
    }
    throw err;
  }
}

/** Shared implementation for OpenAI-compatible APIs (OpenAI direct, OpenRouter). */
async function chatOpenAICompatible(
  params: ChatParams,
  client: OpenAI,
  openRouterProvider?: typeof OPENROUTER_PROVIDER_PREFS
): Promise<ChatResponse> {
  const messages: OpenAI.ChatCompletionMessageParam[] = [];

  const systemText = fullSystemText(params);
  if (systemText) {
    messages.push({ role: 'system', content: systemText });
  }

  for (const m of params.messages) {
    if (m.role === 'system') {
      const sysText = typeof m.content === 'string' ? m.content : getTextContent(m.content);
      messages.push({ role: 'system', content: sysText });
    } else if (m.toolCalls && m.toolCalls.length > 0) {
      // Assistant message with tool calls
      const assistText = typeof m.content === 'string' ? m.content : getTextContent(m.content);
      messages.push({
        role: 'assistant',
        content: assistText || null,
        tool_calls: m.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function' as const,
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments),
          },
        })),
      });
    } else if (m.toolResults && m.toolResults.length > 0) {
      // Tool result messages — OpenAI expects one message per tool call
      for (const tr of m.toolResults) {
        messages.push({
          role: 'tool',
          tool_call_id: tr.toolCallId,
          content: tr.content,
        } as OpenAI.ChatCompletionToolMessageParam);
      }
    } else if (m.role === 'user' && Array.isArray(m.content)) {
      // Multimodal user message (text + images)
      const parts: OpenAI.ChatCompletionContentPart[] = [];
      if (m.turnContext) parts.push({ type: 'text', text: m.turnContext });
      for (const part of m.content) {
        if (part.type === 'text') {
          parts.push({ type: 'text', text: part.text });
        } else if (part.type === 'image') {
          parts.push({
            type: 'image_url',
            image_url: {
              url: `data:${part.mimeType};base64,${part.data}`,
              detail: 'auto',
            },
          });
        }
      }
      messages.push({ role: 'user', content: parts });
    } else {
      // Plain text message
      const textContent = typeof m.content === 'string' ? m.content : getTextContent(m.content);
      const withTurn = m.role === 'user' && m.turnContext ? `${m.turnContext}\n\n${textContent}` : textContent;
      messages.push({ role: m.role as 'user' | 'assistant', content: withTurn });
    }
  }

  const tools: OpenAI.ChatCompletionTool[] | undefined = params.tools?.map((t) => ({
    type: 'function' as const,
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));

  return withRetry(async () => {
    const body: OpenRouterChatBody = {
      model: params.model,
      messages,
      tools: tools && tools.length > 0 ? tools : undefined,
      tool_choice: tools && tools.length > 0 ? 'auto' : undefined,
      temperature: params.temperature ?? 0.7,
      max_tokens: params.maxTokens ?? 1024,
      ...(openRouterProvider ? { provider: openRouterProvider } : {}),
    };
    const response = await client.chat.completions.create(body);

    const choice = response.choices[0];
    if (!choice) throw new Error('No response from OpenAI');

    type FnToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
    const toolCalls: ToolCall[] | undefined = (choice.message.tool_calls as FnToolCall[] | undefined)
      ?.filter((tc) => tc.type === 'function')
      .map((tc) => ({
        id: tc.id,
        name: tc.function.name,
        arguments: JSON.parse(tc.function.arguments) as Record<string, unknown>,
      }));

    const promptTokens = response.usage?.prompt_tokens ?? 0;
    const completionTokens = response.usage?.completion_tokens ?? 0;
    return {
      content: choice.message.content ?? '',
      toolCalls: toolCalls && toolCalls.length > 0 ? toolCalls : undefined,
      usage: {
        costUsd: estimateLlmCallCostUsd(params.model, { inputTokens: promptTokens, outputTokens: completionTokens }),
        promptTokens: response.usage?.prompt_tokens ?? 0,
        completionTokens: response.usage?.completion_tokens ?? 0,
        totalTokens: response.usage?.total_tokens ?? 0,
        inputTokens: response.usage?.prompt_tokens ?? 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      finishReason: choice.finish_reason ?? 'stop',
    };
  });
}

/** Caché de 5 minutos (mensajes). */
const EPHEMERAL = { type: 'ephemeral' } as const;
/** web-76c: caché de 1 hora (herramientas y system estable). Debe ir antes que las marcas de 5 minutos. */
const EPHEMERAL_1H = { type: 'ephemeral', ttl: '1h' } as const;

/** web-76d: system + parte por conversación como un solo texto (sin bloques). */
function fullSystemText(params: Pick<ChatParams, 'system' | 'conversationSystem'>): string | undefined {
  const conv = params.conversationSystem?.trim() ? params.conversationSystem : undefined;
  if (!conv) return params.system;
  return params.system?.trim() ? `${params.system}\n\n${conv}` : conv;
}

/**
 * web-76c/76d: el system para Anthropic. Con `cacheSystem`: el estable con la marca de 1 hora y, si hay,
 * el bloque por conversación aparte, sin marca (lo cubre la marca del historial). Si no, string.
 */
export function buildAnthropicSystem(params: Pick<ChatParams, 'system' | 'cacheSystem' | 'conversationSystem'>):
  | string
  | Anthropic.TextBlockParam[]
  | undefined {
  if (!params.cacheSystem || !params.system?.trim()) return fullSystemText(params);
  const blocks: Anthropic.TextBlockParam[] = [{ type: 'text', text: params.system, cache_control: EPHEMERAL_1H }];
  if (params.conversationSystem?.trim()) blocks.push({ type: 'text', text: params.conversationSystem });
  return blocks;
}

function withCacheControl(
  block: Anthropic.ContentBlockParam,
  cache: typeof EPHEMERAL | typeof EPHEMERAL_1H
): Anthropic.ContentBlockParam {
  if (block.type === 'thinking' || block.type === 'redacted_thinking') return block;
  return { ...block, cache_control: cache } as Anthropic.ContentBlockParam;
}

async function chatAnthropic(params: ChatParams): Promise<ChatResponse> {
  const client = llmClients.anthropic(params.byoApiKey);

  const rawMessages: Anthropic.MessageParam[] = [];
  // web-76c: el bloque del turno, para poner una marca de caché justo antes (fin del historial).
  let turnBlock: Anthropic.TextBlockParam | null = null;

  for (const m of params.messages) {
    if (m.role === 'system') continue; // System is passed separately

    if (m.role === 'user' && m.turnContext && !(m.toolResults && m.toolResults.length > 0)) {
      turnBlock = { type: 'text', text: m.turnContext };
      const client: Anthropic.ContentBlockParam[] = [];
      if (typeof m.content === 'string') {
        client.push({ type: 'text', text: m.content });
      } else {
        for (const part of m.content) {
          if (part.type === 'text') client.push({ type: 'text', text: part.text });
          else
            client.push({
              type: 'image',
              source: {
                type: 'base64',
                media_type: part.mimeType as 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif',
                data: part.data,
              },
            });
        }
      }
      rawMessages.push({ role: 'user', content: [turnBlock, ...client] });
      continue;
    }

    if (m.toolCalls && m.toolCalls.length > 0) {
      // Assistant message with tool calls
      const content: Anthropic.ContentBlockParam[] = [];
      const assistText = typeof m.content === 'string' ? m.content : getTextContent(m.content);
      if (assistText) {
        content.push({ type: 'text', text: assistText });
      }
      for (const tc of m.toolCalls) {
        content.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.name,
          input: tc.arguments,
        });
      }
      rawMessages.push({ role: 'assistant', content });
    } else if (m.toolResults && m.toolResults.length > 0) {
      // Tool results — Anthropic expects role: 'user' with tool_result content blocks
      const content: Anthropic.ToolResultBlockParam[] = m.toolResults.map((tr) => ({
        type: 'tool_result' as const,
        tool_use_id: tr.toolCallId,
        content: tr.content,
      }));
      rawMessages.push({ role: 'user', content });
    } else if (m.role === 'user' && Array.isArray(m.content)) {
      // Multimodal user message (text + images)
      const parts: Anthropic.ContentBlockParam[] = [];
      for (const part of m.content) {
        if (part.type === 'text') {
          parts.push({ type: 'text', text: part.text });
        } else if (part.type === 'image') {
          parts.push({
            type: 'image',
            source: {
              type: 'base64',
              media_type: part.mimeType as 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif',
              data: part.data,
            },
          });
        }
      }
      rawMessages.push({ role: 'user', content: parts });
    } else {
      // Plain text message
      const textContent = typeof m.content === 'string' ? m.content : getTextContent(m.content);
      rawMessages.push({
        role: m.role as 'user' | 'assistant',
        content: textContent,
      });
    }
  }

  // web-71: Anthropic rejects empty text blocks ("text content blocks must be non-empty"). Drop empty or
  // whitespace-only text (and messages left with no blocks) BEFORE merging, so alternation stays valid.
  // tool_use, tool_result and image blocks are never dropped; other text is kept as is.
  const nonEmpty: Anthropic.MessageParam[] = [];
  for (const msg of rawMessages) {
    if (typeof msg.content === 'string') {
      if (msg.content.trim()) nonEmpty.push(msg);
      continue;
    }
    const blocks = msg.content.filter((b) => b.type !== 'text' || b.text.trim() !== '');
    if (blocks.length > 0) nonEmpty.push({ ...msg, content: blocks });
  }
  if (!nonEmpty.some((m) => m.role === 'user')) {
    throw new Error('Anthropic request has no user message left after dropping empty content');
  }

  // Ensure strict alternation for Anthropic (merge consecutive same-role messages)
  const messages: Anthropic.MessageParam[] = [];
  for (const msg of nonEmpty) {
    if (messages.length > 0 && messages[messages.length - 1].role === msg.role) {
      const prev = messages[messages.length - 1];
      const prevContent = Array.isArray(prev.content) ? prev.content : [{ type: 'text' as const, text: prev.content }];
      const newContent = Array.isArray(msg.content) ? msg.content : [{ type: 'text' as const, text: msg.content }];
      prev.content = [...prevContent, ...newContent];
    } else {
      messages.push({ ...msg });
    }
  }

  const tools: Anthropic.Tool[] | undefined = params.tools?.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters as Anthropic.Tool['input_schema'],
  }));

  // web-76c: con el prompt cacheado, todo mensaje va como bloques (un string y un bloque de texto con el
  // mismo texto serían prefijos distintos entre una respuesta y la siguiente, cuando uno lleva la marca).
  if (params.cacheSystem) {
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i]!;
      if (typeof m.content === 'string') messages[i] = { ...m, content: [{ type: 'text', text: m.content }] };
    }
  }

  // Caché de prompts: como mucho 4 marcas (el máximo de Anthropic). Orden herramientas → system →
  // mensajes, así las de 1 hora quedan antes que las de 5 minutos, como exige la API.
  // 1) herramientas: la última definición cachea todas (1 h si el system es estable, si no 5 min).
  if (tools && tools.length > 0) {
    tools[tools.length - 1] = { ...tools[tools.length - 1]!, cache_control: params.cacheSystem ? EPHEMERAL_1H : EPHEMERAL };
  }
  // 2) system estable, 1 h.
  const system = buildAnthropicSystem(params);
  // 3) web-76c: fin del historial (el bloque justo antes del bloque del turno), 5 min. El bloque del turno
  //    no se repite en la respuesta siguiente; sin esta marca, todo el historial se reescribiría en caché.
  if (turnBlock) {
    let prev: { msg: number; idx: number } | null = null;
    outer: for (let i = 0; i < messages.length; i++) {
      const content = messages[i]!.content;
      if (!Array.isArray(content)) {
        prev = { msg: i, idx: -1 };
        continue;
      }
      for (let j = 0; j < content.length; j++) {
        if (content[j] === turnBlock) break outer;
        prev = { msg: i, idx: j };
      }
    }
    if (prev) {
      const msg = messages[prev.msg]!;
      const blocks: Anthropic.ContentBlockParam[] = Array.isArray(msg.content)
        ? [...msg.content]
        : [{ type: 'text', text: msg.content }];
      const idx = prev.idx === -1 ? blocks.length - 1 : prev.idx;
      blocks[idx] = withCacheControl(blocks[idx]!, EPHEMERAL);
      messages[prev.msg] = { ...msg, content: blocks };
    }
  }
  // 4) mensajes: el último bloque del último mensaje, 5 min, para que cada vuelta del bucle de
  //    herramientas lea del caché lo que escribió la anterior.
  const lastMsg = messages[messages.length - 1];
  if (lastMsg) {
    const blocks: Anthropic.ContentBlockParam[] = Array.isArray(lastMsg.content)
      ? [...lastMsg.content]
      : [{ type: 'text', text: lastMsg.content }];
    const lastBlock = blocks[blocks.length - 1];
    if (lastBlock) blocks[blocks.length - 1] = withCacheControl(lastBlock, EPHEMERAL);
    messages[messages.length - 1] = { ...lastMsg, content: blocks };
  }

  return withRetry(async () => {
    const requestParams: Anthropic.MessageCreateParamsNonStreaming = {
      model: params.model,
      system,
      messages,
      tools: tools && tools.length > 0 ? tools : undefined,
      max_tokens: params.maxTokens ?? 1024,
      ...(params.disableThinking ? { thinking: { type: 'disabled' as const } } : {}),
    };

    // Only include `temperature` if the model accepts it.
    // Sonnet 5+ removed this parameter — sending it produces a 400 invalid_request_error.
    if (anthropicModelSupportsTemperature(params.model)) {
      requestParams.temperature = params.temperature ?? 0.7;
    }

    const response = await client.messages.create(requestParams);
    const cacheRead = response.usage.cache_read_input_tokens ?? 0;
    const cacheWrite = response.usage.cache_creation_input_tokens ?? 0;
    // web-76c: desglose por duración, si la API lo manda
    const cacheWrite5m = response.usage.cache_creation?.ephemeral_5m_input_tokens;
    const cacheWrite1h = response.usage.cache_creation?.ephemeral_1h_input_tokens;
    const promptFull = response.usage.input_tokens + cacheRead + cacheWrite;

    let content = '';
    const toolCalls: ToolCall[] = [];

    for (const block of response.content) {
      if (block.type === 'text') {
        content += block.text;
      } else if (block.type === 'tool_use') {
        toolCalls.push({
          id: block.id,
          name: block.name,
          arguments: block.input as Record<string, unknown>,
        });
      }
    }

    return {
      content,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      usage: {
        // Con caché, input_tokens ya no cuenta lo leído/escrito en caché. promptTokens y totalTokens
        // siguen midiendo el prompt completo, como antes de web-76b (tokensUsed no cambia de sentido).
        promptTokens: promptFull,
        completionTokens: response.usage.output_tokens,
        totalTokens: promptFull + response.usage.output_tokens,
        inputTokens: response.usage.input_tokens,
        cacheReadTokens: cacheRead,
        cacheWriteTokens: cacheWrite,
        ...(cacheWrite5m !== undefined ? { cacheWrite5mTokens: cacheWrite5m } : {}),
        ...(cacheWrite1h !== undefined ? { cacheWrite1hTokens: cacheWrite1h } : {}),
        costUsd: estimateLlmCallCostUsd(params.model, {
          inputTokens: response.usage.input_tokens,
          outputTokens: response.usage.output_tokens,
          cacheReadTokens: cacheRead,
          cacheWriteTokens: cacheWrite,
          cacheWrite5mTokens: cacheWrite5m,
          cacheWrite1hTokens: cacheWrite1h,
        }),
      },
      finishReason: response.stop_reason ?? 'end_turn',
    };
  });
}

export async function generateEmbedding(text: string): Promise<number[]> {
  try {
    const client = getOpenAIClient();
    const response = await client.embeddings.create({
      model: 'text-embedding-ada-002',
      input: text,
    });
    return response.data[0]?.embedding ?? [];
  } catch (err) {
    console.error('[llm] generateEmbedding failed:', err);
    return [];
  }
}

export async function generatePrompt(
  description: string,
  language = 'en'
): Promise<{
  systemPrompt: string;
  suggestedVariables: unknown[];
  suggestedTools: string[];
}> {
  const targetLanguage = language === 'es' ? 'Spanish' : 'English';
  const metaPrompt = `You are an expert AI agent designer. Based on the user's description, generate a professional system prompt and metadata for a conversational AI agent.

Respond ONLY with valid JSON in this exact format (no markdown, no extra text):
{
  "system_prompt": "The complete system prompt for the agent",
  "suggested_variables": [
    {"name": "variable_name", "type": "string", "required": true, "description": "What this captures"},
    {"name": "choice_field", "type": "enum", "required": false, "description": "Choice", "options": ["opt1", "opt2"]}
  ],
  "suggested_tools": ["capture_variable"]
}

Rules:
- system_prompt must be professional, detailed, and written in ${targetLanguage}
- Variable names must use snake_case
- Tool types allowed: capture_variable, scheduling, rag, custom_function
- Only include tools that genuinely suit this agent's use case`;

  const response = await chat({
    provider: 'openai',
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: `Create an AI agent for: ${description}` }],
    system: metaPrompt,
    temperature: 0.7,
    maxTokens: 2000,
  });

  try {
    const jsonMatch = response.content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('No JSON in response');

    const parsed = JSON.parse(jsonMatch[0]) as {
      system_prompt: string;
      suggested_variables: unknown[];
      suggested_tools: string[];
    };

    return {
      systemPrompt: parsed.system_prompt ?? response.content,
      suggestedVariables: Array.isArray(parsed.suggested_variables) ? parsed.suggested_variables : [],
      suggestedTools: Array.isArray(parsed.suggested_tools) ? parsed.suggested_tools : [],
    };
  } catch {
    return { systemPrompt: response.content, suggestedVariables: [], suggestedTools: [] };
  }
}
