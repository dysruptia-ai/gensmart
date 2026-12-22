/**
 * WhatsApp (web-48): la ventana de 24 horas, por qué no se entregó un mensaje y las plantillas.
 * Funciones puras: las usan la API y la web.
 */

// ── La ventana de 24 horas ───────────────────────────────────────────────────

export const WHATSAPP_WINDOW_HOURS = 24;
const WINDOW_MS = WHATSAPP_WINDOW_HOURS * 60 * 60 * 1000;

/**
 * Se puede escribir texto libre mientras no pasen 24 horas desde el último mensaje del cliente.
 * Justo a las 24 h ya está cerrada. Sin mensajes del cliente no hay ventana (Meta rechazaría el texto).
 */
export function isWhatsAppWindowOpen(
  lastCustomerMessageAt: string | number | Date | null | undefined,
  now: number | Date = Date.now()
): boolean {
  if (lastCustomerMessageAt === null || lastCustomerMessageAt === undefined || lastCustomerMessageAt === '') return false;
  const at = new Date(lastCustomerMessageAt).getTime();
  if (!Number.isFinite(at)) return false;
  const current = typeof now === 'number' ? now : now.getTime();
  return current - at < WINDOW_MS;
}

/** El momento en que se cierra (o se cerró) la ventana; null si no hay mensaje del cliente. */
export function whatsAppWindowClosesAt(lastCustomerMessageAt: string | number | Date | null | undefined): Date | null {
  if (lastCustomerMessageAt === null || lastCustomerMessageAt === undefined || lastCustomerMessageAt === '') return null;
  const at = new Date(lastCustomerMessageAt).getTime();
  return Number.isFinite(at) ? new Date(at + WINDOW_MS) : null;
}

// ── Estado de entrega ────────────────────────────────────────────────────────

export const DELIVERY_STATUSES = ['sent', 'delivered', 'read', 'failed'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const WHATSAPP_ERROR_KINDS = [
  'window',
  'undeliverable',
  'payment',
  'marketing_limit',
  'unsupported',
  'disconnected',
  'temporary',
  /** web-91: Meta rechazó la etiqueta HUMAN_AGENT (Messenger/Instagram; por ejemplo, sin el permiso aprobado). */
  'human_agent',
  'other',
] as const;
export type WhatsAppErrorKind = (typeof WHATSAPP_ERROR_KINDS)[number];

/** Lo que se guarda en `messages.delivery_error`. */
export interface DeliveryError {
  code: number | null;
  title: string | null;
  details: string | null;
  kind: WhatsAppErrorKind;
}

/**
 * Por qué no se entregó, según el código de error de WhatsApp Cloud API
 * (developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes).
 */
export function whatsappErrorKind(code: number | null | undefined): WhatsAppErrorKind {
  switch (code) {
    case 131047: // Re-engagement message: pasaron más de 24 horas
      return 'window';
    case 131026: // Message undeliverable
      return 'undeliverable';
    case 131042: // Business eligibility payment issue
      return 'payment';
    case 131049: // Meta no entregó un mensaje de marketing (por el ecosistema)
    case 131050: // La persona dejó de recibir mensajes de marketing
    case 131066: // Reemplaza al 131049 para el marketing no entregado (desde marzo de 2027)
      return 'marketing_limit';
    case 131051: // Unsupported message type
    case 131052: // Media download error
    case 131053: // Media upload error
      return 'unsupported';
    case 190: // Access token expired / invalid
      return 'disconnected';
    case 130429: // Rate limit hit
    case 131016: // Service unavailable
    case 131000: // Something went wrong
    case 1: // API Unknown
    case 2: // API Service
      return 'temporary';
    default:
      return 'other';
  }
}

// ── Plantillas ───────────────────────────────────────────────────────────────

export const WHATSAPP_TEMPLATE_LIMITS = {
  /** Plantillas por conversación en 24 h mientras el cliente no responde. */
  perConversationPerDay: 3,
  /** Creaciones por hora por organización (Meta permite 100 por hora por WABA). */
  createsPerHourPerOrg: 20,
  bodyMaxChars: 1024,
  footerMaxChars: 60,
  paramMaxChars: 1024,
  nameMaxChars: 512,
  /** web-104: botones de respuesta rápida. Más estricto que Meta (10 botones de hasta 40 caracteres). */
  quickRepliesMax: 3,
  quickReplyMaxChars: 25,
} as const;

/** Códigos de idioma que acepta Meta. Los primeros son los que la web ofrece arriba. */
export const WHATSAPP_TEMPLATE_LANGUAGES = [
  'es', 'es_MX', 'es_AR', 'es_ES', 'en', 'en_US', 'en_GB', 'pt_BR',
  'af', 'sq', 'ar', 'az', 'bn', 'bg', 'ca', 'zh_CN', 'zh_HK', 'zh_TW', 'hr', 'cs', 'da', 'nl', 'et', 'fil',
  'fi', 'fr', 'ka', 'de', 'el', 'gu', 'ha', 'he', 'hi', 'hu', 'id', 'ga', 'it', 'ja', 'kn', 'kk', 'rw_RW',
  'ko', 'ky_KG', 'lo', 'lv', 'lt', 'mk', 'ms', 'ml', 'mr', 'nb', 'fa', 'pl', 'pt_PT', 'pa', 'ro', 'ru',
  'sr', 'sk', 'sl', 'sw', 'sv', 'ta', 'te', 'th', 'tr', 'uk', 'ur', 'uz', 'vi', 'zu',
] as const;
export type WhatsAppTemplateLanguage = (typeof WHATSAPP_TEMPLATE_LANGUAGES)[number];

export type TemplateCategory = 'MARKETING' | 'UTILITY' | 'AUTHENTICATION';
export type TemplateParameterFormat = 'NAMED' | 'POSITIONAL';

export interface TemplateParam {
  /** En positional: "1", "2"… */
  name: string;
  example: string;
}

export type TemplateUnsupportedReason = 'media_header' | 'header_param' | 'button_param' | 'carousel' | 'other';

/** Un componente de plantilla tal como lo devuelve Meta (solo lo que se lee aquí). */
export interface MetaTemplateComponent {
  type: string;
  format?: string;
  text?: string;
  example?: {
    body_text?: string[][];
    body_text_named_params?: Array<{ param_name: string; example: string }>;
    [key: string]: unknown;
  };
  buttons?: Array<{ type: string; text?: string; url?: string; [key: string]: unknown }>;
  cards?: unknown[];
  [key: string]: unknown;
}

const PARAM_RE = /\{\{\s*([^{}\s]+)\s*\}\}/g;

/** Los nombres de las variables en orden de aparición, sin repetir. */
export function templateParamNames(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(PARAM_RE)) {
    const name = match[1]!;
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

/** El cuerpo y sus variables (con el ejemplo de Meta) a partir de los componentes. */
export function extractTemplateBody(
  components: MetaTemplateComponent[] | null | undefined,
  parameterFormat?: string | null
): { bodyText: string; params: TemplateParam[] } {
  const body = (components ?? []).find((c) => c.type?.toUpperCase() === 'BODY');
  const bodyText = typeof body?.text === 'string' ? body.text : '';
  const names = templateParamNames(bodyText);
  const named = body?.example?.body_text_named_params ?? [];
  const positional = body?.example?.body_text?.[0] ?? [];
  const isNamed = (parameterFormat ?? '').toUpperCase() === 'NAMED';
  const params = names.map((name) => {
    const example = isNamed
      ? named.find((p) => p.param_name === name)?.example
      : /^\d+$/.test(name)
        ? positional[Number(name) - 1]
        : undefined;
    return { name, example: typeof example === 'string' ? example : '' };
  });
  return { bodyText, params };
}

/**
 * Si GenSmart puede enviar la plantilla: solo el cuerpo lleva variables. Se permiten encabezado de texto
 * sin variables, pie y botones sin variables (respuesta rápida, URL fija, teléfono).
 */
export function templateSupport(
  components: MetaTemplateComponent[] | null | undefined
): { supported: true; unsupportedReason: null } | { supported: false; unsupportedReason: TemplateUnsupportedReason } {
  const no = (unsupportedReason: TemplateUnsupportedReason) => ({ supported: false as const, unsupportedReason });
  const list = components ?? [];
  if (!list.some((c) => c.type?.toUpperCase() === 'BODY')) return no('other');
  for (const c of list) {
    const type = (c.type ?? '').toUpperCase();
    if (type === 'CAROUSEL') return no('carousel');
    if (type === 'HEADER') {
      const format = (c.format ?? 'TEXT').toUpperCase();
      if (format !== 'TEXT') return no('media_header');
      if (templateParamNames(c.text ?? '').length > 0) return no('header_param');
    } else if (type === 'BUTTONS') {
      for (const b of c.buttons ?? []) {
        const bt = (b.type ?? '').toUpperCase();
        if (bt === 'QUICK_REPLY' || bt === 'PHONE_NUMBER') continue;
        if (bt === 'URL') {
          if (templateParamNames(b.url ?? '').length > 0) return no('button_param');
          continue;
        }
        if (bt === 'COPY_CODE') return no('button_param');
        return no('other');
      }
    } else if (type !== 'BODY' && type !== 'FOOTER') {
      return no('other');
    }
  }
  return { supported: true, unsupportedReason: null };
}

export type TemplateSegment = { kind: 'text'; text: string } | { kind: 'param'; name: string };

/** El cuerpo partido en texto y variables (la web pinta las variables en negrita). */
export function templateSegments(body: string): TemplateSegment[] {
  const out: TemplateSegment[] = [];
  let last = 0;
  for (const match of body.matchAll(PARAM_RE)) {
    const index = match.index ?? 0;
    if (index > last) out.push({ kind: 'text', text: body.slice(last, index) });
    out.push({ kind: 'param', name: match[1]! });
    last = index + match[0].length;
  }
  if (last < body.length) out.push({ kind: 'text', text: body.slice(last) });
  return out;
}

/** El cuerpo con las variables reemplazadas. Las que no tienen valor quedan como `{{nombre}}`. */
export function fillTemplate(body: string, values: Record<string, string>): string {
  return body.replace(PARAM_RE, (whole, name: string) => {
    const value = values[name];
    return typeof value === 'string' && value !== '' ? value : whole;
  });
}

/** `seguimiento_cotizacion` → "Seguimiento cotizacion". */
export function humanTemplateName(name: string): string {
  const text = name.replace(/_+/g, ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : name;
}

export type TemplateParamValueError = 'param_empty' | 'param_newline' | 'param_spaces' | 'param_length';

/** Un valor de variable que Meta acepta: sin vacíos, saltos de línea, tabulaciones ni más de 4 espacios seguidos. */
export function templateParamValueError(value: string): TemplateParamValueError | null {
  if (!value || !value.trim()) return 'param_empty';
  if (/[\n\r\t]/.test(value)) return 'param_newline';
  if (/ {5,}/.test(value)) return 'param_spaces';
  if ([...value].length > WHATSAPP_TEMPLATE_LIMITS.paramMaxChars) return 'param_length';
  return null;
}

// ── Validación de un borrador (crear desde GenSmart) ────────────────────────

export interface TemplateDraft {
  name: string;
  language: string;
  category: string;
  body: string;
  footer?: string | null;
  /** Ejemplo de cada variable con nombre del cuerpo. */
  examples: Record<string, string>;
  /** web-104: textos de los botones de respuesta rápida, en orden. */
  buttons?: string[] | null;
}

export type TemplateDraftErrorCode =
  | 'name_format'
  | 'category'
  | 'language'
  | 'body_length'
  | 'body_whitespace'
  | 'param_name'
  | 'duplicate_param'
  | 'dangling_param'
  | 'adjacent_params'
  | 'missing_example'
  | 'footer_length'
  | 'footer_param'
  | 'button_count'
  | 'button_empty'
  | 'button_length'
  | 'button_format'
  | 'button_duplicate';

export interface TemplateDraftError {
  code: TemplateDraftErrorCode;
  field: 'name' | 'category' | 'language' | 'body' | 'footer' | 'examples' | 'buttons';
  param?: string;
  /** Solo en `buttons`: qué botón (0 es el primero). */
  index?: number;
}

const NAME_RE = /^[a-z0-9_]{1,512}$/;
const PARAM_NAME_RE = /^[a-z_]+$/;

export function validateTemplateDraft(draft: TemplateDraft): { ok: true } | { ok: false; errors: TemplateDraftError[] } {
  const errors: TemplateDraftError[] = [];
  if (typeof draft.name !== 'string' || !NAME_RE.test(draft.name)) errors.push({ code: 'name_format', field: 'name' });
  if (draft.category !== 'UTILITY' && draft.category !== 'MARKETING') errors.push({ code: 'category', field: 'category' });
  if (!(WHATSAPP_TEMPLATE_LANGUAGES as readonly string[]).includes(draft.language)) errors.push({ code: 'language', field: 'language' });

  const body = typeof draft.body === 'string' ? draft.body : '';
  const length = [...body].length;
  if (!body.trim() || length > WHATSAPP_TEMPLATE_LIMITS.bodyMaxChars) errors.push({ code: 'body_length', field: 'body' });
  if (/\t/.test(body) || / {5,}/.test(body)) errors.push({ code: 'body_whitespace', field: 'body' });

  const seen = new Set<string>();
  for (const match of body.matchAll(PARAM_RE)) {
    const name = match[1]!;
    if (!PARAM_NAME_RE.test(name)) {
      errors.push({ code: 'param_name', field: 'body', param: name });
    } else if (seen.has(name)) {
      errors.push({ code: 'duplicate_param', field: 'body', param: name });
    }
    seen.add(name);
  }
  // Llaves sueltas que no forman una variable ({{ nombre completo }}, {{}}…)
  if (/\{\{|\}\}/.test(body.replace(PARAM_RE, ''))) errors.push({ code: 'param_name', field: 'body' });
  const trimmed = body.trim();
  if (seen.size > 0 && (/^\{\{[^{}]*\}\}/.test(trimmed) || /\{\{[^{}]*\}\}$/.test(trimmed))) {
    errors.push({ code: 'dangling_param', field: 'body' });
  }
  if (/\}\}[\s\p{P}]*\{\{/u.test(body)) errors.push({ code: 'adjacent_params', field: 'body' });
  for (const name of seen) {
    if (!PARAM_NAME_RE.test(name)) continue;
    const example = draft.examples?.[name];
    if (typeof example !== 'string' || !example.trim()) errors.push({ code: 'missing_example', field: 'examples', param: name });
  }

  const footer = draft.footer ?? '';
  if ([...footer].length > WHATSAPP_TEMPLATE_LIMITS.footerMaxChars) errors.push({ code: 'footer_length', field: 'footer' });
  if (/\{\{|\}\}/.test(footer)) errors.push({ code: 'footer_param', field: 'footer' });

  const buttons = draft.buttons ?? [];
  if (buttons.length > WHATSAPP_TEMPLATE_LIMITS.quickRepliesMax) errors.push({ code: 'button_count', field: 'buttons' });
  const labels = new Set<string>();
  buttons.forEach((raw, index) => {
    const label = raw.trim();
    const key = label.toLowerCase();
    if (!label) errors.push({ code: 'button_empty', field: 'buttons', index });
    else if ([...label].length > WHATSAPP_TEMPLATE_LIMITS.quickReplyMaxChars) errors.push({ code: 'button_length', field: 'buttons', index });
    else if (/\{\{|\}\}|[\n\r\t]/.test(label)) errors.push({ code: 'button_format', field: 'buttons', index });
    else if (labels.has(key)) errors.push({ code: 'button_duplicate', field: 'buttons', index });
    labels.add(key);
  });

  return errors.length ? { ok: false, errors } : { ok: true };
}

/** web-104: los textos de los botones de respuesta rápida de una plantilla (los demás botones no cuentan). */
export function templateQuickReplies(components: MetaTemplateComponent[] | null | undefined): string[] {
  return (components ?? [])
    .filter((c) => c.type?.toUpperCase() === 'BUTTONS')
    .flatMap((c) => c.buttons ?? [])
    .filter((b) => b.type?.toUpperCase() === 'QUICK_REPLY' && typeof b.text === 'string')
    .map((b) => b.text as string);
}

// ── web-48c: nombre desde el título, sugeridas y razones de rechazo ─────────

/**
 * "Seguimiento de cotización" → `seguimiento_de_cotizacion`: minúsculas, sin tildes (ñ → n), espacios y
 * signos → `_`, sin `_` repetidos ni en los extremos, hasta 64 caracteres.
 */
export function templateNameFromTitle(title: string): string {
  return title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64)
    .replace(/_+$/g, '');
}

/** El nombre libre: `base`, `base_2`, `base_3`… (sin pasar de 64 caracteres). */
export function uniqueTemplateName(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `_${n}`;
    const candidate = base.slice(0, 64 - suffix.length).replace(/_+$/g, '') + suffix;
    if (!taken.has(candidate)) return candidate;
  }
}

export const SUGGESTED_TEMPLATE_KEYS = ['follow_up', 'quote', 'appointment', 'appointment_confirm'] as const;
export type SuggestedTemplateKey = (typeof SUGGESTED_TEMPLATE_KEYS)[number];
export type SuggestedTemplateLanguage = 'es' | 'en';

export interface SuggestedTemplateVariant {
  name: string;
  title: string;
  body: string;
  examples: Record<string, string>;
  /** web-104: botones de respuesta rápida. */
  buttons?: string[];
}

export interface SuggestedTemplate {
  key: SuggestedTemplateKey;
  category: 'UTILITY';
  es: SuggestedTemplateVariant;
  en: SuggestedTemplateVariant;
}

/** Las sugeridas (web-48c y web-104), de Utilidad, en ES y EN. */
export const WHATSAPP_SUGGESTED_TEMPLATES: readonly SuggestedTemplate[] = [
  {
    key: 'follow_up',
    category: 'UTILITY',
    es: {
      name: 'retomar_conversacion',
      title: 'Retomar la conversación',
      body: 'Hola {{nombre}}, soy {{agente}} de {{empresa}}. Te escribo para continuar con tu consulta. ¿Seguimos por aquí?',
      examples: { nombre: 'Laura', agente: 'Camila', empresa: 'Tienda Aurora' },
    },
    en: {
      name: 'follow_up_conversation',
      title: 'Follow up on the conversation',
      body: "Hi {{first_name}}, this is {{agent_name}} from {{company}}. I'm following up on your question. Shall we continue here?",
      examples: { first_name: 'Laura', agent_name: 'Camila', company: 'Tienda Aurora' },
    },
  },
  {
    key: 'quote',
    category: 'UTILITY',
    es: {
      name: 'seguimiento_cotizacion',
      title: 'Seguimiento de cotización',
      body: 'Hola {{nombre}}, soy {{agente}} de {{empresa}}. Te escribo para saber si pudiste revisar la cotización que te enviamos.',
      examples: { nombre: 'Laura', agente: 'Camila', empresa: 'Tienda Aurora' },
    },
    en: {
      name: 'quote_follow_up',
      title: 'Quote follow-up',
      body: "Hi {{first_name}}, this is {{agent_name}} from {{company}}. I'm checking whether you had a chance to review the quote we sent you.",
      examples: { first_name: 'Laura', agent_name: 'Camila', company: 'Tienda Aurora' },
    },
  },
  {
    key: 'appointment',
    category: 'UTILITY',
    es: {
      name: 'recordatorio_cita',
      title: 'Recordatorio de cita',
      body: 'Hola {{nombre}}, te recordamos tu cita del {{fecha}}. Responde 1 para confirmar o 2 para cambiarla.',
      examples: { nombre: 'Laura', fecha: 'jueves 7 de noviembre a las 10:00' },
    },
    en: {
      name: 'appointment_reminder',
      title: 'Appointment reminder',
      body: 'Hi {{first_name}}, this is a reminder of your appointment on {{date}}. Reply 1 to confirm or 2 to reschedule.',
      examples: { first_name: 'Laura', date: 'Thursday, November 7 at 10:00' },
    },
  },
  // web-104: la del recordatorio automático de citas. Otro nombre: Meta no deja reusar el de `appointment`.
  {
    key: 'appointment_confirm',
    category: 'UTILITY',
    es: {
      name: 'recordatorio_cita_confirmacion',
      title: 'Recordatorio de cita con confirmación',
      body: 'Hola {{nombre}}, te recordamos tu cita de {{servicio}} el {{fecha}} a las {{hora}} en {{empresa}}. ¿Nos confirmas tu asistencia?',
      examples: { nombre: 'Laura', servicio: 'limpieza dental', fecha: 'jueves 7 de noviembre', hora: '10:00 a. m.', empresa: 'Clínica Aurora' },
      buttons: ['Confirmo', 'Necesito cambiarla'],
    },
    en: {
      name: 'appointment_reminder_confirmation',
      title: 'Appointment reminder with confirmation',
      body: 'Hi {{first_name}}, this is a reminder of your {{service}} appointment on {{date}} at {{time}} at {{company}}. Can you confirm you will attend?',
      examples: { first_name: 'Laura', service: 'dental cleaning', date: 'Thursday, November 7', time: '10:00 AM', company: 'Aurora Clinic' },
      buttons: ['Confirm', 'I need to change it'],
    },
  },
];

/**
 * web-72: ¿esta plantilla es la sugerida? Cuenta su `name` (`retomar_conversacion`) y el que sale de su
 * título (`retomar_la_conversacion`, como la creaba "Usar esta" antes), con o sin sufijo `_2`, `_3`…
 */
export function isSuggestedTemplateName(name: string, variant: Pick<SuggestedTemplateVariant, 'name' | 'title'>): boolean {
  const bases = [variant.name, templateNameFromTitle(variant.title)];
  return bases.some((base) => name === base || new RegExp(`^${base}_\\d+$`).test(name));
}

/** El idioma de las sugeridas: `es` si la organización está en español (o no dice nada), si no `en`. */
export function suggestedLanguage(orgLanguage: string | null | undefined): SuggestedTemplateLanguage {
  const base = (orgLanguage ?? '').split(/[_-]/)[0]?.toLowerCase();
  return base === 'en' ? 'en' : 'es';
}

/** Las variables que la web ofrece insertar, por idioma base. */
export const TEMPLATE_INSERT_VARIABLES: Record<SuggestedTemplateLanguage, readonly string[]> = {
  es: ['nombre', 'agente', 'empresa'],
  en: ['first_name', 'agent_name', 'company'],
};

/**
 * Razones de rechazo de Meta (`reason` del webhook y `rejected_reason` de la API). `NONE` = pausada.
 * `CATEGORY_NOT_AVAILABLE` está marcada como obsoleta, pero puede llegar en plantillas viejas.
 */
export const TEMPLATE_REJECTION_REASONS = [
  'ABUSIVE_CONTENT',
  'CATEGORY_NOT_AVAILABLE',
  'INCORRECT_CATEGORY',
  'INVALID_FORMAT',
  'PROMOTIONAL',
  'SCAM',
  'TAG_CONTENT_MISMATCH',
] as const;
export type TemplateRejectionReason = (typeof TEMPLATE_REJECTION_REASONS)[number];

/** La razón conocida dentro de `rejected_reason` (que puede traer "INVALID_FORMAT — texto libre"); si no, null. */
export function templateRejectionCode(rejected: string | null | undefined): TemplateRejectionReason | null {
  if (!rejected) return null;
  const head = rejected.split(/\s+—\s+/)[0]!.trim().toUpperCase();
  return (TEMPLATE_REJECTION_REASONS as readonly string[]).includes(head) ? (head as TemplateRejectionReason) : null;
}
