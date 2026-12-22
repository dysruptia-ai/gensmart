/**
 * web-102 y web-103: resultados del seguimiento proactivo (pestaña del agente y tarjeta de Hoy). Tipos de la API y
 * formato del dinero. Puro.
 */
import type { ProactiveBreakdown, ProactiveSuggestions } from '@gensmart/shared';

export type ProactiveResultKind = 'replied' | 'advanced' | 'booked' | 'bought';

export interface MoneyAmount {
  currency: string;
  total: number;
}

export interface ProactiveTotals {
  sent: number;
  recovered: number;
  advanced: number;
  appointments: number;
  orders: number;
  /** Dinero real, una fila por moneda. */
  sales: MoneyAmount[];
}

export interface ProactiveResults extends ProactiveTotals {
  days: 30 | 90;
  estimated: {
    currency: string;
    total: number;
    appointments: number;
    appointmentValue: number | null;
    leads: number;
    leadValue: number | null;
  } | null;
  storeSalesNotCounted: boolean;
  /** web-103: una API anterior no los manda. */
  breakdown?: ProactiveBreakdown;
  suggestions?: ProactiveSuggestions;
  conversations: Array<{
    conversationId: string;
    contactName: string | null;
    channel: string;
    attempt: number;
    result: ProactiveResultKind;
    at: string;
  }>;
}

export type TodayProactive =
  | { state: 'hidden' }
  | { state: 'discover'; agentId: string }
  | ({ state: 'results'; agentId: string } & ProactiveTotals);

/** "34 %" / "34%": cuántos enviados respondieron. */
export function rateText({ sent, replied }: { sent: number; replied: number }, language: string): string {
  const pct = sent ? Math.round((replied * 100) / sent) : 0;
  return language === 'es' ? `${pct}\u00a0%` : `${pct}%`;
}

/** "$380.000" / "$380,000"; con `withCode`, "$380.000 COP" (cuando hay más de una moneda a la vista). */
export function formatMoney({ currency, total }: MoneyAmount, language: string, withCode = false): string {
  const locale = language === 'es' ? 'es-CO' : 'en-US';
  const digits = Number.isInteger(total) ? 0 : 2;
  let text: string;
  try {
    text = new Intl.NumberFormat(locale, {
      style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: digits, maximumFractionDigits: digits,
    }).format(total);
  } catch {
    // Código de moneda que Intl no reconoce: el número con su código
    return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(total)} ${currency}`;
  }
  // es-CO separa el símbolo con un espacio duro
  text = text.replace(/^(\D+?)[\s\u00a0]+(?=\d)/, '$1');
  return withCode ? `${text} ${currency}` : text;
}

/** El valor de los pedidos creados, una cifra por moneda ("$380.000 COP · $50 USD"): nunca una suma. */
export function salesText(sales: MoneyAmount[], language: string, alsoShown: string[] = []): string {
  const withCode = new Set([...sales.map((s) => s.currency), ...alsoShown]).size > 1;
  return sales.map((s) => formatMoney(s, language, withCode)).join(' · ');
}

export const agentProactiveHref = (agentId: string): string => `/dashboard/agents/${agentId}?tab=proactive`;

// ── Tarjeta de descubrimiento de Hoy: cerrada, no vuelve en 30 días ──

const DISCOVER_KEY = 'gs_proactive_discover_closed';
const DISCOVER_MS = 30 * 86_400_000;

export function isDiscoverDismissed(orgId: string | undefined, now = Date.now()): boolean {
  if (!orgId || typeof window === 'undefined') return false;
  try {
    const at = Number(window.localStorage.getItem(`${DISCOVER_KEY}:${orgId}`));
    return at > 0 && now - at < DISCOVER_MS;
  } catch {
    return false;
  }
}

export function dismissDiscover(orgId: string | undefined, now = Date.now()): void {
  try {
    if (orgId) window.localStorage.setItem(`${DISCOVER_KEY}:${orgId}`, String(now));
  } catch {
    // sin almacenamiento: queda cerrada hasta recargar
  }
}
