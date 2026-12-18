/**
 * web-83: Admin › Finanzas (solo superadmin, solo lectura). De dónde sale cada número:
 *
 * - **MRR de hoy**: `organizations` con suscripción de Stripe `active` (sin suspender, sin ser subcuenta,
 *   `billing_source = 'stripe'`), al precio de LISTA de `PRICING` normalizado a mes (`mrrPriceTable`).
 *   El intervalo no está en `organizations`: sale del último `checkout.session.completed` con `interval`
 *   en `billing_events` o de `partner_commissions.billing_interval` (el más reciente); sin ninguno, mensual.
 *   Los cupones de Stripe no se descuentan (no se guardan): el MRR es de lista.
 * - **MRR en el tiempo** (movimientos, serie de 12 meses, cohortes): se reconstruye de `billing_events`.
 *   Una organización paga en el instante T si su último evento de suscripción hasta T es un checkout de
 *   plan o un `customer.subscription.updated` con estado `active`, y ya tiene una factura pagada (> 0) hasta T.
 * - **Ingresos (base)**: `invoice.payment_succeeded` (amount_paid) + checkouts de paquetes; reembolsos de
 *   `charge.refunded` (amount_refunded es acumulado por cobro: se toma el aumento dentro del periodo).
 * - **Ingresos (Stripe)**: `balance_transactions` del periodo (bruto, comisión, reembolsos, neto), solo
 *   lectura y en caché. Es toda la cuenta de Stripe: con filtro de plan o socio no aplica.
 * - **Costo de IA**: `messages.metadata.costUsd` de las respuestas del agente (estimado con `llm-pricing.ts`).
 *   Las organizaciones con clave propia (BYO) van aparte: ese costo lo paga el cliente.
 * - **Comisiones**: `partner_commissions` creadas en el periodo (las anuladas no restan margen).
 * - **Cuentas internas** (web-88, `billing_source = 'internal'`): fuera del MRR (ya exige `'stripe'`), de
 *   clientes que pagan, pruebas, churn, cohortes y "Salud y riesgo". Su costo de IA no entra en el total ni en
 *   el margen: va aparte como "Costo de cuentas internas" (`aiCost.internalUsd` + `aiCost.internalOrgs`).
 *
 * Todas las consultas agregan en SQL; los resultados se guardan 5 minutos en Redis por filtros.
 */
import { createHash } from 'crypto';
import { z } from 'zod';
import { planLimitsOf } from '@gensmart/shared';
import { query } from '../config/database';
import { redis } from '../config/redis';
import { stripe } from '../config/stripe';
import { env } from '../config/env';
import { SQL_ORG_STATUS, ORG_STATUSES, monthSuffix } from './admin-orgs.service';
import {
  BUSINESS_TZ,
  GROSS_MARGIN_TARGET_PERCENT,
  addMonths,
  arpaUsd,
  buildCohorts,
  customerChurnPercent,
  grossMargin,
  monthCuts,
  monthsBetween,
  mrrChurnPercent,
  mrrPriceTable,
  percentOf,
  periodRange,
  trialConversionPercent,
  sumBalanceTransactions,
  zonedYmd,
  type PeriodRange,
} from './admin-finance-calc';

export const FINANCE_CACHE_SECONDS = 300;
const CACHE_PREFIX = 'admin-finance:v1';

// ── Filtros ─────────────────────────────────────────────────────────────────

const ymd = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'Invalid date');
const FINANCE_PLANS = ['solo', 'starter', 'pro', 'enterprise', 'partner'] as const;

export const financeFiltersSchema = z
  .object({
    from: ymd.optional(),
    to: ymd.optional(),
    plan: z.enum(FINANCE_PLANS).optional(),
    partnerId: z.string().uuid().optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { message: 'from must be before to', path: ['from'] })
  .refine(
    (v) => {
      if (!v.from || !v.to) return true;
      return (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 <= 366 * 3;
    },
    { message: 'The range can be at most 3 years', path: ['to'] }
  );
export type FinanceFilters = z.infer<typeof financeFiltersSchema>;

export const ORG_SORTS = ['aiCost', 'mrr', 'netRevenue', 'margin', 'marginPercent', 'conversations', 'lastUse', 'name'] as const;

export const orgListSchema = z
  .object({
    from: ymd.optional(),
    to: ymd.optional(),
    plan: z.enum(FINANCE_PLANS).optional(),
    partnerId: z.string().uuid().optional(),
    status: z.enum(ORG_STATUSES).optional(),
    lowMargin: z.enum(['1', 'true']).optional(),
    sort: z.enum(ORG_SORTS).optional().default('aiCost'),
    dir: z.enum(['asc', 'desc']).optional().default('desc'),
    page: z.coerce.number().int().min(1).max(100000).optional().default(1),
    limit: z.coerce.number().int().min(1).max(100).optional().default(25),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { message: 'from must be before to', path: ['from'] });
export type OrgListQuery = z.infer<typeof orgListSchema>;

// ── Utilidades ──────────────────────────────────────────────────────────────

/** Arma los parámetros posicionales sin contar a mano. */
class Params {
  readonly values: unknown[] = [];
  add(v: unknown): string {
    this.values.push(v);
    return `$${this.values.length}`;
  }
}

const num = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
const usd = (v: unknown): number => Math.round(num(v) * 100) / 100;
const usd4 = (v: unknown): number => Math.round(num(v) * 1e4) / 1e4;
const cents = (v: unknown): number => Math.round(num(v)) / 100;

export function cacheKey(endpoint: string, params: Record<string, unknown>): string {
  const norm = JSON.stringify(Object.keys(params).sort().map((k) => [k, params[k] ?? null]));
  return `${CACHE_PREFIX}:${endpoint}:${createHash('sha1').update(norm).digest('hex').slice(0, 20)}`;
}

async function cached<T>(key: string, fn: () => Promise<T>, ttl = FINANCE_CACHE_SECONDS): Promise<T> {
  try {
    const hit = await redis.get(key);
    if (hit) return JSON.parse(hit) as T;
  } catch {
    /* sin Redis se calcula igual */
  }
  const value = await fn();
  try {
    await redis.set(key, JSON.stringify(value), 'EX', ttl);
  } catch {
    /* ignore */
  }
  return value;
}

/** CTE `price(plan, interval, monthly)` con la tabla normalizada de `PRICING`. */
function priceCte(p: Params): string {
  const t = mrrPriceTable();
  return `price AS (
    SELECT * FROM unnest(${p.add(t.map((r) => r.plan))}::text[], ${p.add(t.map((r) => r.interval))}::text[],
                         ${p.add(t.map((r) => r.monthlyUsd))}::numeric[]) AS pr(plan, interval, monthly)
  )`;
}

/** Intervalo vigente de la organización `orgCol` hasta el instante `tExpr` (NULL si no hay dato). */
function intervalLateral(orgCol: string, tExpr: string): string {
  return `LEFT JOIN LATERAL (
      SELECT x.iv AS interval FROM (
        SELECT be_i.metadata->>'interval' AS iv, be_i.created_at AS at FROM billing_events be_i
         WHERE be_i.organization_id = ${orgCol}
           -- web-87: el ciclo también cambia al subir de plan (customer.subscription.updated lo guarda desde web-87)
           AND be_i.event_type IN ('checkout.session.completed', 'customer.subscription.updated')
           AND be_i.metadata ? 'interval' AND be_i.created_at <= ${tExpr}
        UNION ALL
        SELECT pc_i.billing_interval, pc_i.created_at FROM partner_commissions pc_i
         WHERE pc_i.organization_id = ${orgCol} AND pc_i.billing_interval IS NOT NULL AND pc_i.created_at <= ${tExpr}
      ) x ORDER BY x.at DESC LIMIT 1
    ) iv ON true`;
}

const NOT_SUB_ACCOUNT = (o: string): string =>
  `NOT EXISTS (SELECT 1 FROM sub_accounts sa_x WHERE sa_x.child_organization_id = ${o}.id)`;

/** web-88: fuera las cuentas internas de GenSmart (sin cobro). */
const NOT_INTERNAL = (o: string): string => `${o}.billing_source <> 'internal'`;

/** Filtros de plan y socio sobre `organizations o`. */
function scopeWhere(p: Params, f: Pick<FinanceFilters, 'plan' | 'partnerId'>, o = 'o'): string {
  const w: string[] = [];
  if (f.plan) w.push(`${o}.plan = ${p.add(f.plan)}`);
  if (f.partnerId) w.push(`${o}.referred_by_partner_id = ${p.add(f.partnerId)}::uuid`);
  return w.length ? w.join(' AND ') : 'TRUE';
}

/**
 * Organizaciones que pagan HOY (ver encabezado). web-92: una suspendida a mano desde Admin que sigue con
 * su suscripción activa en Stripe cuenta (Admin no toca Stripe: el cobro y el MRR son reales).
 */
const SQL_PAYING_NOW = (o = 'o'): string =>
  `${o}.stripe_subscription_id IS NOT NULL AND ${o}.subscription_status = 'active'
   AND (NOT ${o}.is_suspended OR ${o}.suspended_by_admin_at IS NOT NULL)
   AND ${o}.billing_source = 'stripe' AND ${NOT_SUB_ACCOUNT(o)}`;

/** CTE `cur(org_id, plan, interval, interval_known, mrr)`: el MRR de hoy por organización. Requiere `price`. */
function currentMrrCte(p: Params, f: FinanceFilters): string {
  return `cur AS (
    SELECT o.id AS org_id, o.plan, COALESCE(iv.interval, 'monthly') AS interval,
           (iv.interval IS NOT NULL) AS interval_known, pr.monthly AS mrr
      FROM organizations o
      ${intervalLateral('o.id', 'NOW()')}
      JOIN price pr ON pr.plan = o.plan AND pr.interval = COALESCE(iv.interval, 'monthly')
     WHERE ${SQL_PAYING_NOW('o')} AND ${scopeWhere(p, f)}
  )`;
}

/**
 * CTE `tl(idx, org_id, mrr)`: MRR por organización en cada instante de `points` (idx desde 1),
 * reconstruido de `billing_events`. Requiere `price`.
 */
function timelineCte(p: Params, f: FinanceFilters, points: Date[]): string {
  return `pts AS (
      SELECT t, idx FROM unnest(${p.add(points.map((d) => d.toISOString()))}::timestamptz[]) WITH ORDINALITY AS u(t, idx)
    ),
    scoped AS (
      SELECT o.id, o.created_at FROM organizations o
       WHERE o.billing_source = 'stripe' AND ${NOT_SUB_ACCOUNT('o')} AND ${scopeWhere(p, f)}
    ),
    tl AS (
      SELECT pts.idx, s.id AS org_id, pr.monthly AS mrr
        FROM pts CROSS JOIN scoped s
        JOIN LATERAL (
          SELECT be.event_type, COALESCE(be.metadata->>'plan', '') AS plan, be.metadata->>'status' AS status
            FROM billing_events be
           WHERE be.organization_id = s.id AND be.created_at <= pts.t
             AND (be.event_type IN ('customer.subscription.updated', 'customer.subscription.deleted')
                  OR (be.event_type = 'checkout.session.completed' AND be.metadata ? 'plan'))
           ORDER BY be.created_at DESC LIMIT 1
        ) st ON true
        ${intervalLateral('s.id', 'pts.t')}
        JOIN price pr ON pr.plan = st.plan AND pr.interval = COALESCE(iv.interval, 'monthly')
       WHERE (st.event_type = 'checkout.session.completed'
              OR (st.event_type = 'customer.subscription.updated' AND st.status = 'active'))
         AND EXISTS (SELECT 1 FROM billing_events bp WHERE bp.organization_id = s.id
                      AND bp.event_type = 'invoice.payment_succeeded' AND bp.amount > 0 AND bp.created_at <= pts.t)
    )`;
}

export interface MrrPoint {
  idx: number;
  mrr: number;
  customers: number;
  newMrr: number;
  churnedMrr: number;
  expansionMrr: number;
  contractionMrr: number;
  newCustomers: number;
  churnedCustomers: number;
  startMrr: number;
  startCustomers: number;
}

/**
 * MRR en cada instante y el movimiento desde el instante anterior (las mismas reglas que
 * `classifyMovement` / `sumMovements`).
 */
async function mrrAtPoints(f: FinanceFilters, points: Date[]): Promise<MrrPoint[]> {
  const p = new Params();
  const sql = `WITH ${priceCte(p)}, ${timelineCte(p, f, points)},
    grid AS (
      SELECT o.org_id, i.idx, COALESCE(tl.mrr, 0) AS mrr
        FROM (SELECT DISTINCT org_id FROM tl) o
        CROSS JOIN (SELECT idx FROM pts) i
        LEFT JOIN tl ON tl.org_id = o.org_id AND tl.idx = i.idx
    ),
    mv AS (
      SELECT idx, org_id, mrr AS e, COALESCE(LAG(mrr) OVER (PARTITION BY org_id ORDER BY idx), 0) AS s FROM grid
    )
    SELECT pts.idx::int AS idx,
           COALESCE(SUM(mv.e), 0) AS mrr,
           COUNT(*) FILTER (WHERE mv.e > 0)::int AS customers,
           COALESCE(SUM(mv.s), 0) AS start_mrr,
           COUNT(*) FILTER (WHERE mv.s > 0)::int AS start_customers,
           COALESCE(SUM(mv.e) FILTER (WHERE mv.s <= 0 AND mv.e > 0), 0) AS new_mrr,
           COUNT(*) FILTER (WHERE mv.s <= 0 AND mv.e > 0)::int AS new_customers,
           COALESCE(SUM(mv.s) FILTER (WHERE mv.s > 0 AND mv.e <= 0), 0) AS churned_mrr,
           COUNT(*) FILTER (WHERE mv.s > 0 AND mv.e <= 0)::int AS churned_customers,
           COALESCE(SUM(mv.e - mv.s) FILTER (WHERE mv.s > 0 AND mv.e > mv.s), 0) AS expansion_mrr,
           COALESCE(SUM(mv.s - mv.e) FILTER (WHERE mv.e > 0 AND mv.e < mv.s), 0) AS contraction_mrr
      FROM pts LEFT JOIN mv ON mv.idx = pts.idx
     GROUP BY pts.idx ORDER BY pts.idx`;
  const res = await query<Record<string, string | number>>(sql, p.values);
  return res.rows.map((r) => ({
    idx: num(r['idx']),
    mrr: usd(r['mrr']),
    customers: num(r['customers']),
    startMrr: usd(r['start_mrr']),
    startCustomers: num(r['start_customers']),
    newMrr: usd(r['new_mrr']),
    newCustomers: num(r['new_customers']),
    churnedMrr: usd(r['churned_mrr']),
    churnedCustomers: num(r['churned_customers']),
    expansionMrr: usd(r['expansion_mrr']),
    contractionMrr: usd(r['contraction_mrr']),
  }));
}

// ── Stripe (solo lectura) ───────────────────────────────────────────────────

export interface StripeRevenue {
  measured: boolean;
  reason?: string;
  grossUsd?: number;
  feeUsd?: number;
  refundsUsd?: number;
  netUsd?: number;
  transactions?: number;
}

export type BalanceLister = (range: { gte: number; lt: number }) => AsyncIterable<{
  type: string; amount: number; fee: number; net: number; currency: string;
}>;

const defaultLister: BalanceLister = (range) =>
  stripe.balanceTransactions.list({ created: { gte: range.gte, lt: range.lt }, limit: 100 });

export async function stripeRevenue(range: PeriodRange, filtered: boolean, lister: BalanceLister = defaultLister): Promise<StripeRevenue> {
  if (filtered) return { measured: false, reason: 'filtered' };
  if (!env.STRIPE_SECRET_KEY) return { measured: false, reason: 'no_key' };
  const key = cacheKey('stripe-balance', { s: range.start.toISOString(), e: range.effectiveEnd.toISOString() });
  try {
    return await cached(key, async () => {
      const txs: Array<{ type: string; amount: number; fee: number; net: number; currency: string }> = [];
      for await (const t of lister({
        gte: Math.floor(range.start.getTime() / 1000),
        lt: Math.floor(range.effectiveEnd.getTime() / 1000),
      })) {
        txs.push({ type: t.type, amount: t.amount, fee: t.fee, net: t.net, currency: t.currency });
        if (txs.length > 20000) break;
      }
      return { measured: true, ...sumBalanceTransactions(txs) };
    }, 600);
  } catch (err) {
    console.warn('[admin-finance] Stripe balance transactions failed:', (err as Error).message);
    return { measured: false, reason: 'stripe_error' };
  }
}

// ── Resumen ─────────────────────────────────────────────────────────────────

export interface NotMeasured {
  key: string;
  reason: string;
}

/** Lo que hoy no se puede medir (el panel lo muestra como "No medido", nunca como 0). */
export const NOT_MEASURED: NotMeasured[] = [
  { key: 'internalAiCost', reason: 'internal_tasks_not_logged' },
  { key: 'churnReason', reason: 'stripe_cancellation_reason_not_stored' },
  { key: 'discounts', reason: 'coupons_not_stored' },
];

async function revenueFromDb(p: Params, f: FinanceFilters, range: PeriodRange): Promise<{
  invoicesUsd: number; addonsUsd: number; refundsUsd: number; grossUsd: number; netUsd: number;
}> {
  const s = p.add(range.start.toISOString());
  const e = p.add(range.end.toISOString());
  const scope = scopeWhere(p, f);
  const res = await query<Record<string, string>>(
    `WITH ev AS (
       SELECT be.* FROM billing_events be JOIN organizations o ON o.id = be.organization_id WHERE ${scope}
     ),
     refunds AS (
       SELECT metadata->>'chargeId' AS ch,
              MAX(amount) FILTER (WHERE created_at >= ${s} AND created_at < ${e}) AS in_period,
              MAX(amount) FILTER (WHERE created_at < ${s}) AS before
         FROM ev WHERE event_type = 'charge.refunded' GROUP BY 1
     )
     SELECT
       (SELECT COALESCE(SUM(amount), 0) FROM ev WHERE event_type = 'invoice.payment_succeeded'
          AND created_at >= ${s} AND created_at < ${e}) AS invoices,
       (SELECT COALESCE(SUM(amount), 0) FROM ev WHERE event_type = 'checkout.session.completed' AND metadata ? 'addon'
          AND created_at >= ${s} AND created_at < ${e}) AS addons,
       (SELECT COALESCE(SUM(GREATEST(in_period - COALESCE(before, 0), 0)), 0) FROM refunds WHERE in_period IS NOT NULL) AS refunds`,
    p.values
  );
  const r = res.rows[0] ?? {};
  const invoicesUsd = cents(r['invoices']);
  const addonsUsd = cents(r['addons']);
  const refundsUsd = cents(r['refunds']);
  const grossUsd = Math.round((invoicesUsd + addonsUsd) * 100) / 100;
  return { invoicesUsd, addonsUsd, refundsUsd, grossUsd, netUsd: Math.round((grossUsd - refundsUsd) * 100) / 100 };
}

/** Costo de IA del periodo: total (sin BYO), BYO aparte, por modelo y respuestas sin costo registrado. */
async function aiCostTotals(f: FinanceFilters, range: PeriodRange): Promise<{
  totalUsd: number; byoUsd: number; internalUsd: number; responses: number; responsesWithoutCost: number;
  byModel: Array<{ model: string; costUsd: number; responses: number }>;
  internalOrgs: Array<{ id: string; name: string; costUsd: number }>;
}> {
  const p = new Params();
  const s = p.add(range.start.toISOString());
  const e = p.add(range.end.toISOString());
  const scope = scopeWhere(p, f);
  const res = await query<Record<string, string>>(
    `SELECT COALESCE(m.metadata->>'model', 'unknown') AS model,
            (o.byo_openai_key_encrypted IS NOT NULL OR o.byo_anthropic_key_encrypted IS NOT NULL) AS byo,
            (o.billing_source = 'internal') AS internal,
            COUNT(*) FILTER (WHERE jsonb_typeof(m.metadata->'costUsd') = 'number') AS with_cost,
            COUNT(*) FILTER (WHERE jsonb_typeof(m.metadata->'costUsd') IS DISTINCT FROM 'number') AS without_cost,
            COALESCE(SUM((m.metadata->>'costUsd')::numeric) FILTER (WHERE jsonb_typeof(m.metadata->'costUsd') = 'number'), 0) AS cost
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       JOIN organizations o ON o.id = c.organization_id
      WHERE m.role = 'assistant' AND m.created_at >= ${s} AND m.created_at < ${e} AND ${scope}
      GROUP BY 1, 2, 3`,
    p.values
  );
  const byModel = new Map<string, { costUsd: number; responses: number }>();
  let totalUsd = 0;
  let byoUsd = 0;
  let internalUsd = 0;
  let responses = 0;
  let responsesWithoutCost = 0;
  for (const r of res.rows) {
    const cost = num(r['cost']);
    const withCost = num(r['with_cost']);
    responsesWithoutCost += num(r['without_cost']);
    responses += withCost + num(r['without_cost']);
    if (String(r['byo']) === 'true') {
      byoUsd += cost;
      continue;
    }
    // web-88: el costo de las cuentas internas va aparte (no es de un cliente)
    if (String(r['internal']) === 'true') {
      internalUsd += cost;
      continue;
    }
    totalUsd += cost;
    const m = byModel.get(r['model']!) ?? { costUsd: 0, responses: 0 };
    m.costUsd += cost;
    m.responses += withCost;
    byModel.set(r['model']!, m);
  }
  const p2 = new Params();
  const s2 = p2.add(range.start.toISOString());
  const e2 = p2.add(range.end.toISOString());
  const internalOrgs = await query<{ id: string; name: string; cost: string }>(
    `SELECT o.id, o.name, COALESCE(SUM((m.metadata->>'costUsd')::numeric), 0) AS cost
       FROM organizations o
       LEFT JOIN conversations c ON c.organization_id = o.id
       LEFT JOIN messages m ON m.conversation_id = c.id AND m.role = 'assistant'
            AND m.created_at >= ${s2} AND m.created_at < ${e2} AND jsonb_typeof(m.metadata->'costUsd') = 'number'
      WHERE o.billing_source = 'internal' AND ${scopeWhere(p2, f)}
      GROUP BY o.id, o.name ORDER BY cost DESC, o.name`,
    p2.values
  );
  return {
    totalUsd: usd4(totalUsd),
    byoUsd: usd4(byoUsd),
    internalUsd: usd4(internalUsd),
    internalOrgs: internalOrgs.rows.map((r) => ({ id: r.id, name: r.name, costUsd: usd4(r.cost) })),
    responses,
    responsesWithoutCost,
    byModel: [...byModel.entries()]
      .filter(([, v]) => v.responses > 0)
      .map(([model, v]) => ({ model, costUsd: usd4(v.costUsd), responses: v.responses }))
      .sort((a, b) => b.costUsd - a.costUsd),
  };
}

async function commissionTotals(f: FinanceFilters, range: PeriodRange): Promise<{
  byStatus: Record<'pending' | 'approved' | 'paid' | 'voided', number>; countedUsd: number;
}> {
  const p = new Params();
  const s = p.add(range.start.toISOString());
  const e = p.add(range.end.toISOString());
  const w: string[] = [];
  if (f.partnerId) w.push(`pc.partner_id = ${p.add(f.partnerId)}::uuid`);
  if (f.plan) w.push(`o.plan = ${p.add(f.plan)}`);
  const res = await query<{ status: string; total: string }>(
    `SELECT pc.status, COALESCE(SUM(pc.amount_usd), 0) AS total
       FROM partner_commissions pc LEFT JOIN organizations o ON o.id = pc.organization_id
      WHERE pc.created_at >= ${s} AND pc.created_at < ${e} ${w.length ? `AND ${w.join(' AND ')}` : ''}
      GROUP BY pc.status`,
    p.values
  );
  const byStatus = { pending: 0, approved: 0, paid: 0, voided: 0 };
  for (const r of res.rows) {
    if (r.status in byStatus) byStatus[r.status as keyof typeof byStatus] = usd(r.total);
  }
  return { byStatus, countedUsd: usd(byStatus.pending + byStatus.approved + byStatus.paid) };
}

async function customerCounts(f: FinanceFilters, range: PeriodRange): Promise<{
  payingByPlan: Array<{ plan: string; count: number }>;
  payingTotal: number;
  trial: number;
  trialWithCard: number;
  trialConverted: number;
  trialExpired: number;
  scheduledCancellations: Array<{ id: string; name: string; plan: string; cancelAt: string }>;
  churned: Array<{ id: string; name: string; plan: string; at: string; reason: string | null }>;
}> {
  const p = new Params();
  const scope = scopeWhere(p, f);
  const s = p.add(range.start.toISOString());
  const e = p.add(range.end.toISOString());
  const now = p.add(range.effectiveEnd.toISOString());
  const counts = await query<Record<string, string>>(
    `WITH o AS (SELECT o.*, ${SQL_ORG_STATUS} AS st FROM organizations o WHERE ${scope} AND ${NOT_INTERNAL('o')}),
     first_paid AS (
       SELECT be.organization_id, MIN(be.created_at) AS at FROM billing_events be
        WHERE be.event_type = 'invoice.payment_succeeded' AND be.amount > 0 GROUP BY 1
     )
     SELECT
       (SELECT COUNT(*) FROM o WHERE st = 'trial') AS trial,
       (SELECT COUNT(*) FROM o WHERE st = 'paying' AND subscription_status = 'trialing') AS trial_card,
       (SELECT COUNT(*) FROM o JOIN first_paid fp ON fp.organization_id = o.id
          WHERE fp.at >= ${s} AND fp.at < ${e} AND ${NOT_SUB_ACCOUNT('o')}) AS converted,
       (SELECT COUNT(*) FROM o WHERE o.trial_ends_at >= ${s} AND o.trial_ends_at < ${e} AND o.trial_ends_at <= ${now}
          AND NOT EXISTS (SELECT 1 FROM first_paid fp WHERE fp.organization_id = o.id) AND ${NOT_SUB_ACCOUNT('o')}) AS expired`,
    p.values
  );
  const c = counts.rows[0] ?? {};

  const p2 = new Params();
  const byPlan = await query<{ plan: string; count: number }>(
    `SELECT o.plan, COUNT(*)::int AS count FROM organizations o
      WHERE ${SQL_PAYING_NOW('o')} AND ${scopeWhere(p2, f)} GROUP BY o.plan ORDER BY o.plan`,
    p2.values
  );

  const p3 = new Params();
  const sched = await query<{ id: string; name: string; plan: string; cancel_at: Date }>(
    `SELECT o.id, o.name, o.plan, o.cancel_at FROM organizations o
      WHERE o.cancel_at IS NOT NULL AND o.cancel_at > NOW() AND o.stripe_subscription_id IS NOT NULL AND ${NOT_INTERNAL('o')} AND ${scopeWhere(p3, f)}
      ORDER BY o.cancel_at LIMIT 100`,
    p3.values
  );

  const p4 = new Params();
  const scope4 = scopeWhere(p4, f);
  const s4 = p4.add(range.start.toISOString());
  const e4 = p4.add(range.end.toISOString());
  const churned = await query<{ id: string; name: string; plan: string; at: Date; reason: string | null }>(
    `SELECT o.id, o.name, o.plan, MAX(be.created_at) AS at,
            (SELECT adr.reason FROM account_deletion_requests adr WHERE adr.organization_id = o.id
              ORDER BY adr.created_at DESC LIMIT 1) AS reason
       FROM billing_events be JOIN organizations o ON o.id = be.organization_id
      WHERE be.event_type = 'customer.subscription.deleted' AND be.created_at >= ${s4} AND be.created_at < ${e4}
        AND ${NOT_INTERNAL('o')} AND ${scope4}
      GROUP BY o.id ORDER BY at DESC LIMIT 100`,
    p4.values
  );

  return {
    payingByPlan: byPlan.rows,
    payingTotal: byPlan.rows.reduce((a, r) => a + r.count, 0),
    trial: num(c['trial']),
    trialWithCard: num(c['trial_card']),
    trialConverted: num(c['converted']),
    trialExpired: num(c['expired']),
    scheduledCancellations: sched.rows.map((r) => ({ id: r.id, name: r.name, plan: r.plan, cancelAt: new Date(r.cancel_at).toISOString() })),
    churned: churned.rows.map((r) => ({ id: r.id, name: r.name, plan: r.plan, at: new Date(r.at).toISOString(), reason: r.reason || null })),
  };
}

async function dailySeries(f: FinanceFilters, range: PeriodRange): Promise<Array<{ day: string; revenueUsd: number; aiCostUsd: number }>> {
  const p = new Params();
  const tz = p.add(BUSINESS_TZ);
  const s = p.add(range.start.toISOString());
  const e = p.add(range.end.toISOString());
  const scope = scopeWhere(p, f);
  const res = await query<{ day: string; revenue: string; cost: string }>(
    `WITH days AS (
       SELECT to_char(d, 'YYYY-MM-DD') AS day
         FROM generate_series((${s}::timestamptz AT TIME ZONE ${tz})::date, ((${e}::timestamptz AT TIME ZONE ${tz}) - interval '1 second')::date, interval '1 day') d
     ),
     rev AS (
       SELECT to_char(be.created_at AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS day, SUM(be.amount) AS cents
         FROM billing_events be JOIN organizations o ON o.id = be.organization_id
        WHERE be.created_at >= ${s} AND be.created_at < ${e} AND ${scope}
          AND (be.event_type = 'invoice.payment_succeeded' OR (be.event_type = 'checkout.session.completed' AND be.metadata ? 'addon'))
        GROUP BY 1
     ),
     cost AS (
       SELECT to_char(m.created_at AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS day, SUM((m.metadata->>'costUsd')::numeric) AS usd
         FROM messages m JOIN conversations c ON c.id = m.conversation_id JOIN organizations o ON o.id = c.organization_id
        WHERE m.role = 'assistant' AND m.created_at >= ${s} AND m.created_at < ${e} AND ${scope}
          AND jsonb_typeof(m.metadata->'costUsd') = 'number'
          AND o.byo_openai_key_encrypted IS NULL AND o.byo_anthropic_key_encrypted IS NULL AND ${NOT_INTERNAL('o')}
        GROUP BY 1
     )
     SELECT days.day, COALESCE(rev.cents, 0) AS revenue, COALESCE(cost.usd, 0) AS cost
       FROM days LEFT JOIN rev USING (day) LEFT JOIN cost USING (day) ORDER BY days.day`,
    p.values
  );
  return res.rows.map((r) => ({ day: r.day, revenueUsd: cents(r.revenue), aiCostUsd: usd4(r.cost) }));
}

export async function getSummary(f: FinanceFilters, now: Date = new Date()) {
  const range = periodRange(f.from, f.to, now);
  return cached(cacheKey('summary', { ...f, from: range.from, to: range.to }), async () => {
    const pCur = new Params();
    const curRes = await query<{ mrr: string; customers: string; unknown_interval: string }>(
      `WITH ${priceCte(pCur)}, ${currentMrrCte(pCur, f)}
       SELECT COALESCE(SUM(mrr), 0) AS mrr, COUNT(*) AS customers, COUNT(*) FILTER (WHERE NOT interval_known) AS unknown_interval FROM cur`,
      pCur.values
    );
    const cur = curRes.rows[0]!;
    const mrrNow = usd(cur.mrr);
    const payingNow = num(cur.customers);

    const [period] = (await mrrAtPoints(f, [range.start, range.effectiveEnd])).slice(1);
    const cuts = monthCuts(12, now);
    const series = await mrrAtPoints(f, cuts.points);
    const revenueDb = await revenueFromDb(new Params(), f, range);
    const filtered = !!(f.plan || f.partnerId);
    const stripeRev = await stripeRevenue(range, filtered);
    const ai = await aiCostTotals(f, range);
    const commissions = await commissionTotals(f, range);
    const customers = await customerCounts(f, range);
    const daily = await dailySeries(f, range);

    const netRevenueUsd = stripeRev.measured ? stripeRev.netUsd! : revenueDb.netUsd;
    const margin = grossMargin(netRevenueUsd, ai.totalUsd, commissions.countedUsd);
    const mv = period ?? null;

    return {
      period: { from: range.from, to: range.to, timezone: BUSINESS_TZ, currency: 'USD' },
      mrr: {
        mrrUsd: mrrNow,
        arrUsd: Math.round(mrrNow * 12 * 100) / 100,
        payingCustomers: payingNow,
        unknownIntervalCustomers: num(cur.unknown_interval),
        arpaUsd: arpaUsd(mrrNow, payingNow),
        movements: mv && {
          startMrrUsd: mv.startMrr,
          endMrrUsd: mv.mrr,
          newMrrUsd: mv.newMrr,
          churnedMrrUsd: mv.churnedMrr,
          expansionMrrUsd: mv.expansionMrr,
          contractionMrrUsd: mv.contractionMrr,
          newCustomers: mv.newCustomers,
          churnedCustomers: mv.churnedCustomers,
          startCustomers: mv.startCustomers,
          customerChurnPercent: customerChurnPercent(mv.churnedCustomers, mv.startCustomers),
          mrrChurnPercent: mrrChurnPercent(mv.churnedMrr, mv.startMrr),
        },
        series: cuts.months.map((month, i) => {
          const pt = series[i + 1]!;
          return {
            month,
            mrrUsd: pt.mrr,
            customers: pt.customers,
            newMrrUsd: pt.newMrr,
            churnedMrrUsd: pt.churnedMrr,
            expansionMrrUsd: pt.expansionMrr,
            contractionMrrUsd: pt.contractionMrr,
          };
        }),
      },
      revenue: {
        db: revenueDb,
        stripe: stripeRev,
        addonsUsd: revenueDb.addonsUsd,
        netRevenueUsd,
        netSource: stripeRev.measured ? 'stripe' : 'db',
      },
      customers: {
        payingByPlan: customers.payingByPlan,
        payingTotal: customers.payingTotal,
        trial: customers.trial,
        trialWithCard: customers.trialWithCard,
        trialConversion: {
          converted: customers.trialConverted,
          expiredUnpaid: customers.trialExpired,
          percent: trialConversionPercent(customers.trialConverted, customers.trialExpired),
        },
        churned: customers.churned,
        scheduledCancellations: customers.scheduledCancellations,
      },
      aiCost: { ...ai, internalTasks: { measured: false, reason: 'internal_tasks_not_logged' } },
      commissions,
      margin: { ...margin, targetPercent: GROSS_MARGIN_TARGET_PERCENT },
      daily,
      notMeasured: NOT_MEASURED,
      generatedAt: new Date().toISOString(),
    };
  });
}

// ── Clientes ────────────────────────────────────────────────────────────────

const SORT_SQL: Record<(typeof ORG_SORTS)[number], string> = {
  aiCost: 'ai_cost',
  mrr: 'mrr',
  netRevenue: 'net_revenue',
  margin: 'margin',
  marginPercent: 'margin_percent',
  conversations: 'conversations',
  lastUse: 'last_use',
  name: 'lower(name)',
};

export interface OrgFinanceRow {
  id: string;
  name: string;
  plan: string;
  interval: string | null;
  intervalKnown: boolean;
  status: string;
  partner: { id: string; name: string } | null;
  mrrUsd: number;
  netRevenueUsd: number;
  aiCostUsd: number;
  aiCostPercentOfPlan: number | null;
  commissionUsd: number;
  marginUsd: number;
  marginPercent: number | null;
  byo: boolean;
  messagesUsed: number;
  messagesLimit: number | null;
  messagesPercent: number | null;
  conversations: number;
  lastUseAt: string | null;
}

function orgRowsSql(p: Params, q: Omit<OrgListQuery, 'page' | 'limit' | 'sort' | 'dir'>, range: PeriodRange): string {
  const s = p.add(range.start.toISOString());
  const e = p.add(range.end.toISOString());
  const f: FinanceFilters = { plan: q.plan, partnerId: q.partnerId };
  const w: string[] = [];
  if (q.status) w.push(`status = ${p.add(q.status)}`);
  if (q.lowMargin) {
    w.push(`((net_revenue > 0 AND margin / net_revenue * 100 < ${GROSS_MARGIN_TARGET_PERCENT}) OR (net_revenue <= 0 AND ai_cost + commission > 0))`);
  }
  return `WITH ${priceCte(p)}, ${currentMrrCte(p, f)},
    base AS (
      SELECT o.id, o.name, o.plan, ${SQL_ORG_STATUS} AS status,
             o.referred_by_partner_id AS partner_id, COALESCE(pa.display_name, pa.code) AS partner_name,
             (o.byo_openai_key_encrypted IS NOT NULL OR o.byo_anthropic_key_encrypted IS NOT NULL) AS byo,
             par.plan AS parent_plan
        FROM organizations o
        LEFT JOIN partners pa ON pa.id = o.referred_by_partner_id
        LEFT JOIN sub_accounts sa ON sa.child_organization_id = o.id
        LEFT JOIN organizations par ON par.id = sa.parent_organization_id
       WHERE ${scopeWhere(p, f)}
    ),
    rev AS (
      SELECT be.organization_id,
             COALESCE(SUM(be.amount) FILTER (WHERE be.event_type = 'invoice.payment_succeeded'
               OR (be.event_type = 'checkout.session.completed' AND be.metadata ? 'addon')), 0) AS gross
        FROM billing_events be
       WHERE be.created_at >= ${s} AND be.created_at < ${e}
       GROUP BY 1
    ),
    refunds AS (
      SELECT organization_id, SUM(GREATEST(in_period - COALESCE(before, 0), 0)) AS cents FROM (
        SELECT organization_id, metadata->>'chargeId' AS ch,
               MAX(amount) FILTER (WHERE created_at >= ${s} AND created_at < ${e}) AS in_period,
               MAX(amount) FILTER (WHERE created_at < ${s}) AS before
          FROM billing_events WHERE event_type = 'charge.refunded' GROUP BY 1, 2
      ) x WHERE in_period IS NOT NULL GROUP BY 1
    ),
    cost AS (
      SELECT c.organization_id, SUM((m.metadata->>'costUsd')::numeric) AS usd
        FROM messages m JOIN conversations c ON c.id = m.conversation_id
       WHERE m.role = 'assistant' AND m.created_at >= ${s} AND m.created_at < ${e}
         AND jsonb_typeof(m.metadata->'costUsd') = 'number'
       GROUP BY 1
    ),
    comm AS (
      SELECT organization_id, SUM(amount_usd) AS usd FROM partner_commissions
       WHERE created_at >= ${s} AND created_at < ${e} AND status <> 'voided' GROUP BY 1
    ),
    conv AS (
      SELECT organization_id,
             COUNT(*) FILTER (WHERE created_at >= ${s} AND created_at < ${e}) AS n,
             MAX(last_message_at) AS last_use
        FROM conversations GROUP BY 1
    ),
    rows AS (
      SELECT b.id, b.name, b.plan, b.status, b.partner_id, b.partner_name, b.byo, b.parent_plan,
             cur.interval, COALESCE(cur.interval_known, false) AS interval_known,
             COALESCE(cur.mrr, 0) AS mrr,
             (COALESCE(rev.gross, 0) - COALESCE(refunds.cents, 0)) / 100.0 AS net_revenue,
             CASE WHEN b.byo THEN 0 ELSE COALESCE(cost.usd, 0) END AS ai_cost,
             COALESCE(cost.usd, 0) AS ai_cost_raw,
             COALESCE(comm.usd, 0) AS commission,
             COALESCE(conv.n, 0) AS conversations,
             conv.last_use
        FROM base b
        LEFT JOIN cur ON cur.org_id = b.id
        LEFT JOIN rev ON rev.organization_id = b.id
        LEFT JOIN refunds ON refunds.organization_id = b.id
        LEFT JOIN cost ON cost.organization_id = b.id
        LEFT JOIN comm ON comm.organization_id = b.id
        LEFT JOIN conv ON conv.organization_id = b.id
    ),
    calc AS (
      SELECT r.*, net_revenue - ai_cost - commission AS margin,
             CASE WHEN net_revenue > 0 THEN (net_revenue - ai_cost - commission) / net_revenue * 100 END AS margin_percent
        FROM rows r
    )
    SELECT * FROM calc ${w.length ? `WHERE ${w.join(' AND ')}` : ''}`;
}

type OrgSqlRow = Record<string, unknown> & { id: string; name: string; plan: string; parent_plan: string | null };

async function attachUsage(rows: OrgSqlRow[]): Promise<OrgFinanceRow[]> {
  const ym = monthSuffix();
  const keys = rows.flatMap((r) => [`usage:${r.id}:${ym}:messages`, `usage:${r.id}:${ym}:addon_messages`]);
  let values: Array<string | null> = [];
  try {
    values = keys.length ? await redis.mget(...keys) : [];
  } catch {
    values = [];
  }
  return rows.map((r, i) => {
    const used = parseInt(values[i * 2] ?? '0', 10) || 0;
    const addon = parseInt(values[i * 2 + 1] ?? '0', 10) || 0;
    // Una subcuenta gasta del cupo de la familia: su % no se calcula aquí
    const isSub = !!r.parent_plan;
    const planLimit = isSub ? null : planLimitsOf(r.plan).messagesPerMonth;
    const limit = planLimit && planLimit > 0 ? planLimit + addon : null;
    const net = usd(r['net_revenue']);
    const cost = usd4(r['ai_cost']);
    const marginPct = r['margin_percent'] === null || r['margin_percent'] === undefined ? null : Math.round(num(r['margin_percent']) * 10) / 10;
    return {
      id: r.id,
      name: r.name,
      plan: r.plan,
      interval: (r['interval'] as string | null) ?? null,
      intervalKnown: r['interval_known'] === true,
      status: String(r['status']),
      partner: r['partner_id'] ? { id: String(r['partner_id']), name: String(r['partner_name'] ?? '') } : null,
      mrrUsd: usd(r['mrr']),
      netRevenueUsd: net,
      aiCostUsd: r['byo'] === true ? usd4(r['ai_cost_raw']) : cost,
      aiCostPercentOfPlan: planPricePercent(r['byo'] === true ? 0 : cost, isSub ? r.parent_plan : r.plan),
      commissionUsd: usd(r['commission']),
      marginUsd: usd(r['margin']),
      marginPercent: marginPct,
      byo: r['byo'] === true,
      messagesUsed: used,
      messagesLimit: limit,
      messagesPercent: limit ? percentOf(used, limit) : null,
      conversations: num(r['conversations']),
      lastUseAt: r['last_use'] ? new Date(r['last_use'] as string).toISOString() : null,
    };
  });
}

/** Costo como % del precio mensual de lista del plan (null si el plan no tiene precio). */
export function planPricePercent(costUsd: number, plan: string | null | undefined): number | null {
  const row = mrrPriceTable().find((r) => r.plan === plan && r.interval === 'monthly');
  return row ? percentOf(costUsd, row.listUsd) : null;
}

export async function listOrgFinance(q: OrgListQuery, now: Date = new Date()) {
  const range = periodRange(q.from, q.to, now);
  return cached(cacheKey('organizations', { ...q, from: range.from, to: range.to }), async () => {
    const p = new Params();
    const inner = orgRowsSql(p, q, range);
    const order = `${SORT_SQL[q.sort]} ${q.dir === 'asc' ? 'ASC' : 'DESC'} NULLS LAST, id`;
    const lim = p.add(q.limit);
    const off = p.add((q.page - 1) * q.limit);
    const res = await query<OrgSqlRow>(`SELECT *, COUNT(*) OVER() AS total FROM (${inner}) t ORDER BY ${order} LIMIT ${lim} OFFSET ${off}`, p.values);
    const total = num(res.rows[0]?.['total']);

    const pTop = new Params();
    const top = await query<OrgSqlRow>(
      `SELECT * FROM (${orgRowsSql(pTop, { plan: q.plan, partnerId: q.partnerId }, range)}) t
        WHERE ai_cost_raw > 0 ORDER BY ai_cost_raw DESC LIMIT 10`,
      pTop.values
    );
    return {
      period: { from: range.from, to: range.to, timezone: BUSINESS_TZ },
      items: await attachUsage(res.rows),
      total,
      page: q.page,
      limit: q.limit,
      topCost: await attachUsage(top.rows),
      messagesMonth: monthSuffix(),
    };
  });
}

/** Todas las filas (CSV), con un tope de seguridad. */
export async function allOrgFinance(q: OrgListQuery, now: Date = new Date()): Promise<OrgFinanceRow[]> {
  const range = periodRange(q.from, q.to, now);
  const p = new Params();
  const inner = orgRowsSql(p, q, range);
  const order = `${SORT_SQL[q.sort]} ${q.dir === 'asc' ? 'ASC' : 'DESC'} NULLS LAST, id`;
  const res = await query<OrgSqlRow>(`SELECT * FROM (${inner}) t ORDER BY ${order} LIMIT 20000`, p.values);
  return attachUsage(res.rows);
}

// ── Costos de IA ────────────────────────────────────────────────────────────

export interface AiCostRow {
  organizationId: string;
  organizationName: string;
  agentId: string | null;
  agentName: string | null;
  model: string;
  byo: boolean;
  responses: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  costUsd: number;
  costPerResponseUsd: number | null;
}

export async function aiCostRows(f: FinanceFilters, now: Date = new Date(), limit = 1000): Promise<AiCostRow[]> {
  const range = periodRange(f.from, f.to, now);
  const p = new Params();
  const s = p.add(range.start.toISOString());
  const e = p.add(range.end.toISOString());
  const scope = scopeWhere(p, f);
  const lim = p.add(limit);
  const tok = (k: string): string => `COALESCE(SUM(CASE WHEN jsonb_typeof(m.metadata->'${k}') = 'number' THEN (m.metadata->>'${k}')::numeric END), 0)`;
  const res = await query<Record<string, string | null>>(
    `SELECT o.id AS org_id, o.name AS org_name, c.agent_id, a.name AS agent_name,
            COALESCE(m.metadata->>'model', 'unknown') AS model,
            (o.byo_openai_key_encrypted IS NOT NULL OR o.byo_anthropic_key_encrypted IS NOT NULL) AS byo,
            COUNT(*) AS responses,
            ${tok('inputTokens')} AS input, ${tok('cacheReadTokens')} AS cache_read,
            ${tok('cacheWriteTokens')} AS cache_write, ${tok('outputTokens')} AS output,
            ${tok('costUsd')} AS cost
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       JOIN organizations o ON o.id = c.organization_id
       LEFT JOIN agents a ON a.id = c.agent_id
      WHERE m.role = 'assistant' AND m.created_at >= ${s} AND m.created_at < ${e}
        AND jsonb_typeof(m.metadata->'costUsd') = 'number' AND ${scope}
      GROUP BY o.id, o.name, c.agent_id, a.name, 5, 6
      ORDER BY cost DESC LIMIT ${lim}`,
    p.values
  );
  return res.rows.map((r) => {
    const responses = num(r['responses']);
    const cost = usd4(r['cost']);
    return {
      organizationId: String(r['org_id']),
      organizationName: String(r['org_name']),
      agentId: r['agent_id'] ?? null,
      agentName: r['agent_name'] ?? null,
      model: String(r['model']),
      byo: String(r['byo']) === 'true',
      responses,
      inputTokens: num(r['input']),
      cacheReadTokens: num(r['cache_read']),
      cacheWriteTokens: num(r['cache_write']),
      outputTokens: num(r['output']),
      costUsd: cost,
      costPerResponseUsd: responses ? Math.round((cost / responses) * 1e6) / 1e6 : null,
    };
  });
}

export async function getAiCosts(f: FinanceFilters, now: Date = new Date()) {
  const range = periodRange(f.from, f.to, now);
  return cached(cacheKey('ai-costs', { ...f, from: range.from, to: range.to }), async () => {
    const rows = await aiCostRows(f, now);
    const daily = await dailySeries(f, range);
    return {
      period: { from: range.from, to: range.to, timezone: BUSINESS_TZ },
      rows,
      daily: daily.map((d) => ({ day: d.day, aiCostUsd: d.aiCostUsd })),
      internalTasks: { measured: false, reason: 'internal_tasks_not_logged' },
    };
  });
}

// ── Socios ──────────────────────────────────────────────────────────────────

export async function getPartners(f: FinanceFilters, now: Date = new Date()) {
  const range = periodRange(f.from, f.to, now);
  return cached(cacheKey('partners', { ...f, from: range.from, to: range.to }), async () => {
    const p = new Params();
    const s = p.add(range.start.toISOString());
    const e = p.add(range.end.toISOString());
    const w: string[] = [];
    if (f.partnerId) w.push(`pa.id = ${p.add(f.partnerId)}::uuid`);
    const planParam = f.plan ? p.add(f.plan) : null;
    const planFilter = planParam ? `AND o.plan = ${planParam}` : '';
    const res = await query<Record<string, string | null>>(
      `WITH ${priceCte(p)}, ${currentMrrCte(p, {})},
       refs AS (
         SELECT o.referred_by_partner_id AS partner_id, o.id, cur.mrr
           FROM organizations o LEFT JOIN cur ON cur.org_id = o.id
          WHERE o.referred_by_partner_id IS NOT NULL ${planFilter}
       ),
       rev AS (
         SELECT r.partner_id, SUM(be.amount) FILTER (WHERE be.event_type = 'invoice.payment_succeeded'
                  OR (be.event_type = 'checkout.session.completed' AND be.metadata ? 'addon')) AS gross
           FROM refs r JOIN billing_events be ON be.organization_id = r.id
          WHERE be.created_at >= ${s} AND be.created_at < ${e}
          GROUP BY 1
       ),
       comm AS (
         SELECT pc.partner_id,
                SUM(pc.amount_usd) FILTER (WHERE pc.status = 'pending') AS pending,
                SUM(pc.amount_usd) FILTER (WHERE pc.status = 'approved') AS approved,
                SUM(pc.amount_usd) FILTER (WHERE pc.status = 'paid') AS paid,
                SUM(pc.amount_usd) FILTER (WHERE pc.status = 'voided') AS voided
           FROM partner_commissions pc
           LEFT JOIN organizations o ON o.id = pc.organization_id
          WHERE pc.created_at >= ${s} AND pc.created_at < ${e} ${planParam ? `AND o.plan = ${planParam}` : ''}
          GROUP BY 1
       )
       SELECT pa.id, COALESCE(pa.display_name, pa.code) AS name, pa.code, pa.status, pa.tier,
              (SELECT COUNT(*) FROM refs r WHERE r.partner_id = pa.id) AS referred,
              (SELECT COUNT(*) FROM refs r WHERE r.partner_id = pa.id AND r.mrr IS NOT NULL) AS referred_paying,
              (SELECT COALESCE(SUM(r.mrr), 0) FROM refs r WHERE r.partner_id = pa.id) AS referred_mrr,
              COALESCE(rev.gross, 0) AS gross_cents,
              COALESCE(comm.pending, 0) AS pending, COALESCE(comm.approved, 0) AS approved,
              COALESCE(comm.paid, 0) AS paid, COALESCE(comm.voided, 0) AS voided
         FROM partners pa
         LEFT JOIN rev ON rev.partner_id = pa.id
         LEFT JOIN comm ON comm.partner_id = pa.id
        ${w.length ? `WHERE ${w.join(' AND ')}` : ''}
        ORDER BY referred_mrr DESC, name`,
      p.values
    );
    const partners = res.rows.map((r) => {
      const revenue = cents(r['gross_cents']);
      const counted = usd(num(r['pending']) + num(r['approved']) + num(r['paid']));
      return {
        id: String(r['id']),
        name: String(r['name']),
        code: String(r['code'] ?? ''),
        status: String(r['status']),
        tier: r['tier'],
        referredCustomers: num(r['referred']),
        referredPaying: num(r['referred_paying']),
        referredMrrUsd: usd(r['referred_mrr']),
        referredRevenueUsd: revenue,
        commissions: { pending: usd(r['pending']), approved: usd(r['approved']), paid: usd(r['paid']), voided: usd(r['voided']) },
        netAfterCommissionUsd: usd(revenue - counted),
      };
    });
    return { period: { from: range.from, to: range.to, timezone: BUSINESS_TZ }, partners };
  });
}

// ── Salud y riesgo ──────────────────────────────────────────────────────────

/** Agente con al menos un canal conectado (web activo, WhatsApp, Telegram, Facebook o Instagram). */
const SQL_AGENT_CONNECTED = (a: string): string => `(
  COALESCE(${a}.channels, '[]'::jsonb) ? 'web'
  OR COALESCE(${a}.whatsapp_config->>'phone_number_id', '') <> ''
  OR COALESCE(${a}.telegram_config->>'bot_id', '') <> ''
  OR COALESCE(${a}.facebook_config->>'page_id', '') <> ''
  OR COALESCE(${a}.instagram_config->>'instagram_id', '') <> ''
)`;

export async function getHealth(f: FinanceFilters, now: Date = new Date()) {
  const range = periodRange(f.from, f.to, now);
  return cached(cacheKey('health', { ...f, from: range.from, to: range.to }), async () => {
    const p = new Params();
    const scope = scopeWhere(p, f);
    const inactive = await query<{ id: string; name: string; plan: string; last_use: Date | null; days: string | null }>(
      `SELECT o.id, o.name, o.plan, MAX(c.last_message_at) AS last_use,
              FLOOR(EXTRACT(EPOCH FROM (NOW() - MAX(c.last_message_at))) / 86400) AS days
         FROM organizations o LEFT JOIN conversations c ON c.organization_id = o.id
        WHERE ${SQL_PAYING_NOW('o')} AND ${scope}
        GROUP BY o.id
       HAVING MAX(c.last_message_at) IS NULL OR MAX(c.last_message_at) < NOW() - interval '7 days'
        ORDER BY last_use NULLS FIRST LIMIT 200`,
      p.values
    );
    const inactiveRows = inactive.rows.map((r) => ({
      id: r.id, name: r.name, plan: r.plan,
      lastUseAt: r.last_use ? new Date(r.last_use).toISOString() : null,
      daysWithoutConversations: r.days === null ? null : num(r.days),
    }));

    const p2 = new Params();
    const trials = await query<{ id: string; name: string; plan: string; trial_ends_at: Date | null; agents: string; connected: string }>(
      `SELECT o.id, o.name, o.plan, o.trial_ends_at,
              (SELECT COUNT(*) FROM agents a WHERE a.organization_id = o.id AND a.partner_demo_of IS NULL) AS agents,
              (SELECT COUNT(*) FROM agents a WHERE a.organization_id = o.id AND a.partner_demo_of IS NULL AND ${SQL_AGENT_CONNECTED('a')}) AS connected
         FROM organizations o
        WHERE ${SQL_ORG_STATUS} = 'trial' AND ${scopeWhere(p2, f)}
        ORDER BY o.trial_ends_at NULLS LAST LIMIT 500`,
      p2.values
    );
    const trialRows = trials.rows.map((r) => ({
      id: r.id, name: r.name, plan: r.plan,
      trialEndsAt: r.trial_ends_at ? new Date(r.trial_ends_at).toISOString() : null,
      agents: num(r.agents), connectedAgents: num(r.connected),
    }));

    const p3 = new Params();
    const agents = await query<{ created: string; active: string }>(
      `SELECT COUNT(*) AS created,
              COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM conversations c WHERE c.agent_id = a.id
                                              AND c.last_message_at >= NOW() - interval '7 days')) AS active
         FROM agents a JOIN organizations o ON o.id = a.organization_id
        WHERE a.partner_demo_of IS NULL AND ${NOT_INTERNAL('o')} AND ${scopeWhere(p3, f)}`,
      p3.values
    );

    // Cupo del mes en curso (contador de Redis): familia (madre + subcuentas) contra el plan + paquetes
    const p4 = new Params();
    const quotaOrgs = await query<{ id: string; name: string; plan: string; children: string[] | null }>(
      `SELECT o.id, o.name, o.plan,
              (SELECT array_agg(sa.child_organization_id::text) FROM sub_accounts sa WHERE sa.parent_organization_id = o.id) AS children
         FROM organizations o
        WHERE ${SQL_ORG_STATUS} IN ('paying', 'trial', 'assigned') AND ${NOT_SUB_ACCOUNT('o')} AND ${scopeWhere(p4, f)}`,
      p4.values
    );
    const ym = monthSuffix();
    const keys: string[] = [];
    for (const o of quotaOrgs.rows) {
      for (const id of [o.id, ...(o.children ?? [])]) keys.push(`usage:${id}:${ym}:messages`);
      keys.push(`usage:${o.id}:${ym}:addon_messages`);
    }
    let vals: Array<string | null> = [];
    try {
      vals = keys.length ? await redis.mget(...keys) : [];
    } catch {
      vals = [];
    }
    let k = 0;
    const quota: Array<{ id: string; name: string; plan: string; used: number; limit: number; percent: number }> = [];
    for (const o of quotaOrgs.rows) {
      let used = 0;
      for (let i = 0; i < 1 + (o.children?.length ?? 0); i++) used += parseInt(vals[k++] ?? '0', 10) || 0;
      const addon = parseInt(vals[k++] ?? '0', 10) || 0;
      const planLimit = planLimitsOf(o.plan).messagesPerMonth;
      if (!planLimit) continue;
      const limit = planLimit + addon;
      const percent = percentOf(used, limit) ?? 0;
      if (percent >= 80) quota.push({ id: o.id, name: o.name, plan: o.plan, used, limit, percent });
    }
    quota.sort((a, b) => b.percent - a.percent);

    // Conversaciones del periodo: por día, derivadas a una persona y resueltas solo por la IA
    const p5 = new Params();
    const tz = p5.add(BUSINESS_TZ);
    const s = p5.add(range.start.toISOString());
    const e = p5.add(range.end.toISOString());
    const scope5 = scopeWhere(p5, f);
    const conv = await query<{ day: string; total: string; handed: string; human: string; ai_only: string }>(
      `WITH cv AS (
         SELECT c.id, c.created_at, c.taken_over_at,
                EXISTS (SELECT 1 FROM conversation_events ev WHERE ev.conversation_id = c.id
                         AND ev.type IN ('handoff_requested', 'taken')) AS handed,
                EXISTS (SELECT 1 FROM messages hm WHERE hm.conversation_id = c.id AND hm.role = 'human') AS human
           FROM conversations c JOIN organizations o ON o.id = c.organization_id
          WHERE c.created_at >= ${s} AND c.created_at < ${e} AND ${NOT_INTERNAL('o')} AND ${scope5}
       )
       ,
       days AS (
         SELECT to_char(d, 'YYYY-MM-DD') AS day
           FROM generate_series((${s}::timestamptz AT TIME ZONE ${tz})::date,
                                ((${e}::timestamptz AT TIME ZONE ${tz}) - interval '1 second')::date, interval '1 day') d
       ),
       agg AS (
         SELECT to_char(created_at AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS day, COUNT(*) AS total,
                COUNT(*) FILTER (WHERE handed OR taken_over_at IS NOT NULL) AS handed,
                COUNT(*) FILTER (WHERE human) AS human,
                COUNT(*) FILTER (WHERE NOT handed AND taken_over_at IS NULL AND NOT human) AS ai_only
           FROM cv GROUP BY 1
       )
       SELECT days.day, COALESCE(agg.total, 0) AS total, COALESCE(agg.handed, 0) AS handed,
              COALESCE(agg.human, 0) AS human, COALESCE(agg.ai_only, 0) AS ai_only
         FROM days LEFT JOIN agg USING (day) ORDER BY days.day`,
      p5.values
    );
    const total = conv.rows.reduce((a, r) => a + num(r.total), 0);
    const handed = conv.rows.reduce((a, r) => a + num(r.handed), 0);
    const aiOnly = conv.rows.reduce((a, r) => a + num(r.ai_only), 0);

    const a = agents.rows[0] ?? { created: '0', active: '0' };
    return {
      period: { from: range.from, to: range.to, timezone: BUSINESS_TZ },
      inactive14: inactiveRows.filter((r) => r.daysWithoutConversations === null || r.daysWithoutConversations >= 14),
      inactive7: inactiveRows.filter((r) => r.daysWithoutConversations !== null && r.daysWithoutConversations < 14),
      trialsWithoutAgent: trialRows.filter((r) => r.agents === 0),
      trialsWithoutChannel: trialRows.filter((r) => r.agents > 0 && r.connectedAgents === 0),
      agents: { created: num(a.created), activeLast7Days: num(a.active), activePercent: percentOf(num(a.active), num(a.created)) },
      quota: { month: ym, orgs: quota },
      conversations: {
        total,
        handedOff: handed,
        handoffPercent: percentOf(handed, total),
        aiOnly,
        aiOnlyPercent: percentOf(aiOnly, total),
        daily: conv.rows.map((r) => ({ day: r.day, total: num(r.total), handedOff: num(r.handed), aiOnly: num(r.ai_only) })),
      },
    };
  });
}

// ── Cohortes ────────────────────────────────────────────────────────────────

export const COHORT_MONTHS = 12;

export async function getCohorts(f: FinanceFilters, now: Date = new Date()) {
  return cached(cacheKey('cohorts', { plan: f.plan, partnerId: f.partnerId, m: zonedYmd(now).slice(0, 7) }), async () => {
    const cuts = monthCuts(COHORT_MONTHS, now);
    const p = new Params();
    const tz = p.add(BUSINESS_TZ);
    const first = p.add(cuts.months[0]);
    const sql = `WITH ${priceCte(p)}, ${timelineCte(p, f, cuts.points)},
      coh AS (
        SELECT s.id, to_char(s.created_at AT TIME ZONE ${tz}, 'YYYY-MM') AS cohort FROM scoped s
         WHERE to_char(s.created_at AT TIME ZONE ${tz}, 'YYYY-MM') >= ${first}
      )
      SELECT coh.cohort, NULL::int AS idx, COUNT(*)::int AS n FROM coh GROUP BY coh.cohort
      UNION ALL
      SELECT coh.cohort, tl.idx::int, COUNT(*)::int FROM coh JOIN tl ON tl.org_id = coh.id WHERE tl.idx > 1 GROUP BY 1, 2`;
    const res = await query<{ cohort: string; idx: number | null; n: number }>(sql, p.values);
    const sizes = res.rows.filter((r) => r.idx === null).map((r) => ({ cohort: r.cohort, size: r.n }));
    const cells = res.rows
      .filter((r) => r.idx !== null)
      .map((r) => {
        const month = cuts.months[r.idx! - 2]!;
        return { cohort: r.cohort, k: monthsBetween(r.cohort, month), paying: r.n };
      })
      .filter((c) => c.k >= 0);
    return {
      months: COHORT_MONTHS,
      firstMonth: cuts.months[0],
      lastMonth: addMonths(cuts.months[0]!, COHORT_MONTHS - 1),
      cohorts: buildCohorts(sizes, cells, COHORT_MONTHS, zonedYmd(now)),
    };
  });
}

/** Socios para el filtro de la web (id y nombre comercial). */
export async function partnerOptions(): Promise<Array<{ id: string; name: string }>> {
  const res = await query<{ id: string; name: string }>(
    `SELECT id, COALESCE(display_name, code) AS name FROM partners WHERE status IN ('approved', 'suspended') ORDER BY 2`
  );
  return res.rows;
}
