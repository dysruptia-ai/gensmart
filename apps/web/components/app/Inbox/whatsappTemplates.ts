/** Plantillas de WhatsApp en la Bandeja (web-48): prellenado, etiquetas y orden del selector. */
import {
  fillTemplate,
  humanTemplateName,
  templateNameFromTitle,
  templateParamNames,
  validateTemplateDraft,
  templateParamValueError,
  type DeliveryError,
  type TemplateParam,
  type TemplateUnsupportedReason,
  type WhatsAppErrorKind,
} from '@gensmart/shared';

export { fillTemplate, humanTemplateName };

/** Una plantilla de `GET /api/whatsapp/templates`. */
export interface InboxTemplate {
  id: string;
  name: string;
  language: string;
  category: string | null;
  status: string;
  parameterFormat: 'NAMED' | 'POSITIONAL';
  bodyText: string;
  params: TemplateParam[];
  supported: boolean;
  unsupportedReason: TemplateUnsupportedReason | null;
  /** web-104: los textos de sus botones de respuesta rápida. */
  quickReplies?: string[];
  /** web-48c: el nombre legible (null en las creadas en Meta). */
  title?: string | null;
  footer?: string | null;
  rejectedReason?: string | null;
  rejectionInfo?: { reason: string | null; recommendation: string | null } | null;
  source?: 'gensmart' | 'meta';
  createdByName?: string | null;
  updatedAt?: string;
}

/** Una sugerida de `GET /api/whatsapp/templates` (web-48c). */
export interface SuggestedTemplateItem {
  key: string;
  category: 'UTILITY';
  language: 'es' | 'en';
  name: string;
  title: string;
  body: string;
  examples: Record<string, string>;
  /** web-104: botones de respuesta rápida. */
  buttons?: string[];
  exists: boolean;
}

export interface TemplatesResponse {
  templates: InboxTemplate[];
  stale: boolean;
  lastSyncedAt: string | null;
  suggested?: SuggestedTemplateItem[];
  /** web-77: el WABA no tiene método de pago (`missing`, lo dice Meta) o es posible causa (`possible`). */
  paymentWarning?: 'missing' | 'possible' | null;
}

/** web-77: donde se agrega el método de pago de la cuenta de WhatsApp Business. */
export const META_BILLING_URL = 'https://business.facebook.com/billing_hub/payment_settings';

/** El nombre que se muestra: el título si lo escribió alguien; si no, el `name` legible. */
export function templateLabel(tpl: Pick<InboxTemplate, 'name'> & { title?: string | null }): string {
  return tpl.title?.trim() || humanTemplateName(tpl.name);
}

export interface PrefillContext {
  contactName: string | null;
  myName: string | null;
  orgName: string | null;
}

/** Se prellenan con el primer nombre: "Hola Laura" suena natural en WhatsApp; "Hola Laura Gómez Pérez", no. */
const FIRST_NAMES = new Set(['nombre', 'name', 'first_name', 'cliente']);
const FULL_NAMES = new Set(['nombre_completo', 'full_name', 'customer_name']);
const AGENT_NAMES = new Set(['agente', 'asesor', 'agent_name', 'vendedor']);
const ORG_NAMES = new Set(['empresa', 'negocio', 'business', 'company']);

/** El valor con que se prellena una variable con nombre (vacío si no se sabe). En positional, nunca. */
export function prefillFor(name: string, format: InboxTemplate['parameterFormat'], ctx: PrefillContext): string {
  if (format !== 'NAMED') return '';
  const key = name.toLowerCase();
  const value = FIRST_NAMES.has(key)
    ? firstName(ctx.contactName)
    : FULL_NAMES.has(key)
      ? ctx.contactName
      : AGENT_NAMES.has(key) ? ctx.myName : ORG_NAMES.has(key) ? ctx.orgName : null;
  return value?.trim() ?? '';
}

/** La primera palabra del nombre, sin signos: "¡Laura, Gómez" → "Laura". */
export function firstName(full: string | null): string | null {
  if (!full) return null;
  const word = full.trim().split(/\s+/)[0] ?? '';
  const clean = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  return clean || null;
}

export function initialValues(template: InboxTemplate, ctx: PrefillContext): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of template.params) out[p.name] = prefillFor(p.name, template.parameterFormat, ctx);
  return out;
}

/** Todas las variables tienen un valor que Meta acepta. */
export function valuesReady(template: InboxTemplate, values: Record<string, string>): boolean {
  return template.params.every((p) => templateParamValueError(values[p.name] ?? '') === null);
}

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** `nombre` → "Nombre"; `first_name` → "First name"; en positional, "Variable 1". */
export function paramLabel(name: string, format: InboxTemplate['parameterFormat'], t: Translate): string {
  if (format !== 'NAMED' || /^\d+$/.test(name)) return t('inbox.templates.variableN', { n: name });
  return humanTemplateName(name);
}

/** `es_MX` → "ES". */
export function languageChip(code: string): string {
  return (code.split('_')[0] ?? code).toUpperCase();
}

/** El idioma base de un código: `es_MX` → `es`. */
export function baseLanguage(code: string | null | undefined): string {
  return (code ?? '').split(/[_-]/)[0]?.toLowerCase() ?? '';
}

/**
 * El selector (web-48b): primero las compatibles en el idioma de la conversación, después las
 * demás compatibles y al final las aprobadas no compatibles (deshabilitadas); en cada grupo, A-Z.
 * Las que están en revisión, rechazadas o pausadas no aparecen (web-48c).
 */
export function pickerTemplates(
  templates: InboxTemplate[],
  conversationLanguage?: string | null,
): { ready: InboxTemplate[]; unsupported: InboxTemplate[] } {
  const approved = templates.filter((tpl) => tpl.status === 'APPROVED');
  const lang = baseLanguage(conversationLanguage);
  const rank = (tpl: InboxTemplate) => (lang && baseLanguage(tpl.language) === lang ? 0 : 1);
  const byName = (a: InboxTemplate, b: InboxTemplate) =>
    templateLabel(a).localeCompare(templateLabel(b), undefined, { sensitivity: 'base' }) ||
    a.language.localeCompare(b.language);
  return {
    ready: approved.filter((tpl) => tpl.supported).sort((a, b) => rank(a) - rank(b) || byName(a, b)),
    unsupported: approved.filter((tpl) => !tpl.supported).sort(byName),
  };
}

/** La elegida al abrir: la primera solo si está en el idioma de la conversación; si no, ninguna. */
export function defaultTemplateId(ready: InboxTemplate[], conversationLanguage?: string | null): string | null {
  const first = ready[0];
  if (!first) return null;
  const lang = baseLanguage(conversationLanguage);
  return lang && baseLanguage(first.language) === lang ? first.id : null;
}

/** La razón de "No entregado" en una línea. WhatsApp tiene sus razones; los demás canales, una genérica. */
export function deliveryReason(error: DeliveryError | null | undefined, channel: string, t: Translate, channelLabel: string): string {
  const kind: WhatsAppErrorKind = error?.kind ?? 'other';
  // web-91: Meta rechazó la etiqueta HUMAN_AGENT (Messenger/Instagram)
  if (kind === 'human_agent') return t('inbox.delivery.kind.human_agent');
  if (channel !== 'whatsapp') return t('inbox.delivery.kind.otherChannel', { channel: channelLabel });
  if (kind === 'other') {
    return error?.code ? t('inbox.delivery.kind.other', { code: error.code }) : t('inbox.delivery.kind.otherNoCode');
  }
  return t(`inbox.delivery.kind.${kind}`);
}

// ── web-48c: Ajustes › Plantillas de WhatsApp ───────────────────────────────

/** El grupo de estado en la tabla: rechazadas, en revisión, aprobadas y las demás. */
export function statusRank(status: string): number {
  if (status === 'REJECTED') return 0;
  if (status === 'PENDING' || status === 'IN_APPEAL') return 1;
  if (status === 'APPROVED') return 2;
  return 3;
}

/**
 * La tabla de Ajustes: sin las DELETED; primero las del idioma de la organización, dentro por estado
 * (rechazadas, en revisión, aprobadas, las demás) y después por título.
 */
export function settingsTemplates(templates: InboxTemplate[], orgLanguage: string | null | undefined): InboxTemplate[] {
  const lang = baseLanguage(orgLanguage) || 'es';
  const langRank = (tpl: InboxTemplate) => (baseLanguage(tpl.language) === lang ? 0 : 1);
  return templates
    .filter((tpl) => tpl.status !== 'DELETED')
    .sort(
      (a, b) =>
        langRank(a) - langRank(b) ||
        statusRank(a.status) - statusRank(b.status) ||
        templateLabel(a).localeCompare(templateLabel(b), undefined, { sensitivity: 'base' }) ||
        a.language.localeCompare(b.language),
    );
}

export type StatusTone = 'ok' | 'info' | 'err' | 'warn' | 'mute';

/** El chip de estado: la clave de texto y el color. */
export function statusChip(status: string): { key: string; tone: StatusTone } {
  switch (status) {
    case 'APPROVED':
      return { key: 'approved', tone: 'ok' };
    case 'PENDING':
    case 'IN_APPEAL':
      return { key: 'pending', tone: 'info' };
    case 'REJECTED':
      return { key: 'rejected', tone: 'err' };
    case 'PAUSED':
      return { key: 'paused', tone: 'warn' };
    case 'DISABLED':
      return { key: 'disabled', tone: 'mute' };
    default:
      return { key: 'other', tone: 'mute' };
  }
}

/** Las razones de rechazo de Meta que tienen texto propio; las demás usan el genérico. */
const KNOWN_REJECTIONS = new Set(['ABUSIVE_CONTENT', 'CATEGORY_NOT_AVAILABLE', 'INCORRECT_CATEGORY', 'INVALID_FORMAT', 'PROMOTIONAL', 'SCAM', 'TAG_CONTENT_MISMATCH']);

/** La clave i18n de la razón de rechazo en lenguaje claro (`rejected_reason` puede traer "CÓDIGO — texto"). */
export function rejectionKey(rejectedReason: string | null | undefined): string {
  const code = (rejectedReason ?? '').split(/\s+—\s+/)[0]!.trim().toUpperCase();
  return `inbox.waTemplates.rejection.${KNOWN_REJECTIONS.has(code) ? code : 'GENERIC'}`;
}

/** Inserta `token` en el cursor (o reemplaza la selección). Devuelve el texto nuevo y dónde queda el cursor. */
export function insertAtCursor(text: string, start: number | null | undefined, end: number | null | undefined, token: string): { text: string; cursor: number } {
  const s = Math.max(0, Math.min(start ?? text.length, text.length));
  const e = Math.max(s, Math.min(end ?? s, text.length));
  return { text: text.slice(0, s) + token + text.slice(e), cursor: s + token.length };
}

/** "Número de pedido" → `numero_de_pedido` (lo que acepta Meta en un nombre de variable: a-z y `_`). */
export function normalizeVariableName(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

/** El ejemplo con que se prellena una variable en el editor (vacío si no se sabe). */
export function exampleFor(name: string, ctx: { myName: string | null; orgName: string | null }): string {
  const key = name.toLowerCase();
  if (FIRST_NAMES.has(key)) return 'Laura';
  if (AGENT_NAMES.has(key)) return ctx.myName?.trim() || '';
  if (ORG_NAMES.has(key)) return ctx.orgName?.trim() || '';
  return '';
}

/** Los nombres legibles de los idiomas (los primeros de la lista de Meta). */
export function languageName(code: string, uiLanguage: string): string {
  const [base, region] = code.split('_');
  try {
    const names = new Intl.DisplayNames([uiLanguage === 'es' ? 'es' : 'en'], { type: 'language' });
    const label = names.of(region ? `${base}-${region}` : base!) ?? code;
    return label.charAt(0).toUpperCase() + label.slice(1);
  } catch {
    return code;
  }
}

/** Un número con WhatsApp de `GET /api/whatsapp/templates/numbers`. */
export interface TemplateNumber {
  agentId: string;
  agentName: string;
  displayPhone: string | null;
  wabaId: string;
  sharesWabaWith: string[];
}

/** "Agente de ventas · +57 300 555 0199", o solo el agente si no hay número. */
export function numberLabel(n: Pick<TemplateNumber, 'agentName' | 'displayPhone'>): string {
  return n.displayPhone ? `${n.agentName} · ${n.displayPhone}` : n.agentName;
}

export interface EditorDraft {
  title: string;
  language: string;
  category: string;
  body: string;
  footer: string;
  examples: Record<string, string>;
  /** web-72: abierto desde una sugerida; si el título no cambia, se crea con su `name`. */
  suggested?: { name: string; title: string };
  /** web-104: botones de respuesta rápida (hasta 3). */
  buttons?: string[];
}

/** web-72: el `name` que se envía al crear: el de la sugerida si el título sigue igual; si no, vacío (sale del título). */
export function draftTemplateName(draft: Pick<EditorDraft, 'title' | 'suggested'>): string {
  return draft.suggested && draft.title.trim() === draft.suggested.title.trim() ? draft.suggested.name : '';
}

export type EditorField = 'title' | 'language' | 'category' | 'body' | 'footer';
export interface EditorMessage {
  key: string;
  values?: Record<string, string>;
}
export interface EditorErrors {
  fields: Partial<Record<EditorField, EditorMessage>>;
  /** Por variable: la clave del mensaje. */
  examples: Record<string, EditorMessage>;
  /** web-104: por posición del botón. */
  buttons: Record<number, EditorMessage>;
  any: boolean;
}

export const TEMPLATE_TITLE_MAX = 80;

/** El nombre en Meta: el fijo al corregir una rechazada; si no, el que sale del título. */
export function editorName(draft: Pick<EditorDraft, 'title'>, fixedName?: string | null): string {
  return fixedName ?? templateNameFromTitle(draft.title);
}

/** Los errores del editor, por campo, con la clave i18n (`inbox.waTemplates.errors.*`). Un mensaje por campo. */
export function editorErrors(draft: EditorDraft, fixedName?: string | null): EditorErrors {
  const out: EditorErrors = { fields: {}, examples: {}, buttons: {}, any: false };
  const k = (code: string, values?: Record<string, string>): EditorMessage => ({ key: `inbox.waTemplates.errors.${code}`, ...(values ? { values } : {}) });
  const title = draft.title.trim();
  if (!title) out.fields.title = k('title_required');
  else if ([...title].length > TEMPLATE_TITLE_MAX) out.fields.title = k('title_length');

  const params = templateParamNames(draft.body);
  const examples: Record<string, string> = {};
  for (const p of params) examples[p] = draft.examples[p] ?? '';
  const name = editorName(draft, fixedName);
  const r = validateTemplateDraft({ name, language: draft.language, category: draft.category, body: draft.body, footer: draft.footer, examples, buttons: draft.buttons ?? null });
  if (!r.ok) {
    for (const e of r.errors) {
      if (e.code === 'name_format') {
        if (!out.fields.title) out.fields.title = k('name_format');
      } else if (e.field === 'examples' && e.param) {
        out.examples[e.param] ??= k('missing_example');
      } else if (e.field === 'buttons') {
        out.buttons[e.index ?? 0] ??= k(e.code);
      } else if (e.field === 'body') {
        if (out.fields.body) continue;
        if (e.code === 'dangling_param') {
          const trimmed = draft.body.trim();
          const start = trimmed.startsWith('{{');
          out.fields.body = k(start ? 'dangling_start' : 'dangling_end', { param: (start ? params[0] : params[params.length - 1]) ?? '' });
        } else {
          out.fields.body = k(e.code, e.param ? { param: e.param } : undefined);
        }
      } else if (e.field === 'footer' || e.field === 'category' || e.field === 'language') {
        out.fields[e.field] ??= k(e.code);
      }
    }
  }
  out.any = Object.keys(out.fields).length > 0 || Object.keys(out.examples).length > 0 || Object.keys(out.buttons).length > 0;
  return out;
}

/** La clave i18n de la categoría, o null si Meta trae otra. */
export function categoryKey(category: string | null): string | null {
  return category === 'UTILITY' || category === 'MARKETING' || category === 'AUTHENTICATION' ? `inbox.templates.category.${category}` : null;
}
