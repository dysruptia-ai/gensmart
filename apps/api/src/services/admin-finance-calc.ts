/**
 * web-83: reglas puras del panel de Finanzas de Admin (sin base, sin Redis, sin Stripe), para poder
 * probarlas (`web83.test.ts`). Las consultas SQL de `admin-finance.service.ts` usan estas mismas reglas:
 * la tabla de precios normalizados sale de `mrrPriceTable()` y los cortes de fecha de `periodRange()`.
 */
import { PRICING } from '@gensmart/shared';

/** Zona horaria del negocio: corta días y meses de todo el panel. */
export const BUSINESS_TZ = 'America/Bogota';
/** Meta de margen bruto (%). */
export const GROSS_MARGIN_TARGET_PERCENT = 70;
/** Meses de cada intervalo de cobro. */
export const INTERVAL_MONTHS = { monthly: 1, quarterly: 3, yearly: 12 } as const;
export type BillingInterval = keyof typeof INTERVAL_MONTHS;

export function isBillingInterval(v: string | null | undefined): v is BillingInterval {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(INTERVAL_MONTHS, v);
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
const round1 = (n: number): number => Math.round(n * 10) / 10;

// ── MRR ─────────────────────────────────────────────────────────────────────

/**
 * Lo que aporta al MRR un plan con su intervalo: el precio de lista del intervalo (ya con el descuento
 * trimestral o anual de `PRICING`) dividido entre sus meses. Plan sin precio (partner, desconocido) → null.
 * Un intervalo desconocido se toma como mensual.
 */
export function monthlyEquivalentUsd(plan: string | null | undefined, interval: string | null | undefined): number | null {
  if (!plan) return null;
  const p = (PRICING as Record<string, Record<BillingInterval, number> | undefined>)[plan];
  if (!p) return null;
  const iv: BillingInterval = isBillingInterval(interval) ? interval : 'monthly';
  return round2(p[iv] / INTERVAL_MONTHS[iv]);
}

export interface PriceRow {
  plan: string;
  interval: BillingInterval;
  monthlyUsd: number;
  listUsd: number;
}

/** Todos los planes × intervalos con su equivalente mensual: la tabla que usa el SQL. */
export function mrrPriceTable(): PriceRow[] {
  const out: PriceRow[] = [];
  for (const plan of Object.keys(PRICING)) {
    for (const iv of Object.keys(INTERVAL_MONTHS) as BillingInterval[]) {
      const listUsd = (PRICING as Record<string, Record<BillingInterval, number>>)[plan]![iv];
      out.push({ plan, interval: iv, monthlyUsd: monthlyEquivalentUsd(plan, iv)!, listUsd });
    }
  }
  return out;
}

export type MovementKind = 'new' | 'churned' | 'expansion' | 'contraction' | 'unchanged' | 'none';

/** Cómo se movió el MRR de UNA organización entre el inicio y el fin del periodo. */
export function classifyMovement(startUsd: number, endUsd: number): MovementKind {
  if (startUsd <= 0 && endUsd <= 0) return 'none';
  if (startUsd <= 0) return 'new';
  if (endUsd <= 0) return 'churned';
  if (endUsd > startUsd) return 'expansion';
  if (endUsd < startUsd) return 'contraction';
  return 'unchanged';
}

export interface MrrMovements {
  startMrr: number;
  endMrr: number;
  newMrr: number;
  churnedMrr: number;
  expansionMrr: number;
  contractionMrr: number;
  newCustomers: number;
  churnedCustomers: number;
  startCustomers: number;
  endCustomers: number;
}

/** Suma los movimientos de varias organizaciones (inicio → fin). Cumple start + new + exp − churn − contr = end. */
export function sumMovements(rows: Array<{ startUsd: number; endUsd: number }>): MrrMovements {
  const m: MrrMovements = {
    startMrr: 0, endMrr: 0, newMrr: 0, churnedMrr: 0, expansionMrr: 0, contractionMrr: 0,
    newCustomers: 0, churnedCustomers: 0, startCustomers: 0, endCustomers: 0,
  };
  for (const r of rows) {
    m.startMrr += Math.max(r.startUsd, 0);
    m.endMrr += Math.max(r.endUsd, 0);
    if (r.startUsd > 0) m.startCustomers++;
    if (r.endUsd > 0) m.endCustomers++;
    switch (classifyMovement(r.startUsd, r.endUsd)) {
      case 'new': m.newMrr += r.endUsd; m.newCustomers++; break;
      case 'churned': m.churnedMrr += r.startUsd; m.churnedCustomers++; break;
      case 'expansion': m.expansionMrr += r.endUsd - r.startUsd; break;
      case 'contraction': m.contractionMrr += r.startUsd - r.endUsd; break;
      default: break;
    }
  }
  for (const k of Object.keys(m) as Array<keyof MrrMovements>) m[k] = round2(m[k]);
  return m;
}

// ── Tasas ───────────────────────────────────────────────────────────────────

/** Porcentaje con un decimal; null si el denominador es 0 (no hay base: "sin datos", nunca 0 %). */
export function percentOf(part: number, whole: number): number | null {
  if (!whole) return null;
  return round1((part / whole) * 100);
}

/** Churn de clientes: los que se fueron sobre los que pagaban al inicio. */
export function customerChurnPercent(churned: number, startCustomers: number): number | null {
  return percentOf(churned, startCustomers);
}

/** Churn de MRR: MRR perdido por bajas sobre el MRR del inicio. */
export function mrrChurnPercent(churnedMrr: number, startMrr: number): number | null {
  return percentOf(churnedMrr, startMrr);
}

/**
 * Conversión de prueba a pago entre las pruebas que terminaron en el periodo: las que pagaron su primera
 * factura en el periodo sobre esas más las que vencieron sin pagar nunca.
 */
export function trialConversionPercent(converted: number, expiredUnpaid: number): number | null {
  return percentOf(converted, converted + expiredUnpaid);
}

/** ARPA: MRR entre las cuentas que pagan. */
export function arpaUsd(mrr: number, payingCustomers: number): number | null {
  if (!payingCustomers) return null;
  return round2(mrr / payingCustomers);
}

export interface GrossMargin {
  usd: number;
  percent: number | null;
  tone: 'ok' | 'warn' | 'err' | 'none';
}

/** Margen bruto = ingresos netos − costo de IA − comisiones de socios. % sobre los ingresos netos. */
export function grossMargin(netRevenueUsd: number, aiCostUsd: number, commissionsUsd: number): GrossMargin {
  const usd = round2(netRevenueUsd - aiCostUsd - commissionsUsd);
  const percent = netRevenueUsd > 0 ? round1((usd / netRevenueUsd) * 100) : null;
  return { usd, percent, tone: marginTone(percent) };
}

/** Verde ≥ 70 %, ámbar 50–70 %, rojo < 50 %; sin ingresos, sin color. */
export function marginTone(percent: number | null): GrossMargin['tone'] {
  if (percent === null) return 'none';
  if (percent >= GROSS_MARGIN_TARGET_PERCENT) return 'ok';
  if (percent >= 50) return 'warn';
  return 'err';
}

// ── Cohortes ────────────────────────────────────────────────────────────────

export interface CohortRow {
  /** Mes de registro, AAAA-MM (zona del negocio). */
  cohort: string;
  size: number;
  /** % de la cohorte pagando al final del mes 0, 1, 2… (null = ese mes aún no llega). */
  retention: Array<number | null>;
  paying: Array<number | null>;
}

/**
 * Arma la tabla de calor: `cells` son (cohorte, mes k, pagando). `currentIndex(cohort)` da cuántos
 * meses han pasado hasta hoy: los posteriores quedan en null.
 */
export function buildCohorts(
  sizes: Array<{ cohort: string; size: number }>,
  cells: Array<{ cohort: string; k: number; paying: number }>,
  maxMonths: number,
  today: string
): CohortRow[] {
  const byKey = new Map(cells.map((c) => [`${c.cohort}|${c.k}`, c.paying]));
  return sizes
    .slice()
    .sort((a, b) => a.cohort.localeCompare(b.cohort))
    .map(({ cohort, size }) => {
      const elapsed = monthsBetween(cohort, today.slice(0, 7));
      const paying: Array<number | null> = [];
      const retention: Array<number | null> = [];
      for (let k = 0; k < maxMonths; k++) {
        if (k > elapsed) {
          paying.push(null);
          retention.push(null);
        } else {
          const n = byKey.get(`${cohort}|${k}`) ?? 0;
          paying.push(n);
          retention.push(percentOf(n, size));
        }
      }
      return { cohort, size, retention, paying };
    });
}

/** Meses entre dos AAAA-MM (b − a). */
export function monthsBetween(a: string, b: string): number {
  const [ay, am] = a.split('-').map(Number) as [number, number];
  const [by, bm] = b.split('-').map(Number) as [number, number];
  return (by - ay) * 12 + (bm - am);
}

/** AAAA-MM + n meses. */
export function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}

// ── Fechas en la zona del negocio ───────────────────────────────────────────

/** Diferencia (ms) entre la hora local de `tz` y UTC en el instante dado. */
function tzOffsetMs(instant: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(instant);
  const get = (t: string): number => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** Medianoche de AAAA-MM-DD en la zona `tz`, como instante UTC. */
export function zonedMidnight(ymd: string, tz: string = BUSINESS_TZ): Date {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  const guess = new Date(Date.UTC(y, m - 1, d));
  const first = new Date(guess.getTime() - tzOffsetMs(guess, tz));
  // Segunda pasada por si el cambio de hora cae entre la suposición y el resultado
  return new Date(guess.getTime() - tzOffsetMs(first, tz));
}

/** AAAA-MM-DD del instante en la zona `tz`. */
export function zonedYmd(instant: Date, tz: string = BUSINESS_TZ): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);
}

/** AAAA-MM-DD + n días (calendario, sin zona). */
export function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

export interface PeriodRange {
  from: string;
  to: string;
  /** Inicio (incluido), medianoche de `from` en la zona del negocio. */
  start: Date;
  /** Fin (excluido), medianoche del día siguiente a `to`. */
  end: Date;
  /** min(end, ahora): hasta donde hay datos. */
  effectiveEnd: Date;
}

/**
 * El periodo pedido (días completos, ambos incluidos) en la zona del negocio. Sin fechas, el mes en
 * curso hasta hoy.
 */
export function periodRange(from: string | undefined, to: string | undefined, now: Date = new Date()): PeriodRange {
  const today = zonedYmd(now);
  const f = from ?? `${today.slice(0, 7)}-01`;
  const t = to ?? today;
  const start = zonedMidnight(f);
  const end = zonedMidnight(addDays(t, 1));
  return { from: f, to: t, start, end, effectiveEnd: end.getTime() < now.getTime() ? end : now };
}

/**
 * Los cortes de fin de mes de los últimos `n` meses (en la zona del negocio), del más viejo al actual:
 * `months[i]` = AAAA-MM y `points[i]` = el instante en que termina ese mes (o ahora, para el mes en curso).
 * `points` lleva uno más al principio: el fin del mes anterior al primero, para medir el movimiento del primero.
 */
export function monthCuts(n: number, now: Date = new Date()): { months: string[]; points: Date[] } {
  const current = zonedYmd(now).slice(0, 7);
  const months: string[] = [];
  for (let i = n - 1; i >= 0; i--) months.push(addMonths(current, -i));
  const points = [zonedMidnight(`${months[0]}-01`)];
  for (const ym of months) {
    const endOfMonth = zonedMidnight(`${addMonths(ym, 1)}-01`);
    points.push(endOfMonth.getTime() < now.getTime() ? endOfMonth : now);
  }
  return { months, points };
}

// ── Stripe ──

/** Tipos de balance transaction que son cobros y reembolsos. */
const CHARGE_TYPES = new Set(['charge', 'payment']);
const REFUND_TYPES = new Set(['refund', 'payment_refund']);

/** Suma balance transactions de Stripe (centavos → USD; solo USD). */
export function sumBalanceTransactions(
  txs: Array<{ type: string; amount: number; fee: number; net: number; currency: string }>
): { grossUsd: number; feeUsd: number; refundsUsd: number; netUsd: number; transactions: number } {
  let gross = 0;
  let fee = 0;
  let refunds = 0;
  let net = 0;
  let n = 0;
  for (const t of txs) {
    if (t.currency.toLowerCase() !== 'usd') continue;
    if (CHARGE_TYPES.has(t.type)) {
      gross += t.amount;
      fee += t.fee;
      net += t.net;
    } else if (REFUND_TYPES.has(t.type)) {
      refunds += -t.amount;
      fee += t.fee;
      net += t.net;
    } else if (t.type === 'stripe_fee') {
      // Cargos de Stripe facturados aparte (Billing, Radar…): monto negativo
      fee += -t.amount;
      net += t.amount;
    } else {
      continue; // pagos a banco, transferencias, ajustes: no son ingresos
    }
    n++;
  }
  return { grossUsd: gross / 100, feeUsd: fee / 100, refundsUsd: refunds / 100, netUsd: net / 100, transactions: n };
}

// ── CSV ─────────────────────────────────────────────────────────────────────

/** Una celda CSV: comillas si hace falta y sin fórmulas (=, +, -, @ al inicio de un texto). */
export function csvCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  let s = v;
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: Array<Array<string | number | null | undefined>>): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n') + '\n';
}
