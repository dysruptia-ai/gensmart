/**
 * web-83: reglas puras de Admin › Finanzas (rangos de fecha en la zona del negocio, colores del
 * margen, filtros en la URL de la API, agrupación de costos). Sin React para poder probarlas
 * (`financeFormat.test.ts`). Los números los calcula la API (`admin-finance.service.ts`).
 */

/** La misma zona que la API: corta días y meses. */
export const BUSINESS_TZ = 'America/Bogota';
export const MARGIN_TARGET = 70;

export const FINANCE_TABS = ['overview', 'organizations', 'aiCosts', 'partners', 'health', 'cohorts'] as const;
export type FinanceTab = (typeof FINANCE_TABS)[number];

export function isFinanceTab(v: string | null | undefined): v is FinanceTab {
  return typeof v === 'string' && (FINANCE_TABS as readonly string[]).includes(v);
}

export const RANGE_PRESETS = ['thisMonth', 'lastMonth', 'last30', 'thisYear'] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

export const FINANCE_PLANS = ['solo', 'starter', 'pro', 'enterprise', 'partner'] as const;

export interface FinanceFilters {
  from: string;
  to: string;
  plan: string;
  partnerId: string;
}

/** AAAA-MM-DD del instante en la zona del negocio. */
export function bogotaYmd(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

function shiftDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Los atajos de fecha (días completos, ambos incluidos). */
export function presetRange(preset: RangePreset, now: Date = new Date()): { from: string; to: string } {
  const today = bogotaYmd(now);
  const [y, m] = today.split('-').map(Number) as [number, number];
  switch (preset) {
    case 'thisMonth':
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case 'lastMonth': {
      const first = `${today.slice(0, 7)}-01`;
      const lastDay = shiftDays(first, -1);
      return { from: `${lastDay.slice(0, 7)}-01`, to: lastDay };
    }
    case 'last30':
      return { from: shiftDays(today, -29), to: today };
    case 'thisYear':
      return { from: `${y}-01-01`, to: today };
    default:
      return { from: `${y}-${String(m).padStart(2, '0')}-01`, to: today };
  }
}

/** ¿Qué atajo coincide con el rango? (para marcarlo activo). */
export function matchingPreset(f: Pick<FinanceFilters, 'from' | 'to'>, now: Date = new Date()): RangePreset | null {
  return RANGE_PRESETS.find((p) => {
    const r = presetRange(p, now);
    return r.from === f.from && r.to === f.to;
  }) ?? null;
}

/** Query string de los filtros (sin vacíos), más parámetros extra. */
export function financeQuery(f: FinanceFilters, extra: Record<string, string | number | undefined> = {}): string {
  const q = new URLSearchParams();
  if (f.from) q.set('from', f.from);
  if (f.to) q.set('to', f.to);
  if (f.plan) q.set('plan', f.plan);
  if (f.partnerId) q.set('partnerId', f.partnerId);
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== '') q.set(k, String(v));
  return q.toString();
}

export type Tone = 'ok' | 'warn' | 'err' | 'none';

/** Verde ≥ 70 %, ámbar 50–70 %, rojo < 50 % (la misma regla que la API). */
export function marginTone(percent: number | null | undefined): Tone {
  if (percent === null || percent === undefined) return 'none';
  if (percent >= MARGIN_TARGET) return 'ok';
  if (percent >= 50) return 'warn';
  return 'err';
}

/** Nivel de la celda de la tabla de calor (0 = vacía … 5 = 80 % o más). */
export function heatLevel(percent: number | null): number {
  if (percent === null) return -1;
  if (percent <= 0) return 0;
  return Math.min(5, Math.floor(percent / 20) + 1);
}

const locale = (lang: string): string => (lang === 'es' ? 'es-CO' : 'en-US');

/** USD sin decimales de más: 2 normalmente, 4 si es menos de un centavo. */
export function usd(n: number, lang: string, compact = false): string {
  if (compact && Math.abs(n) >= 10_000) {
    return new Intl.NumberFormat(locale(lang), { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 }).format(n);
  }
  const digits = n !== 0 && Math.abs(n) < 0.01 ? 4 : 2;
  return new Intl.NumberFormat(locale(lang), { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
}

export function pct(n: number | null | undefined, lang: string): string {
  if (n === null || n === undefined) return '—';
  return `${n.toLocaleString(locale(lang), { maximumFractionDigits: 1 })} %`;
}

export function int(n: number, lang: string): string {
  return n.toLocaleString(locale(lang));
}

/** "dic. 2026" / "Dec 2026" de un AAAA-MM. */
export function monthLabel(ym: string, lang: string): string {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString(locale(lang), { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** "6 dic." de un AAAA-MM-DD. */
export function dayLabel(ymd: string, lang: string): string {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString(locale(lang), { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

// ── Costos de IA agrupados ──────────────────────────────────────────────────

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

export interface AiCostTotals {
  responses: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface AiCostAgent extends AiCostTotals {
  agentId: string | null;
  agentName: string | null;
  models: AiCostRow[];
}

export interface AiCostOrg extends AiCostTotals {
  organizationId: string;
  organizationName: string;
  byo: boolean;
  agents: AiCostAgent[];
}

function emptyTotals(): AiCostTotals {
  return { responses: 0, inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, costUsd: 0 };
}

function addTotals(t: AiCostTotals, r: AiCostTotals): void {
  t.responses += r.responses;
  t.inputTokens += r.inputTokens;
  t.cacheReadTokens += r.cacheReadTokens;
  t.cacheWriteTokens += r.cacheWriteTokens;
  t.outputTokens += r.outputTokens;
  t.costUsd = Math.round((t.costUsd + r.costUsd) * 1e4) / 1e4;
}

/** Filas planas de la API → organización › agente › modelo, de mayor a menor costo. */
export function nestAiCosts(rows: AiCostRow[]): AiCostOrg[] {
  const orgs = new Map<string, AiCostOrg>();
  for (const r of rows) {
    let org = orgs.get(r.organizationId);
    if (!org) {
      org = { organizationId: r.organizationId, organizationName: r.organizationName, byo: r.byo, agents: [], ...emptyTotals() };
      orgs.set(r.organizationId, org);
    }
    let agent = org.agents.find((a) => a.agentId === r.agentId);
    if (!agent) {
      agent = { agentId: r.agentId, agentName: r.agentName, models: [], ...emptyTotals() };
      org.agents.push(agent);
    }
    agent.models.push(r);
    addTotals(agent, r);
    addTotals(org, r);
  }
  const list = [...orgs.values()];
  for (const o of list) {
    o.agents.sort((a, b) => b.costUsd - a.costUsd);
    for (const a of o.agents) a.models.sort((x, y) => y.costUsd - x.costUsd);
  }
  return list.sort((a, b) => b.costUsd - a.costUsd);
}

/** Costo por respuesta de un total (null sin respuestas). */
export function perResponse(t: AiCostTotals): number | null {
  return t.responses ? Math.round((t.costUsd / t.responses) * 1e6) / 1e6 : null;
}
