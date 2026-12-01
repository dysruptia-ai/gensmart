/** Plantillas de WhatsApp en la Bandeja (web-48): prellenado, etiquetas y orden del selector. */
import {
  fillTemplate,
  humanTemplateName,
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
}

export interface TemplatesResponse {
  templates: InboxTemplate[];
  stale: boolean;
  lastSyncedAt: string | null;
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
    humanTemplateName(a.name).localeCompare(humanTemplateName(b.name), undefined, { sensitivity: 'base' }) ||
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
  if (channel !== 'whatsapp') return t('inbox.delivery.kind.otherChannel', { channel: channelLabel });
  if (kind === 'other') {
    return error?.code ? t('inbox.delivery.kind.other', { code: error.code }) : t('inbox.delivery.kind.otherNoCode');
  }
  return t(`inbox.delivery.kind.${kind}`);
}
