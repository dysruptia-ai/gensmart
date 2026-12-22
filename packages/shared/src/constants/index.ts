/**
 * Version of the Terms of Service the user accepts when registering (stored in users.terms_version).
 * It is the `lastUpdated` date of the Terms (apps/web/content/legal/*): update it whenever the Terms change.
 */
export const TERMS_VERSION = '2026-12-15';

/**
 * web-80 (decisión de Genner y Nilson, 11 dic. 2026): un solo modelo de GenSmart, Claude Haiku 5.5, por
 * defecto y recomendado en todos los planes; tres alternativas económicas. Es la MISMA lista en todos los
 * planes y también con clave propia (BYO): una clave propia no habilita modelos caros.
 * Sonnet 5, Sonnet 4, Haiku 4.5 y GPT-4o quedaron fuera (sus precios siguen en `llm-pricing.ts` para lo histórico).
 */
export const DEFAULT_LLM_PROVIDER = 'anthropic' as const;
export const DEFAULT_LLM_MODEL = 'claude-haiku-5-5' as const;
export const AGENT_LLM_MODELS = ['claude-haiku-5-5', 'gpt-4o-mini', 'z-ai/glm-4.6', 'deepseek/deepseek-v3.2'] as const;
/** Proveedor de cada modelo permitido. */
export const AGENT_LLM_MODEL_PROVIDERS: Record<(typeof AGENT_LLM_MODELS)[number], 'anthropic' | 'openai' | 'openrouter'> = {
  'claude-haiku-5-5': 'anthropic',
  'gpt-4o-mini': 'openai',
  'z-ai/glm-4.6': 'openrouter',
  'deepseek/deepseek-v3.2': 'openrouter',
};

export function isAgentLlmModelAllowed(model: string | null | undefined): boolean {
  return typeof model === 'string' && (AGENT_LLM_MODELS as readonly string[]).includes(model);
}

/**
 * web-80: el modelo con el que responde un agente. Si el guardado ya no está permitido, Haiku 5.5:
 * un agente nunca deja de responder por tener un modelo retirado.
 */
export function resolveAgentLlmModel(provider: string, model: string): { provider: string; model: string; replaced: boolean } {
  if (isAgentLlmModelAllowed(model)) return { provider, model, replaced: false };
  return { provider: DEFAULT_LLM_PROVIDER, model: DEFAULT_LLM_MODEL, replaced: true };
}

export const PLAN_LIMITS = {
  solo: {
    agents: 1,
    messagesPerMonth: 200,
    contacts: 150,
    channels: ['web', 'whatsapp', 'email', 'telegram', 'facebook', 'instagram'] as const,
    knowledgeFiles: 1,
    customFunctions: 0,
    mcpServers: 0,
    subAccounts: 0,
    humanTakeover: false,
    voiceMessages: false,
    imageVision: false,
    allowedModels: AGENT_LLM_MODELS,
    contextWindowMessages: 10,
    maxTokensPerResponse: 512,
    byoApiKey: false,
    emailNotificationTools: 0,
    // web-98: seguimiento proactivo (Pro y Enterprise; el agente demo de socios también)
    proactiveFollowups: false,
    // web-100: coexistencia con la app WhatsApp Business (Pro y Enterprise; el agente demo de socios también)
    whatsappCoexistence: false,
  },
  starter: {
    agents: 3,
    messagesPerMonth: 1000,
    contacts: 500,
    channels: ['web', 'whatsapp', 'email', 'telegram', 'facebook', 'instagram'] as const,
    knowledgeFiles: 5,
    customFunctions: 2,
    mcpServers: 0,
    subAccounts: 0,
    humanTakeover: true,
    voiceMessages: true,
    imageVision: false,
    allowedModels: AGENT_LLM_MODELS,
    contextWindowMessages: 15,
    maxTokensPerResponse: 1024,
    byoApiKey: false,
    emailNotificationTools: 2,
    // web-98: seguimiento proactivo (Pro y Enterprise; el agente demo de socios también)
    proactiveFollowups: false,
    // web-100: coexistencia con la app WhatsApp Business (Pro y Enterprise; el agente demo de socios también)
    whatsappCoexistence: false,
  },
  pro: {
    agents: 10,
    messagesPerMonth: 5000,
    contacts: 2000,
    channels: ['web', 'whatsapp', 'email', 'telegram', 'facebook', 'instagram'] as const,
    knowledgeFiles: 20,
    customFunctions: 10,
    mcpServers: 3,
    subAccounts: 5,
    humanTakeover: true,
    voiceMessages: true,
    imageVision: true,
    allowedModels: AGENT_LLM_MODELS,
    contextWindowMessages: 25,
    maxTokensPerResponse: 2048,
    byoApiKey: false,
    emailNotificationTools: 10,
    // web-98: seguimiento proactivo (Pro y Enterprise; el agente demo de socios también)
    proactiveFollowups: true,
    // web-100: coexistencia con la app WhatsApp Business (Pro y Enterprise; el agente demo de socios también)
    whatsappCoexistence: true,
  },
  enterprise: {
    agents: Infinity,
    messagesPerMonth: 25000,
    contacts: Infinity,
    channels: ['web', 'whatsapp', 'email', 'telegram', 'facebook', 'instagram'] as const,
    knowledgeFiles: Infinity,
    customFunctions: Infinity,
    mcpServers: Infinity,
    subAccounts: Infinity,
    humanTakeover: true,
    voiceMessages: true,
    imageVision: true,
    allowedModels: AGENT_LLM_MODELS,
    contextWindowMessages: 50,
    maxTokensPerResponse: 4096,
    byoApiKey: true,
    emailNotificationTools: Infinity,
    // web-98: seguimiento proactivo (Pro y Enterprise; el agente demo de socios también)
    proactiveFollowups: true,
    // web-100: coexistencia con la app WhatsApp Business (Pro y Enterprise; el agente demo de socios también)
    whatsappCoexistence: true,
  },
} as const;

export type PlanId = keyof typeof PLAN_LIMITS;

/** Límites con tipos anchos (los de cualquier plan, incluido el interno `partner`). */
export interface PlanLimitValues {
  agents: number;
  messagesPerMonth: number;
  contacts: number;
  channels: readonly string[];
  knowledgeFiles: number;
  customFunctions: number;
  mcpServers: number;
  subAccounts: number;
  humanTakeover: boolean;
  voiceMessages: boolean;
  imageVision: boolean;
  allowedModels: readonly string[];
  contextWindowMessages: number;
  maxTokensPerResponse: number;
  byoApiKey: boolean;
  emailNotificationTools: number;
  /** web-98: seguimiento proactivo de conversaciones quietas. */
  proactiveFollowups: boolean;
  /** web-100: conectar WhatsApp por coexistencia con la app WhatsApp Business (la conexión por API está en todos). */
  whatsappCoexistence: boolean;
}

/**
 * web-65: plan interno de un socio aprobado sin plan pagado. Activo y sin cobro, sin agentes ni
 * mensajes propios: su único agente es el de demo (`PARTNER_PROGRAM.demoAgent`).
 * Va APARTE de `PLAN_LIMITS` a propósito: Precios, `PRICING`, Stripe, los selectores de plan y el sitio
 * recorren `PLAN_LIMITS`/`PRICING`, así que `partner` nunca puede aparecer ahí.
 */
export const PARTNER_PLAN_ID = 'partner' as const;
export const PARTNER_PLAN_LIMITS: PlanLimitValues = {
  ...PLAN_LIMITS.solo,
  agents: 0,
  messagesPerMonth: 0,
  contacts: 0,
  knowledgeFiles: 0,
  subAccounts: 0,
  // web-98: el agente demo de socios tiene todo (decisión de Genner)
  proactiveFollowups: true,
  // web-100: también la coexistencia
  whatsappCoexistence: true,
};

/** ¿Es uno de los planes que se venden (los de `PLAN_LIMITS`)? `partner` no lo es. */
export function isPlanId(plan: string | null | undefined): plan is PlanId {
  return typeof plan === 'string' && Object.prototype.hasOwnProperty.call(PLAN_LIMITS, plan);
}

/**
 * Límites del plan de una organización. Única forma de leerlos con el plan guardado en la base:
 * `partner` da `PARTNER_PLAN_LIMITS` y un plan desconocido cae en `solo` (como hacían los `?? PLAN_LIMITS.solo`).
 */
export function planLimitsOf(plan: string | null | undefined): PlanLimitValues {
  if (plan === PARTNER_PLAN_ID) return PARTNER_PLAN_LIMITS;
  return isPlanId(plan) ? PLAN_LIMITS[plan] : PLAN_LIMITS.solo;
}

/**
 * web-65: ¿puede la organización comprar paquetes de mensajes? Solo con un plan que se vende: en el plan
 * interno `partner` no tiene mensajes propios y los paquetes no le sirven al agente de demo (tiene su
 * propio tope). Con un plan pagado vuelven a estar.
 */
export function canBuyMessageAddons(plan: string | null | undefined): boolean {
  return isPlanId(plan);
}

/** Lo mínimo de un agente que decide sus límites. */
export interface AgentLimitsInput {
  partnerDemoOf?: string | null;
  partner_demo_of?: string | null;
}

export function isPartnerDemoAgent(agent: AgentLimitsInput | null | undefined): boolean {
  return !!(agent && (agent.partnerDemoOf || agent.partner_demo_of));
}

/**
 * web-65: límites que aplican a UN agente. El agente de demo de un socio tiene las funciones de
 * `PARTNER_PROGRAM.demoAgent.featuresOf` (Pro) sin importar el plan de la organización, y sus propios
 * topes de mensajes y contactos; cualquier otro agente, los del plan de su organización.
 * Todo lo que decide algo de un agente (worker, editor, herramientas, canales, widget, modelos,
 * chat de prueba) pasa por aquí.
 */
export function limitsForAgent(orgPlan: string | null | undefined, agent: AgentLimitsInput | null | undefined): PlanLimitValues {
  if (isPartnerDemoAgent(agent)) {
    const demo = PARTNER_PROGRAM.demoAgent;
    return {
      ...PLAN_LIMITS[demo.featuresOf],
      agents: 1,
      subAccounts: 0,
      messagesPerMonth: demo.messagesPerMonth,
      contacts: demo.contacts,
      proactiveFollowups: true,
      whatsappCoexistence: true,
    };
  }
  return planLimitsOf(orgPlan);
}

/** Single source for the per-plan channel gate (API middleware + message worker). Unknown plans fall back to solo. */
export function isChannelAllowedOnPlan(plan: string, channel: string): boolean {
  return planLimitsOf(plan).channels.includes(channel);
}

export function getMinimumPlanForChannel(channel: string): string | null {
  const planOrder: Array<keyof typeof PLAN_LIMITS> = ['solo', 'starter', 'pro', 'enterprise'];
  for (const plan of planOrder) {
    if ((PLAN_LIMITS[plan].channels as readonly string[]).includes(channel)) {
      return plan;
    }
  }
  return null;
}

const TOOL_TYPE_LIMIT_FIELD = {
  custom_function: 'customFunctions',
  mcp: 'mcpServers',
  email_notification: 'emailNotificationTools',
} as const;

export function getMinimumPlanForTool(toolType: keyof typeof TOOL_TYPE_LIMIT_FIELD): string | null {
  const planOrder: Array<keyof typeof PLAN_LIMITS> = ['solo', 'starter', 'pro', 'enterprise'];
  const field = TOOL_TYPE_LIMIT_FIELD[toolType];
  for (const plan of planOrder) {
    const limit = (PLAN_LIMITS[plan] as Record<string, number | boolean | readonly string[]>)[field] as number;
    if (limit > 0) {
      return plan;
    }
  }
  return null;
}

export const PRICING = {
  solo: {
    monthly: 20,
    quarterly: 54.00,   // 10% off
    yearly: 192.00,     // 20% off
    quarterlyDiscount: 0.10,
    yearlyDiscount: 0.20,
  },
  starter: {
    monthly: 29,
    quarterly: 78.30,   // 10% off
    yearly: 278.40,     // 20% off
    quarterlyDiscount: 0.10,
    yearlyDiscount: 0.20,
  },
  pro: {
    monthly: 79,
    quarterly: 213.30,
    yearly: 758.40,
    quarterlyDiscount: 0.10,
    yearlyDiscount: 0.20,
  },
  enterprise: {
    monthly: 199,
    quarterly: 537.30,
    yearly: 1910.40,
    quarterlyDiscount: 0.10,
    yearlyDiscount: 0.20,
  },
} as const;

/**
 * Condiciones del programa de socios (sitio público, `/partners`). El módulo de socios
 * (registro, panel, comisiones) debe usar estos mismos valores cuando se construya.
 */
export const PARTNER_PROGRAM = {
  /** Porcentaje de cada factura pagada por el cliente referido. */
  commissionPercent: 25,
  /** Facturas del cliente que generan comisión, empezando por la primera. */
  commissionInvoices: 12,
  /** Bono único por cliente, en USD. */
  bonusUsd: 20,
  /** Número de factura (a precio completo) con la que se gana el bono. */
  bonusOnInvoice: 2,
  /**
   * web-65: agente de demo de cada socio aprobado (uno), aparte del plan de su organización.
   * Tiene las funciones del plan `featuresOf` y sus propios topes mensuales de mensajes y contactos.
   */
  demoAgent: {
    featuresOf: 'pro',
    messagesPerMonth: 1000,
    contacts: 500,
    /** "Funciona con GenSmart" siempre encendido en el agente de demo. */
    poweredByLocked: true,
    /** web-75: el aviso de IA y privacidad del widget también va siempre encendido en el agente de demo. */
    aiNoticeLocked: true,
  },
} as const;

export const MESSAGE_ADDONS = [
  { messages: 500, price: 10 },
  { messages: 2000, price: 30 },
  { messages: 5000, price: 60 },
] as const;

/** Porcentaje del límite mensual de mensajes en el que se avisa al usuario (usage.service y página de precios). */
export const USAGE_WARNING_PERCENT = 80;

/** Bandeja (web-43): topes de notas, respuestas rápidas y etiquetas. Los usan la API y la web. */
export const INBOX_LIMITS = {
  noteMaxChars: 2000,
  notesPerConversationShown: 500,
  quickRepliesPerOrg: 200,
  quickReplyMaxChars: 1000,
  labelsPerOrg: 100,
  labelsPerConversation: 20,
  labelNameMaxChars: 30,
  // web-44: vistas guardadas, acciones en lote y búsqueda
  savedViewsPerUser: 20,
  savedViewNameMax: 40,
  bulkMax: 100,
  searchMinChars: 2,
} as const;

/** Bandeja (web-46): resumen y respuestas sugeridas con IA. Un solo lugar para cambiar el modelo. */
export const INBOX_AI = {
  provider: 'openai',
  model: 'gpt-4o-mini',
  /** Mensajes del plan que gasta cada generación (un resumen, o un juego de sugeridas). */
  messagesPerGeneration: 1,
  suggestionsCount: 3,
  suggestionMaxChars: 300,
  summaryMaxChars: 400,
  /** Últimos mensajes de la conversación que se le pasan al modelo. */
  transcriptMessages: 20,
  /** Recorte del prompt del agente que se le pasa a las sugeridas. */
  agentPromptMaxChars: 4000,
} as const;

/** Por qué pidió ayuda el agente (web-46). `agent_paused` lo pone el sistema. */
export const HANDOFF_REASONS = ['customer_asked', 'could_not_solve', 'out_of_scope', 'agent_paused', 'other'] as const;
export type HandoffReason = (typeof HANDOFF_REASONS)[number];

/** Atajo de respuesta rápida sin la "/": minúsculas (con tildes), números, "_" y "-". De 2 a 30. */
export const QUICK_REPLY_SHORTCUT_RE = /^[\p{Ll}\p{N}][\p{Ll}\p{N}_-]{1,29}$/u;

