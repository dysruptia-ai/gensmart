/**
 * Plan y facturación (web-57): funciones puras (sin React ni i18n) para poder probarlas solas.
 * Precios, descuentos, límites y paquetes salen de `@gensmart/shared`: nada escrito a mano.
 */
import { MESSAGE_ADDONS, PLAN_LIMITS, PRICING, planChangeDirection } from '@gensmart/shared';
import type { SubscriptionData } from './types';

export type PlanName = 'solo' | 'starter' | 'pro' | 'enterprise';
export type Interval = 'monthly' | 'quarterly' | 'yearly';
export type AddonKey = `messages_${(typeof MESSAGE_ADDONS)[number]['messages']}`;

export const PLAN_ORDER: readonly PlanName[] = ['solo', 'starter', 'pro', 'enterprise'];
export const INTERVALS: readonly Interval[] = ['monthly', 'quarterly', 'yearly'];

export const isPlanName = (p: string | null | undefined): p is PlanName => !!p && (PLAN_ORDER as readonly string[]).includes(p);

export const isInterval = (i: string | null | undefined): i is Interval => i === 'monthly' || i === 'quarterly' || i === 'yearly';

/**
 * web-67: `plan`, `interval`, `value` y `currency` de `begin_checkout` y `purchase`. `value` es el precio
 * de lista del periodo (PRICING), sin descuentos de cupón: el cobro real lo tiene Stripe.
 */
export function checkoutValue(plan: PlanName, interval: Interval): { plan: PlanName; interval: Interval; value: number; currency: 'USD' } {
  return { plan, interval, value: PRICING[plan][interval], currency: 'USD' };
}

export function planLabel(plan: string): string {
  return plan.charAt(0).toUpperCase() + plan.slice(1);
}

/** El mismo locale de la plataforma (org-time.ts): "5.000" y "US$ 78,30" en español. */
function locale(language: string): string {
  return language === 'es' ? 'es-CO' : 'en-US';
}

/** Número entero con separador de miles del idioma ("5.000" / "5,000"). */
export function formatCount(n: number, language: string): string {
  return new Intl.NumberFormat(locale(language)).format(n);
}

/** Moneda sin el espacio entre el símbolo y el número ("US$78,30", como el diseño). */
function currency(language: string, code: string, digits?: number): (n: number) => string {
  const f = new Intl.NumberFormat(locale(language), {
    style: 'currency',
    currency: code,
    ...(digits !== undefined ? { minimumFractionDigits: digits, maximumFractionDigits: digits } : {}),
  });
  return (n) =>
    f
      .formatToParts(n)
      .filter((p, i, all) => !(p.type === 'literal' && /^\s+$/.test(p.value) && (all[i - 1]?.type === 'currency' || all[i + 1]?.type === 'currency')))
      .map((p) => p.value)
      .join('');
}

/**
 * "US$78,30" (es) / "$78.30" (en). Los enteros van sin decimales ("US$79"); `digits` fija los
 * decimales (3 para el precio por mensaje: "US$0,020").
 */
export function formatUsd(amount: number, language: string, digits?: number): string {
  return currency(language, 'USD', digits ?? (Number.isInteger(amount) ? 0 : 2))(amount);
}

/** Monto de una factura de Stripe (centavos) en su moneda, en el idioma del usuario. */
export function formatInvoiceAmount(minorUnits: number, code: string, language: string): string {
  return currency(language, code.toUpperCase())(minorUnits / 100);
}

/** Precio del ciclo (lo que se cobra cada vez). */
export function planPrice(plan: PlanName, interval: Interval): number {
  return PRICING[plan][interval];
}

/** Equivalente mensual: trimestral ÷ 3, anual ÷ 12 (redondeado a centavos). */
export function monthlyEquivalent(plan: PlanName, interval: Interval): number {
  const months = interval === 'monthly' ? 1 : interval === 'quarterly' ? 3 : 12;
  return Math.round((PRICING[plan][interval] / months) * 100) / 100;
}

/** Descuento del ciclo en porcentaje entero (10, 20) o null en el mensual. */
export function intervalDiscount(interval: Interval): number | null {
  if (interval === 'monthly') return null;
  const p = PRICING.solo;
  return Math.round((interval === 'quarterly' ? p.quarterlyDiscount : p.yearlyDiscount) * 100);
}

/** El intervalo de la suscripción (`month`, `quarter`, `year` o el nombre largo) como `Interval`. */
export function toInterval(raw: string | null | undefined): Interval | null {
  switch (raw) {
    case 'month':
    case 'monthly':
      return 'monthly';
    case 'quarter':
    case 'quarterly':
      return 'quarterly';
    case 'year':
    case 'yearly':
      return 'yearly';
    default:
      return null;
  }
}

/** Lo incluido en un plan, desde `PLAN_LIMITS` (null = ilimitado). */
export interface PlanIncludes {
  agents: number | null;
  messages: number;
  contacts: number | null;
  knowledgeFiles: number | null;
  subAccounts: number | null;
  channels: number;
  /** web-100: Pro y Enterprise. */
  coexistence: boolean;
  proactive: boolean;
}

const finite = (n: number): number | null => (Number.isFinite(n) ? n : null);

export function planIncludes(plan: PlanName): PlanIncludes {
  const l = PLAN_LIMITS[plan];
  return {
    agents: finite(l.agents),
    messages: l.messagesPerMonth,
    contacts: finite(l.contacts),
    knowledgeFiles: finite(l.knowledgeFiles),
    subAccounts: finite(l.subAccounts),
    channels: l.channels.length,
    coexistence: l.whatsappCoexistence,
    proactive: l.proactiveFollowups,
  };
}

export interface UsageItem {
  used: number;
  limit: number | null;
  percent: number;
  addonMessages?: number;
}

/** web-60: lo de una organización de la familia en el mes. */
export interface OrgUsage {
  messages: number;
  agents: number;
  contacts: number;
}

export interface BreakdownRow extends OrgUsage {
  orgId: string;
  name: string;
}

export interface UsageData {
  messages: UsageItem;
  agents: UsageItem;
  contacts: UsageItem;
  knowledgeFiles: UsageItem;
  /** web-60, solo en una subcuenta: el plan de la madre, su nombre y lo que gastó la subcuenta. */
  plan?: string;
  parentName?: string;
  ownUsage?: OrgUsage;
  /** web-60, solo en una madre con subcuentas: la madre primero. */
  breakdown?: BreakdownRow[];
}

/** web-60: la tabla "Por cuenta" (null = no va: sin subcuentas o en una subcuenta). */
export function breakdownRows(usage: UsageData | null): BreakdownRow[] | null {
  const rows = usage?.breakdown;
  return rows && rows.length > 1 ? rows : null;
}

/**
 * web-60: lo que muestra la tarjeta "Usa el plan de {madre}" en una subcuenta (null = no es subcuenta
 * o el uso no llegó). `plan` sale del uso (el de la madre) y, si falta, de la propia organización.
 */
export interface ParentPlanView {
  parentName: string;
  plan: string;
  ownMessages: number;
  familyMessages: number;
}

export function parentPlanView(
  usage: UsageData | null,
  parent: { name: string } | null,
  orgPlan: string | null | undefined
): ParentPlanView | null {
  if (!parent) return null;
  return {
    parentName: usage?.parentName || parent.name,
    plan: usage?.plan ?? orgPlan ?? 'solo',
    ownMessages: usage?.ownUsage?.messages ?? 0,
    familyMessages: usage?.messages.used ?? 0,
  };
}

/** Tono de la barra: los mismos cortes de antes (60 % y 80 %). */
export function barTone(percent: number): 'ok' | 'warn' | 'bad' {
  if (percent >= 80) return 'bad';
  if (percent >= 60) return 'warn';
  return 'ok';
}

/**
 * Lo que el uso actual supera en el plan elegido. Comprobado en la API (web-57):
 * - agentes: `checkAgentLimit` (middleware/planLimits.ts) solo frena crear; los que hay siguen;
 * - archivos: `checkKnowledgeLimit` y la subida (routes/agents.ts) solo frenan subir más;
 * - contactos: se siguen creando y sale el aviso (`notifyContactLimitReached`, routes/widget.ts…).
 */
export interface DowngradeOverage {
  kind: 'agents' | 'knowledgeFiles' | 'contacts';
  used: number;
  limit: number;
}

export function downgradeOverages(usage: UsageData | null, target: PlanName): DowngradeOverage[] {
  if (!usage) return [];
  const inc = planIncludes(target);
  const out: DowngradeOverage[] = [];
  const check = (kind: DowngradeOverage['kind'], used: number, limit: number | null) => {
    if (limit !== null && used > limit) out.push({ kind, used, limit });
  };
  check('agents', usage.agents.used, inc.agents);
  check('knowledgeFiles', usage.knowledgeFiles.used, inc.knowledgeFiles);
  check('contacts', usage.contacts.used, inc.contacts);
  return out;
}

/** web-101: con un número en coexistencia, al pasar a un plan que no la incluye ya no se podrá volver a conectar. */
export function coexistenceWarning(hasCoexistence: boolean, target: PlanName): boolean {
  return hasCoexistence && !planIncludes(target).coexistence;
}

/**
 * Día en que se reinician los mensajes (AAAA-MM-01 del mes siguiente). El contador es por mes
 * calendario (`usage:<org>:<AAAA-MM>:messages`), no por período del plan. Mismo cálculo que
 * `resetsOn` de /api/dashboard/stats (web-55b).
 */
export function messagesResetOn(now: Date = new Date()): string {
  const y = now.getMonth() === 11 ? now.getFullYear() + 1 : now.getFullYear();
  const m = ((now.getMonth() + 1) % 12) + 1;
  return `${y}-${String(m).padStart(2, '0')}-01`;
}

/** Último día del mes en curso (AAAA-MM-DD): hasta ahí valen los mensajes extra. */
export function lastDayOfMonth(now: Date = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "15 de diciembre de 2026" en la zona de la organización (undefined = la del navegador). */
export function formatOrgDate(iso: string | Date, timeZone: string | undefined, language: string): string {
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(language === 'es' ? 'es' : 'en-US', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

/**
 * Qué línea de resumen va antes de confirmar el cambio:
 * - `prorated`: con suscripción, la diferencia del período va a la próxima factura
 *   (`proration_behavior: 'create_prorations'`, billing-checkout.ts);
 * - `endsTrial` / `today`: sin suscripción, Checkout cobra hoy (web-92). Con la prueba en curso se avisa
 *   que la prueba termina al pagar; sin prueba, solo "se cobra hoy".
 */
export type SummaryCase = { kind: 'prorated' } | { kind: 'endsTrial' } | { kind: 'today' };

export function summaryCase(hasSubscription: boolean, trialEndsAt: string | null, now: number): SummaryCase {
  if (hasSubscription) return { kind: 'prorated' };
  if (!trialEndsAt) return { kind: 'today' };
  const end = new Date(trialEndsAt).getTime();
  return Number.isNaN(end) || end <= now ? { kind: 'today' } : { kind: 'endsTrial' };
}

/** Paquetes de mensajes extra desde `MESSAGE_ADDONS` (el precio por mensaje se calcula). */
export interface Addon {
  key: AddonKey;
  messages: number;
  price: number;
  perMessage: number;
}

export function messageAddons(): Addon[] {
  return MESSAGE_ADDONS.map((a) => ({
    key: `messages_${a.messages}` as AddonKey,
    messages: a.messages,
    price: a.price,
    perMessage: a.price / a.messages,
  }));
}

/** Estados de factura de Stripe que tienen texto propio; el resto cae en "unknown". */
export const INVOICE_STATUSES = ['paid', 'open', 'void', 'uncollectible', 'draft'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number] | 'unknown';

export function invoiceStatus(raw: string | null): InvoiceStatus {
  return (INVOICE_STATUSES as readonly string[]).includes(raw ?? '') ? (raw as InvoiceStatus) : 'unknown';
}

/** Lo que se muestra de una factura: lo pagado, o lo que se debe si no está pagada. */
export function invoiceShownAmount(inv: { status: string | null; amount: number; amountDue?: number }): number {
  return inv.status === 'paid' ? inv.amount : (inv.amountDue ?? inv.amount);
}

// ── Avisos de uso que se cierran hasta el día siguiente ──────────────────────

export type UsageNoticeId = 'usage80' | 'usage100';

export function noticeKey(orgId: string, id: UsageNoticeId): string {
  return `gensmart.notice.${orgId}.${id}`;
}

/** AAAA-MM-DD local (el día en que se cerró). */
export function localDay(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** Cerrado si se cerró hoy; al día siguiente vuelve a salir. */
export function isDismissedToday(stored: string | null, now: Date = new Date()): boolean {
  return stored === localDay(now);
}

/** Qué aviso de uso corresponde (null = ninguno, también sin límite). */
export function usageNotice(messages: { percent: number; limit: number | null } | null, warnAt: number): UsageNoticeId | null {
  if (!messages || messages.limit === null) return null;
  if (messages.percent >= 100) return 'usage100';
  if (messages.percent >= warnAt) return 'usage80';
  return null;
}

type T = (key: string, values?: Record<string, string | number>) => string;

/** Lo incluido en el plan, desde PLAN_LIMITS (todos los planes tienen los 6 canales). */
/** web-60: `subAccounts: false` en una subcuenta, que no puede crear subcuentas (SUB_ACCOUNT_NESTING). */
export function includesList(plan: PlanName, t: T, language: string, opts: { subAccounts?: boolean } = {}): string[] {
  const inc = planIncludes(plan);
  const n = (v: number) => formatCount(v, language);
  // `count` elige el plural; `n` es el número con separador de miles del idioma
  const counted = (key: string, v: number) => t(key, { count: v, n: n(v) });
  return [
    inc.agents === null ? t('billing.includes.agentsUnlimited') : counted('billing.includes.agents', inc.agents),
    t('billing.includes.messages', { n: n(inc.messages) }),
    inc.contacts === null ? t('billing.includes.contactsUnlimited') : counted('billing.includes.contacts', inc.contacts),
    // web-100: las dos funciones nuevas de Pro y Enterprise, antes de los topes menores
    ...(inc.coexistence ? [t('billing.includes.coexistence')] : []),
    ...(inc.proactive ? [t('billing.includes.proactive')] : []),
    inc.knowledgeFiles === null ? t('billing.includes.filesUnlimited') : counted('billing.includes.files', inc.knowledgeFiles),
    ...(opts.subAccounts === false
      ? []
      : [
          inc.subAccounts === null
            ? t('billing.includes.subAccountsUnlimited')
            : inc.subAccounts === 0
              ? t('billing.includes.subAccountsNone')
              : counted('billing.includes.subAccounts', inc.subAccounts),
        ]),
    t('billing.includes.channels', { n: inc.channels }),
  ];
}


export interface PlanStatusLine {
  key:
    | 'billing.currentPlan.canceledNoCharge'
    | 'billing.currentPlan.subscribedFirstCharge'
    | 'billing.currentPlan.cancels'
    | 'billing.currentPlan.renews';
  /** ISO de la fecha que se muestra. */
  date: string;
  tone: 'ok' | 'warn' | 'neutral';
}

/**
 * web-73: la línea de fecha de "Tu plan" con suscripción de Stripe.
 * - Pagó en la prueba y canceló: "Cancelada · termina el…, sin cobro" (advertencia). Antes ganaba siempre
 *   "primer cobro el…" aunque Stripe ya no fuera a cobrar.
 * - Pagó en la prueba: "Suscrito · primer cobro el…". Si reactiva en Stripe, vuelve este.
 * - Ya pagando: "Se cancela el…" (advertencia) o "Se renueva el…".
 * Null en la prueba de GenSmart sin suscripción (esa línea la pinta PlanCard aparte) o sin fechas.
 */
export function planStatusLine(
  sub: Pick<SubscriptionData, 'subscriptionId' | 'firstChargeAt' | 'cancelAtPeriodEnd' | 'cancelAt' | 'currentPeriodEnd'> | null
): PlanStatusLine | null {
  if (!sub?.subscriptionId) return null;
  if (sub.firstChargeAt) {
    return sub.cancelAtPeriodEnd
      ? { key: 'billing.currentPlan.canceledNoCharge', date: sub.cancelAt ?? sub.firstChargeAt, tone: 'warn' }
      : { key: 'billing.currentPlan.subscribedFirstCharge', date: sub.firstChargeAt, tone: 'ok' };
  }
  if (sub.cancelAtPeriodEnd) {
    const date = sub.cancelAt ?? sub.currentPeriodEnd;
    return date ? { key: 'billing.currentPlan.cancels', date, tone: 'warn' } : null;
  }
  return sub.currentPeriodEnd ? { key: 'billing.currentPlan.renews', date: sub.currentPeriodEnd, tone: 'neutral' } : null;
}

// ── web-87: subir cobra ya, bajar se aplica en la fecha de corte ───────────

/**
 * Qué pasa al confirmar el cambio:
 * - `upgrade`: suscripción pagando (no `trialing`) y plan superior o ciclo más largo: se cobra hoy el prorrateo;
 * - `downgrade`: plan inferior o ciclo más corto: cambia en la fecha de corte;
 * - `unchanged`: mismo plan y ciclo (con suscripción no se puede elegir);
 * - `no_charge`: sin suscripción (Checkout) o en la prueba de Stripe (cambio inmediato sin cobro), como antes.
 * Misma regla que la API (`planChangeDirection` de @gensmart/shared).
 */
export type ChangeKind = 'upgrade' | 'downgrade' | 'unchanged' | 'no_charge';

export function changeKind(
  chargesNow: boolean,
  current: { plan: PlanName; interval: Interval | null },
  target: { plan: PlanName; interval: Interval }
): ChangeKind {
  if (!chargesNow) return 'no_charge';
  return planChangeDirection({ plan: current.plan, interval: current.interval ?? 'monthly' }, target);
}

/** Con suscripción, solo el plan y ciclo actuales quedan bloqueados (cambiar de ciclo sí se puede). */
export function isLockedOption(hasSubscription: boolean, current: { plan: PlanName; interval: Interval | null }, plan: PlanName, interval: Interval): boolean {
  return hasSubscription && plan === current.plan && interval === (current.interval ?? 'monthly');
}

/** Respuesta de POST /api/billing/preview-change. */
export type ChangePreview =
  | { direction: 'unchanged' }
  | { direction: 'no_charge' }
  | { direction: 'upgrade'; amountDue: number; currency: string; prorationDate: number }
  | { direction: 'downgrade'; effectiveAt: string };

/** Respuesta de POST /api/billing/create-checkout. */
export type CheckoutResponse =
  | { url: string | null }
  | { success: true; result: 'updated' | 'unchanged' }
  | { success: true; result: 'upgraded'; plan: PlanName; interval: Interval; amountPaid: number; currency: string }
  | { success: false; result: 'requires_action' | 'payment_failed'; plan: PlanName; interval: Interval; hostedInvoiceUrl: string | null; amountDue: number; currency: string }
  | { success: true; result: 'scheduled'; plan: PlanName; interval: Interval; effectiveAt: string };
