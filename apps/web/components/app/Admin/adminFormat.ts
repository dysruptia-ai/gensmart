/**
 * Reglas puras de Admin (web-61): textos de plan y de estado, fechas y paginación.
 * El estado lo decide la API (una sola regla en `admin-orgs.service.ts`); aquí solo se nombra.
 * Sin React para poder probarlas (`adminFormat.test.ts`).
 */

export const ADMIN_PLANS = ['solo', 'starter', 'pro', 'enterprise'] as const;
export type AdminPlan = (typeof ADMIN_PLANS)[number];

/**
 * web-65: el filtro de la lista también tiene el plan interno `partner` (socio aprobado sin plan pagado),
 * que no se asigna desde Admin (no está en ADMIN_PLANS) ni se vende.
 */
export const ADMIN_FILTER_PLANS = [...ADMIN_PLANS, 'partner'] as const;
export type AdminFilterPlan = (typeof ADMIN_FILTER_PLANS)[number];

export function isAdminFilterPlan(plan: string): plan is AdminFilterPlan {
  return (ADMIN_FILTER_PLANS as readonly string[]).includes(plan);
}

/** El mismo orden de prioridad que `SQL_ORG_STATUS` en la API (web-61b: borrado programado y cancelada). */
export const ORG_STATUSES = [
  'suspended_manual',
  'suspended',
  'deletion_scheduled',
  'internal',
  'past_due',
  'sub_account',
  'canceled',
  'trial',
  'paying',
  'assigned',
] as const;
export type OrgStatus = (typeof ORG_STATUSES)[number];

export type Tone = 'ok' | 'warn' | 'err' | 'info' | 'neutral';

export function isAdminPlan(plan: string): plan is AdminPlan {
  return (ADMIN_PLANS as readonly string[]).includes(plan);
}

/** Nombre visible del plan. `free` ya no existe (migración 063): un plan desconocido se muestra tal cual, con mayúscula. */
export function planLabel(plan: string, t: (key: string) => string): string {
  if (isAdminFilterPlan(plan)) return t(`admin.plans.${plan}`);
  return plan ? plan.charAt(0).toUpperCase() + plan.slice(1) : '—';
}

export interface StatusInput {
  status: string;
  trialEndsAt?: string | null;
  firstChargeAt?: string | null;
  /** web-77: cancelación programada en Stripe (aún pagando hasta esa fecha). */
  cancelAt?: string | null;
  parent?: { id: string; name: string } | null;
  deletionScheduledAt?: string | null;
}

export interface StatusView {
  key: string;
  values?: Record<string, string>;
  tone: Tone;
}

/** Texto y color del estado. `formatDate` recibe la fecha ISO. */
export function statusView(o: StatusInput, formatDate: (iso: string) => string): StatusView {
  switch (o.status) {
    case 'suspended_manual':
      return { key: 'admin.status.suspended_manual', tone: 'err' };
    case 'suspended':
      return { key: 'admin.status.suspended', tone: 'err' };
    case 'deletion_scheduled':
      return o.deletionScheduledAt
        ? { key: 'admin.status.deletion_scheduled', values: { date: formatDate(o.deletionScheduledAt) }, tone: 'err' }
        : { key: 'admin.status.deletion_scheduledShort', tone: 'err' };
    case 'internal':
      return { key: 'admin.status.internal', tone: 'info' };
    case 'past_due':
      return { key: 'admin.status.past_due', tone: 'err' };
    case 'canceled':
      return { key: 'admin.status.canceled', tone: 'warn' };
    case 'sub_account':
      return o.parent
        ? { key: 'admin.status.sub_account', values: { parent: o.parent.name }, tone: 'info' }
        : { key: 'admin.status.sub_accountShort', tone: 'info' };
    case 'trial':
      return o.trialEndsAt
        ? { key: 'admin.status.trial', values: { date: formatDate(o.trialEndsAt) }, tone: 'warn' }
        : { key: 'admin.status.trialShort', tone: 'warn' };
    case 'paying':
      if (o.cancelAt) return { key: 'admin.status.payingCanceled', values: { date: formatDate(o.cancelAt) }, tone: 'warn' };
      return o.firstChargeAt
        ? { key: 'admin.status.payingFirstCharge', values: { date: formatDate(o.firstChargeAt) }, tone: 'ok' }
        : { key: 'admin.status.paying', tone: 'ok' };
    default:
      return { key: 'admin.status.assigned', tone: 'neutral' };
  }
}

/** Nombre corto del estado (filtro): sin fecha ni madre. */
export function statusShortKey(status: OrgStatus): string {
  if (status === 'trial') return 'admin.status.trialShort';
  if (status === 'sub_account') return 'admin.status.sub_accountShort';
  if (status === 'deletion_scheduled') return 'admin.status.deletion_scheduledShort';
  return `admin.status.${status}`;
}

export interface StatusLegendItem {
  status: OrgStatus;
  /** Etiqueta del estado tal como se lee en la leyenda. */
  labelKey: string;
  /** Frase corta que lo explica. */
  descKey: string;
  /** El mismo color que la etiqueta de la tabla. */
  tone: Tone;
}

/**
 * Orden de lectura de la leyenda "¿Qué significa cada estado?" (no el de prioridad).
 * Para un estado nuevo: añádelo aquí y crea `admin.orgs.stateLegend.<status>`.
 */
export const STATUS_LEGEND_ORDER: readonly OrgStatus[] = [
  'paying',
  'trial',
  'assigned',
  'internal',
  'past_due',
  'canceled',
  'sub_account',
  'suspended',
  'suspended_manual',
  'deletion_scheduled',
];

export function statusLegend(): StatusLegendItem[] {
  return STATUS_LEGEND_ORDER.map((status) => ({
    status,
    labelKey: status === 'trial' ? 'admin.orgs.stateLegend.trialLabel' : statusShortKey(status),
    descKey: `admin.orgs.stateLegend.${status}`,
    tone: statusView({ status }, () => '').tone,
  }));
}

const locale = (lang: string): string => (lang === 'es' ? 'es-CO' : 'en-US');

/** "6 dic." / "Dec 6"; con otro año, "12 mar. 2025". */
export function shortDate(iso: string, lang: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString(locale(lang), sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}

/** "hoy", "ayer" o la fecha corta (para "Se registró"). */
export function signupDate(iso: string, lang: string, now: Date = new Date()): { key?: 'today' | 'yesterday'; text: string } {
  const d = new Date(iso);
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  if (diff === 0) return { key: 'today', text: '' };
  if (diff === 1) return { key: 'yesterday', text: '' };
  return { text: shortDate(iso, lang, now) };
}

export function formatNumber(n: number, lang: string): string {
  return n.toLocaleString(locale(lang));
}

/** "1–20 de 312" y el número de páginas. */
export function pageRange(page: number, limit: number, total: number): { from: number; to: number; pages: number } {
  const pages = Math.max(1, Math.ceil(total / limit));
  if (total === 0) return { from: 0, to: 0, pages };
  const from = (page - 1) * limit + 1;
  return { from, to: Math.min(total, page * limit), pages };
}

/** Clave del rol de una persona en la organización (desconocido → Miembro). */
export function roleKey(role: string): string {
  return role === 'owner' || role === 'admin' ? `admin.org.roles.${role}` : 'admin.org.roles.member';
}

/** "cus_Q8x…41aD": los ids de Stripe acortados para la tabla. */
export function shortStripeId(id: string): string {
  return id.length > 14 ? `${id.slice(0, 7)}…${id.slice(-4)}` : id;
}

/** Días de prueba válidos: entero de 1 a 90 (lo mismo que acepta la API). */
export function parseTrialDays(raw: string): number | null {
  const v = raw.trim();
  if (!/^\d+$/.test(v)) return null;
  const n = parseInt(v, 10);
  return n >= 1 && n <= 90 ? n : null;
}

/** "order.created, order.shipped" → ["order.created", "order.shipped"] (sin vacíos ni repetidos). */
export function parseEvents(raw: string): string[] {
  return [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))];
}

/** web-76c: costo en USD con 2 decimales (o 4 si es menor de un centavo y no es cero). */
export function formatUsd(usd: number, lang: string): string {
  const digits = usd > 0 && usd < 0.01 ? 4 : 2;
  return new Intl.NumberFormat(lang === 'es' ? 'es' : 'en', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(usd);
}
