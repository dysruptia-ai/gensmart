/**
 * web-65: reglas puras de Admin › Socios (sin React; pruebas en partnersAdminFormat.test.ts).
 */
import {
  PARTNER_PAYOUT_FILTERS,
  PARTNER_STATUSES,
  PARTNER_TIERS,
  isUsdAmount,
  type PartnerPayoutDetails,
  type PartnerPayoutFilter,
  type PartnerStatus,
  type PartnerTier,
} from '@gensmart/shared';
import type { Tone } from './adminFormat';

export { PARTNER_PAYOUT_FILTERS, PARTNER_STATUSES, PARTNER_TIERS };

export function isPartnerStatus(v: string | null | undefined): v is PartnerStatus {
  return !!v && (PARTNER_STATUSES as readonly string[]).includes(v);
}

export function isPartnerTier(v: string | null | undefined): v is PartnerTier {
  return !!v && (PARTNER_TIERS as readonly string[]).includes(v);
}

/** Color de la píldora de estado del socio. */
export function partnerStatusTone(status: PartnerStatus): Tone {
  if (status === 'approved') return 'ok';
  if (status === 'applied') return 'warn';
  if (status === 'suspended') return 'err';
  return 'neutral';
}

/** Color de una comisión según su estado. */
export function commissionTone(status: 'pending' | 'approved' | 'paid' | 'voided'): Tone {
  if (status === 'paid') return 'ok';
  if (status === 'approved') return 'info';
  if (status === 'pending') return 'warn';
  return 'neutral';
}

/** Acciones de estado que se ofrecen en la ficha (las mismas transiciones que la API). */
export function statusActions(status: PartnerStatus): Array<'approve' | 'reject' | 'suspend' | 'reactivate'> {
  if (status === 'applied') return ['approve', 'reject'];
  if (status === 'approved') return ['suspend'];
  return ['reactivate'];
}

/** Texto de un monto escrito por Admin ("12,50", "-3.5", "US$ 10") → número con centavos, o null. */
export function parseUsdInput(raw: string): number | null {
  const cleaned = raw.replace(/[^\d,.\-]/g, '').trim();
  if (!cleaned || cleaned === '-') return null;
  // "1.234,56" (es) y "1,234.56" (en): el último separador es el decimal
  const lastSep = Math.max(cleaned.lastIndexOf(','), cleaned.lastIndexOf('.'));
  let normalized = cleaned;
  if (lastSep >= 0) {
    const int = cleaned.slice(0, lastSep).replace(/[,.]/g, '');
    const dec = cleaned.slice(lastSep + 1);
    normalized = dec.length > 0 && dec.length <= 2 ? `${int}.${dec}` : `${int}${dec}`;
  }
  const n = Number(normalized);
  return Number.isFinite(n) && isUsdAmount(n) ? Math.round(n * 100) / 100 : null;
}

/** El pago se puede guardar solo si el monto coincide exactamente con el total del corte (a centavos). */
export function payoutAmountMatches(amount: number | null, total: number): boolean {
  return amount !== null && total > 0 && Math.round(amount * 100) === Math.round(total * 100);
}

/** Porcentaje propio escrito por Admin: vacío = el del programa (null); fuera de rango = undefined (error). */
export function parsePercentInput(raw: string): number | null | undefined {
  const v = raw.trim().replace(',', '.');
  if (v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0 || n > 100 || Math.round(n * 100) !== n * 100) return undefined;
  return n;
}

/** Número de facturas propio: vacío = el del programa (null); inválido = undefined. */
export function parseInvoicesInput(raw: string): number | null | undefined {
  const v = raw.trim();
  if (v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 120) return undefined;
  return n;
}

/** Día de hoy (AAAA-MM-DD, hora local) para el campo de fecha del pago. */
export function todayInput(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/**
 * web-86: las filas del diálogo "Ver datos de pago" (solo los campos con valor, en orden). Wise y PayPal:
 * el correo; banco: titular, banco, país, tipo, cuenta/IBAN, SWIFT y ABA.
 */
export function revealRows(details: PartnerPayoutDetails): Array<{ key: string; value: string }> {
  const rows: Array<{ key: string; value: string }> = [{ key: 'method', value: details.method }];
  if (details.method !== 'bank') return [...rows, { key: 'email', value: details.email }];
  const bank: Array<[string, string]> = [
    ['holderName', details.holderName],
    ['bankName', details.bankName],
    ['country', details.country],
    ['accountType', details.accountType],
    ['iban', details.iban],
    ['accountNumber', details.accountNumber],
    ['swift', details.swift],
    ['aba', details.aba],
  ];
  return [...rows, ...bank.filter(([, v]) => !!v).map(([key, value]) => ({ key, value }))];
}

export function isPartnerPayoutFilter(v: string | null | undefined): v is PartnerPayoutFilter {
  return !!v && (PARTNER_PAYOUT_FILTERS as readonly string[]).includes(v);
}
