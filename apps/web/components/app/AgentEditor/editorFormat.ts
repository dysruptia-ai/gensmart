/**
 * Editor del agente (web-50): funciones puras (pestañas, estado con la versión, modelos del plan,
 * datos a capturar y el formulario que se compara para "Cambios sin guardar").
 */
import { DEFAULT_LLM_MODEL, DEFAULT_LLM_PROVIDER, HANDOFF_BUTTON_TEXT_MAX, PARTNER_PROGRAM, PLAN_LIMITS, resolveAgentLlmModel, type HandoffConfig } from '@gensmart/shared';
import { agentState, type AgentState } from '../Agents/agentsFormat';

export type PlanKey = keyof typeof PLAN_LIMITS;
export const PLAN_ORDER: readonly PlanKey[] = ['solo', 'starter', 'pro', 'enterprise'];

export function asPlan(plan: string | null | undefined): PlanKey {
  return (PLAN_ORDER as readonly string[]).includes(plan ?? '') ? (plan as PlanKey) : 'solo';
}

/**
 * web-65: el plan cuyas funciones tiene ESTE agente (como `limitsForAgent` en la API): el agente de demo
 * de un socio tiene las de `PARTNER_PROGRAM.demoAgent.featuresOf` (Pro) sin importar el plan de la
 * organización; cualquier otro, las del plan (el interno `partner` cae en `solo`, sin agentes propios).
 * El editor y sus pestañas reciben este plan.
 */
export function agentPlan(orgPlan: string | null | undefined, agent: { partnerDemoOf?: string | null } | null | undefined): PlanKey {
  if (agent?.partnerDemoOf) return PARTNER_PROGRAM.demoAgent.featuresOf;
  return asPlan(orgPlan);
}

// ── Pestañas ────────────────────────────────────────────────────────────────

export type EditorTab = 'prompt' | 'configuration' | 'variables' | 'tools' | 'settings' | 'channels' | 'proactive' | 'pricing' | 'versions';
export const EDITOR_TABS: readonly EditorTab[] = [
  'prompt',
  'configuration',
  'variables',
  'tools',
  'settings',
  'channels',
  // web-99: seguimiento proactivo (Pro y Enterprise; en Solo y Starter se ve con candado)
  'proactive',
  'pricing',
  'versions',
];

/** `?tab=` → pestaña (los valores de antes siguen sirviendo: `channels` de la Bandeja, `tools` de Conocimiento). */
export function readTab(value: string | null): EditorTab {
  if (value === 'data') return 'variables';
  return (EDITOR_TABS as readonly string[]).includes(value ?? '') ? (value as EditorTab) : 'prompt';
}

/**
 * Pestañas visibles. Configuración siempre (como el editor viejo: ahí se crean las variables propias
 * de {{config.x}} aunque la plantilla no traiga ninguna); Precios solo con Mastershop.
 */
export function visibleTabs(opts: { hasPricing: boolean }): EditorTab[] {
  return EDITOR_TABS.filter((tab) => (tab === 'pricing' ? opts.hasPricing : true));
}

// ── Estado y versión ────────────────────────────────────────────────────────

export interface AgentStatusInfo {
  state: AgentState;
  /** Número de la última versión publicada (null sin versiones). */
  version: number | null;
}

export function statusInfo(
  agent: { status: string; inboxPausedAt?: string | null },
  versions: readonly { version: number }[]
): AgentStatusInfo {
  const version = versions.reduce<number | null>((max, v) => (max === null || v.version > max ? v.version : max), null);
  return { state: agentState(agent), version };
}

/**
 * "sin publicar" cuando lo guardado es más nuevo que la última versión publicada. Sin versiones,
 * siempre sin publicar. Un segundo de margen: publicar guarda y crea la versión casi a la vez.
 */
export function savedIsPublished(updatedAt: string | null | undefined, lastPublishedAt: string | null | undefined): boolean {
  if (!lastPublishedAt) return false;
  if (!updatedAt) return true;
  return new Date(updatedAt).getTime() <= new Date(lastPublishedAt).getTime() + 1000;
}

// ── Modelos ─────────────────────────────────────────────────────────────────

export interface ModelOption {
  provider: string;
  value: string;
  label: string;
}

/**
 * web-80: solo los modelos de GenSmart (`AGENT_LLM_MODELS`, los mismos en todos los planes y con clave
 * propia). Claude Haiku 5.5 va primero y es el recomendado.
 */
export const ALL_MODELS: readonly ModelOption[] = [
  { provider: 'anthropic', value: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
  { provider: 'openai', value: 'gpt-4o-mini', label: 'GPT-4o mini' },
  { provider: 'openrouter', value: 'z-ai/glm-4.6', label: 'GLM-4.6' },
  { provider: 'openrouter', value: 'deepseek/deepseek-v3.2', label: 'DeepSeek V3.2' },
];

/** web-80: el modelo recomendado (y por defecto) en todos los planes. */
export const RECOMMENDED_MODEL: string = DEFAULT_LLM_MODEL;

export const LLM_PROVIDERS: readonly { value: string; label: string }[] = [
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'openrouter', label: 'OpenRouter' },
];

export function modelLabel(value: string): string {
  return ALL_MODELS.find((m) => m.value === value)?.label ?? value;
}

export function allowedModels(plan: PlanKey): readonly string[] {
  return PLAN_LIMITS[plan].allowedModels as readonly string[];
}

/** web-76c: modelo que se propone al elegir el proveedor (si el plan lo incluye). */
export const PREFERRED_MODEL_BY_PROVIDER: Readonly<Record<string, string>> = { anthropic: 'claude-haiku-5-5' };

/** Modelo para los agentes nuevos (asistente de creación), en todos los planes. */
export const DEFAULT_AGENT_PROVIDER: string = DEFAULT_LLM_PROVIDER;
export const DEFAULT_AGENT_MODEL: string = DEFAULT_LLM_MODEL;

/**
 * Modelo al cambiar de proveedor: el preferido si el plan lo incluye; si no, el primero permitido; si no
 * hay, el recomendado.
 */
export function firstModelFor(provider: string, plan: PlanKey): string {
  const preferred = PREFERRED_MODEL_BY_PROVIDER[provider];
  if (preferred && allowedModels(plan).includes(preferred)) return preferred;
  const allowed = ALL_MODELS.find((m) => m.provider === provider && allowedModels(plan).includes(m.value));
  return allowed?.value ?? DEFAULT_AGENT_MODEL;
}

/**
 * web-80: el modelo que muestra el editor. Un agente con un modelo retirado (Sonnet, Haiku 4.5, GPT-4o) ya
 * responde con Haiku 5.5 en el servidor: el editor muestra y guarda Haiku 5.5.
 */
export function editorModel(provider: string, model: string): { llmProvider: string; llmModel: string } {
  const r = resolveAgentLlmModel(provider, model);
  return { llmProvider: r.provider, llmModel: r.model };
}

/** "0,4" en español, "0.4" en inglés. */
export function formatDecimal(value: number, language: string, digits = 1): string {
  return new Intl.NumberFormat(language === 'es' ? 'es' : 'en', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

export function formatInt(value: number, language: string): string {
  return new Intl.NumberFormat(language === 'es' ? 'es' : 'en').format(value);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// ── Datos a capturar ────────────────────────────────────────────────────────

export type VariableType = 'string' | 'enum' | 'number' | 'boolean';
export const VARIABLE_TYPES: readonly VariableType[] = ['string', 'enum', 'number', 'boolean'];

export interface AgentVariable {
  name: string;
  type: VariableType;
  required: boolean;
  description: string;
  options?: string[];
  mapsTo?: string;
}

/** Nombre del dato: minúsculas, números y guion bajo (lo mismo que hoy). */
export function variableName(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9_]/g, '_');
}

/** Lo que se le inyecta al agente (texto en inglés, el mismo que mostraba el editor viejo). */
export function injectionPreview(variables: readonly AgentVariable[]): string {
  if (variables.length === 0) return '';
  return [
    'During the conversation, naturally capture these variables:',
    ...variables.map((v) => {
      const typeLabel = v.type === 'enum' && v.options?.length ? `enum: ${v.options.join('/')}` : v.type;
      return `- ${v.name} (${typeLabel}, ${v.required ? 'REQUIRED' : 'OPTIONAL'}): ${v.description}`;
    }),
    '',
    'When you capture a variable, call the capture_variable tool with the variable name and value.',
  ].join('\n');
}

/** Fusión de los datos sugeridos por "Generar con IA": sin repetidos por nombre (BUG-029). */
export function mergeVariables(existing: readonly AgentVariable[], incoming: readonly AgentVariable[]): AgentVariable[] {
  const merged = [...existing];
  for (const v of incoming) {
    const idx = merged.findIndex((m) => m.name === v.name);
    if (idx >= 0) merged[idx] = { ...merged[idx]!, ...v };
    else merged.push(v);
  }
  return merged;
}

export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

// ── Pasar a una persona ─────────────────────────────────────────────────────

export interface HandoffContactForm {
  key: string;
  id?: string;
  name: string;
  phone: string;
  calendarIds: string[];
}

/** El traspaso en el formulario: los números como texto, para poder validar lo que se escribe. */
export interface HandoffForm {
  enabled: boolean;
  buttonText: string;
  cooldownMinutes: string;
  labelTtlHours: string;
  contacts: HandoffContactForm[];
}

const HANDOFF_DEFAULTS = { buttonText: 'Hablar con el equipo', cooldownMinutes: 10, labelTtlHours: 24 };

export function handoffToForm(config?: HandoffConfig | null): HandoffForm {
  return {
    enabled: config?.enabled ?? false,
    buttonText: config?.buttonText ?? HANDOFF_DEFAULTS.buttonText,
    cooldownMinutes: String(config?.cooldownMinutes ?? HANDOFF_DEFAULTS.cooldownMinutes),
    labelTtlHours: String(config?.labelTtlHours ?? HANDOFF_DEFAULTS.labelTtlHours),
    contacts: (config?.contacts ?? []).map((c) => ({ key: c.id, id: c.id, name: c.name, phone: c.phone, calendarIds: c.calendarIds })),
  };
}

export function digitsOnly(value: string): string {
  return value.replace(/\D/g, '');
}

/**
 * Lo que se manda a la API. web-85: con el traspaso apagado no se valida nada; se guardan solo los contactos
 * completos (sin repetir el número) y los ajustes válidos, para no recibir un 400 por un campo vacío.
 */
export function handoffPayload(form: HandoffForm, buttonTextMax = HANDOFF_BUTTON_TEXT_MAX) {
  if (!form.enabled) {
    const seen = new Set<string>();
    const contacts = form.contacts.filter((c) => {
      const d = digitsOnly(c.phone);
      const name = c.name.trim();
      if (name.length < 1 || name.length > 60 || d.length < 10 || d.length > 15 || seen.has(d)) return false;
      seen.add(d);
      return true;
    });
    return {
      enabled: false,
      ...(form.buttonText.length >= 1 && form.buttonText.length <= buttonTextMax ? { buttonText: form.buttonText } : {}),
      ...(intInRange(form.cooldownMinutes, 1, 1440) ? { cooldownMinutes: Number(form.cooldownMinutes) } : {}),
      ...(intInRange(form.labelTtlHours, 1, 720) ? { labelTtlHours: Number(form.labelTtlHours) } : {}),
      contacts: contacts.map((c) => ({
        ...(c.id ? { id: c.id } : {}),
        name: c.name.trim(),
        phone: digitsOnly(c.phone),
        calendarIds: c.calendarIds,
      })),
    };
  }
  return {
    enabled: form.enabled,
    buttonText: form.buttonText,
    cooldownMinutes: Number(form.cooldownMinutes),
    labelTtlHours: Number(form.labelTtlHours),
    contacts: form.contacts.map((c) => ({
      ...(c.id ? { id: c.id } : {}),
      name: c.name.trim(),
      phone: digitsOnly(c.phone),
      calendarIds: c.calendarIds,
    })),
  };
}

function intInRange(value: string, min: number, max: number): boolean {
  if (!/^\d+$/.test(value.trim())) return false;
  const n = Number(value);
  return n >= min && n <= max;
}

export type HandoffErrorCode =
  | 'nameRequired'
  | 'nameTooLong'
  | 'phoneInvalid'
  | 'phoneDuplicate'
  | 'needContact'
  | 'buttonText'
  | 'cooldownRange'
  | 'labelTtlRange';

export interface HandoffErrors {
  contacts: Record<string, { name?: HandoffErrorCode; phone?: HandoffErrorCode }>;
  needContact?: HandoffErrorCode;
  buttonText?: HandoffErrorCode;
  cooldown?: HandoffErrorCode;
  labelTtl?: HandoffErrorCode;
}

/** Las mismas reglas que el servidor (y que el HandoffConfigurator de antes). */
export function handoffErrors(form: HandoffForm, buttonTextMax: number): HandoffErrors {
  // web-85: apagado, no se valida (el WhatsApp vacío no bloquea guardar ni continuar)
  if (!form.enabled) return { contacts: {} };
  const contacts: HandoffErrors['contacts'] = {};
  const seen = new Map<string, number>();
  for (const c of form.contacts) {
    const d = digitsOnly(c.phone);
    seen.set(d, (seen.get(d) ?? 0) + 1);
  }
  for (const c of form.contacts) {
    const e: { name?: HandoffErrorCode; phone?: HandoffErrorCode } = {};
    const name = c.name.trim();
    if (name.length < 1) e.name = 'nameRequired';
    else if (name.length > 60) e.name = 'nameTooLong';
    const d = digitsOnly(c.phone);
    if (d.length < 10 || d.length > 15) e.phone = 'phoneInvalid';
    else if ((seen.get(d) ?? 0) > 1) e.phone = 'phoneDuplicate';
    if (e.name || e.phone) contacts[c.key] = e;
  }
  return {
    contacts,
    ...(form.enabled && form.contacts.length === 0 ? { needContact: 'needContact' as const } : {}),
    ...(form.buttonText.length < 1 || form.buttonText.length > buttonTextMax ? { buttonText: 'buttonText' as const } : {}),
    ...(intInRange(form.cooldownMinutes, 1, 1440) ? {} : { cooldown: 'cooldownRange' as const }),
    ...(intInRange(form.labelTtlHours, 1, 720) ? {} : { labelTtl: 'labelTtlRange' as const }),
  };
}

export function hasHandoffErrors(e: HandoffErrors): boolean {
  return Object.keys(e.contacts).length > 0 || !!e.needContact || !!e.buttonText || !!e.cooldown || !!e.labelTtl;
}

// ── Formulario ──────────────────────────────────────────────────────────────

export interface WebConfig {
  primary_color: string;
  welcome_message: string;
  bubble_text: string;
  position: 'bottom-right' | 'bottom-left';
  /** web-51: «Funciona con GenSmart» en el widget; sin valor guardado cuenta como encendido. */
  show_powered_by: boolean;
  /** web-75: aviso de IA y privacidad del widget; sin valor guardado cuenta como encendido. */
  show_ai_notice: boolean;
  /** web-70: enlace a la política de privacidad del negocio (aviso de IA del widget); vacío = sin él. */
  privacy_url: string;
  /** web-70: correo o teléfono para hablar con una persona (aviso de IA del widget); vacío = sin él. */
  privacy_contact: string;
}

/** web-70: los mismos topes que valida la API al responder la config del widget. */
export const PRIVACY_URL_MAX = 500;
export const PRIVACY_CONTACT_MAX = 120;

/** web-70: vacío o una URL `https://` / `http://` válida de hasta 500 caracteres. */
export function isValidPrivacyUrl(value: string): boolean {
  const v = value.trim();
  if (!v) return true;
  if (v.length > PRIVACY_URL_MAX) return false;
  try {
    const url = new URL(v);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !!url.hostname;
  } catch {
    return false;
  }
}

export interface EditorForm {
  name: string;
  systemPrompt: string;
  variables: AgentVariable[];
  llmProvider: string;
  llmModel: string;
  temperature: number;
  maxTokens: number;
  contextWindow: number;
  bufferSeconds: number;
  webConfig: WebConfig;
  handoff: HandoffForm;
}

export interface EditorAgent {
  id: string;
  name: string;
  avatarUrl?: string | null;
  avatarInitials?: string | null;
  systemPrompt: string;
  llmProvider: string;
  llmModel: string;
  temperature: number;
  maxTokens: number;
  contextWindowMessages: number;
  status: 'draft' | 'active' | 'paused';
  channels: string[];
  messageBufferSeconds: number;
  variables: AgentVariable[];
  webConfig?: Partial<WebConfig> | null;
  handoffConfig?: HandoffConfig;
  /** web-53b: el traspaso se guardó alguna vez (encendido o apagado). */
  handoffConfigured?: boolean;
  templateId?: string | null;
  publishedAt?: string | null;
  inboxPausedAt?: string | null;
  /** web-65: agente de demo de un socio (id del socio). */
  partnerDemoOf?: string | null;
  /** Agente de una tienda Tiendanube: el widget lo instala la app (NubeSDK), sin código para pegar. */
  tiendanubeWidget?: boolean;
  /** web-65: última vez que se limpiaron los datos del demo. */
  demoResetAt?: string | null;
  updatedAt?: string;
}

export function webConfigOf(raw?: Partial<WebConfig> | null): WebConfig {
  return {
    primary_color: raw?.primary_color ?? '#25D366',
    welcome_message: raw?.welcome_message ?? 'Hello! How can I help you?',
    bubble_text: raw?.bubble_text ?? 'Chat with us',
    position: raw?.position === 'bottom-left' ? 'bottom-left' : 'bottom-right',
    show_powered_by: raw?.show_powered_by !== false,
    show_ai_notice: raw?.show_ai_notice !== false,
    // web-70: el PUT reemplaza web_config entero; sin estos dos, abrir y guardar los borraría
    privacy_url: typeof raw?.privacy_url === 'string' ? raw.privacy_url : '',
    privacy_contact: typeof raw?.privacy_contact === 'string' ? raw.privacy_contact : '',
  };
}

/** Formulario desde el agente, con los valores recortados a los límites del plan (como hoy). */
export function formFromAgent(a: EditorAgent, plan: PlanKey): EditorForm {
  const limits = PLAN_LIMITS[plan];
  return {
    name: a.name,
    systemPrompt: a.systemPrompt ?? '',
    variables: a.variables ?? [],
    ...editorModel(a.llmProvider, a.llmModel),
    temperature: a.temperature,
    maxTokens: Math.min(a.maxTokens, limits.maxTokensPerResponse),
    contextWindow: Math.min(a.contextWindowMessages, limits.contextWindowMessages),
    bufferSeconds: a.messageBufferSeconds,
    webConfig: webConfigOf(a.webConfig),
    handoff: handoffToForm(a.handoffConfig),
  };
}

/** Lo que se compara para "Cambios sin guardar" (el traspaso sin las claves internas de las filas). */
export function formSignature(form: EditorForm): string {
  return JSON.stringify({ ...form, handoff: handoffPayload(form.handoff) });
}

/** Cuerpo del PUT. El traspaso solo va si cambió (así un plan sin traspaso no recibe PLAN_LIMIT al guardar otra cosa). */
export function savePayload(form: EditorForm, channels: string[], plan: PlanKey, handoffChanged: boolean) {
  const limits = PLAN_LIMITS[plan];
  return {
    name: form.name,
    systemPrompt: form.systemPrompt,
    variables: form.variables,
    llmProvider: form.llmProvider,
    llmModel: form.llmModel,
    temperature: form.temperature,
    maxTokens: Math.min(form.maxTokens, limits.maxTokensPerResponse),
    contextWindowMessages: Math.min(form.contextWindow, limits.contextWindowMessages),
    messageBufferSeconds: form.bufferSeconds,
    channels,
    webConfig: form.webConfig,
    ...(handoffChanged ? { handoffConfig: handoffPayload(form.handoff) } : {}),
  };
}

// ── Chat de prueba ──────────────────────────────────────────────────────────

/** Los datos capturados en toda la prueba (el último valor de cada uno). */
export function capturedInTest(messages: readonly { metadata?: { capturedVariables?: Record<string, string> } }[]): [string, string][] {
  const acc: Record<string, string> = {};
  for (const m of messages) if (m.metadata?.capturedVariables) Object.assign(acc, m.metadata.capturedVariables);
  return Object.entries(acc);
}
