/**
 * web-85: lógica pura del panel del socio (Clientes y Comisiones), sin base de datos. La usa
 * partner-panel.service.ts y la prueban web85.test.ts.
 */
import {
  commissionAmount,
  nextPartnerPayoutDay,
  partnerListPrice,
  partnerMovementType,
  type PartnerClientStatus,
  type PartnerCommissionKind,
  type PartnerCommissionStatus,
  type PartnerInterval,
  type PartnerMovementsSummary,
  type PartnerMovementView,
  type PartnerTerms,
} from '@gensmart/shared';
import { normalizeEmailForSelfReferral } from './partner.service';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Correo enmascarado para el socio: la primera letra de la parte local, `***` y el dominio completo
 * (`ana.perez@dominio.co` → `a***@dominio.co`). Sin `@` válido, solo `***`. Se hace en la API: el correo
 * completo nunca sale hacia el navegador del socio.
 */
export function maskEmail(email: string | null | undefined): string {
  if (!email) return '***';
  const at = email.lastIndexOf('@');
  if (at <= 0 || at === email.length - 1) return '***';
  const first = Array.from(email.slice(0, at))[0] ?? '';
  return `${first.toLowerCase()}***@${email.slice(at + 1).toLowerCase()}`;
}

export function isPartnerInterval(v: string | null | undefined): v is PartnerInterval {
  return v === 'monthly' || v === 'quarterly' || v === 'yearly';
}

/** Lo que la consulta trae de cada organización referida. */
export interface ReferredOrgFacts {
  plan: string | null;
  subscriptionStatus: string | null;
  trialEndsAt: Date | null;
  cancelAt: Date | null;
  currentPeriodEnd: Date | null;
  /** Facturas del plan pagadas (billing_events con `planInvoice`, o el número más alto de sus comisiones). */
  paidInvoices: number;
  /** Facturas distintas con comisión no anulada. */
  commissionInvoices: number;
  /** Admin anuló una comisión o bono de este cliente. */
  adminVoided: boolean;
  /** Ya tiene un bono no anulado. */
  hasBonus: boolean;
  interval: string | null;
  ownerEmail: string | null;
}

export interface ClientState {
  status: PartnerClientStatus;
  trialDaysLeft: number | null;
  cancelAt: string | null;
}

/**
 * Estado del cliente (ver `PARTNER_CLIENT_STATUSES`):
 * - `flagged`: Admin anuló una comisión o bono suyo, o el dueño del cliente tiene el mismo correo que el
 *   socio (sin etiquetas `+`; la atribución ya los bloquea, esto marca los que hubieran quedado de antes);
 * - `canceled`: `subscription_status = 'canceled'` o una cancelación programada (`cancel_at`);
 * - `trial`: ninguna factura del plan pagada; días restantes hasta `trial_ends_at` (o el fin del periodo de
 *   una suscripción `trialing`), 0 si ya terminó;
 * - `month1`: una factura pagada; `active`: dos o más.
 */
export function clientState(f: ReferredOrgFacts, partnerEmail: string, now: Date): ClientState {
  const selfReferral =
    !!f.ownerEmail && normalizeEmailForSelfReferral(f.ownerEmail) === normalizeEmailForSelfReferral(partnerEmail);
  if (f.adminVoided || selfReferral) return { status: 'flagged', trialDaysLeft: null, cancelAt: null };
  if (f.subscriptionStatus === 'canceled' || f.cancelAt) {
    return { status: 'canceled', trialDaysLeft: null, cancelAt: f.cancelAt ? f.cancelAt.toISOString() : null };
  }
  if (f.paidInvoices <= 0) {
    const end = f.trialEndsAt ?? (f.subscriptionStatus === 'trialing' ? f.currentPeriodEnd : null);
    const left = end ? Math.max(0, Math.ceil((end.getTime() - now.getTime()) / DAY_MS)) : 0;
    return { status: 'trial', trialDaysLeft: left, cancelAt: null };
  }
  return { status: f.paidInvoices === 1 ? 'month1' : 'active', trialDaysLeft: null, cancelAt: null };
}

/**
 * Próxima comisión estimada: la factura `paidInvoices + 1` en la fecha de la próxima renovación (fin de
 * la prueba o del periodo), con el precio de lista del plan e intervalo (mensual si no se conoce) y el bono
 * si esa factura es la del bono y aún no lo tiene. null si no le queda nada por generar o no hay fecha.
 */
export function nextCommissionEstimate(
  f: ReferredOrgFacts,
  state: ClientState,
  terms: PartnerTerms
): { date: string; amountUsd: number; includesBonus: boolean } | null {
  if (state.status === 'flagged' || state.status === 'canceled') return null;
  if (state.status === 'trial' && !state.trialDaysLeft) return null;
  const date = state.status === 'trial' ? (f.trialEndsAt ?? f.currentPeriodEnd) : f.currentPeriodEnd;
  if (!date || !f.plan) return null;
  const price = partnerListPrice(f.plan, isPartnerInterval(f.interval) ? f.interval : 'monthly');
  if (price === null) return null;
  const k = Math.max(f.paidInvoices, f.commissionInvoices) + 1;
  const commission = k <= terms.invoices ? commissionAmount(price, terms.percent) : 0;
  const includesBonus = k === terms.bonusOnInvoice && !f.hasBonus;
  const amount = Math.round((commission + (includesBonus ? terms.bonusUsd : 0)) * 100) / 100;
  if (amount <= 0) return null;
  return { date: date.toISOString(), amountUsd: amount, includesBonus };
}

/** Una fila de partner_commissions como la lee el panel. */
export interface MovementRow {
  id: string;
  kind: PartnerCommissionKind;
  status: PartnerCommissionStatus;
  organization_name: string;
  invoice_number: number | null;
  list_price_usd: string | null;
  percent: string | null;
  amount_usd: string;
  hold_until: Date;
  void_reason: string | null;
  admin_note: string | null;
  created_at: Date;
}

export function toMovementView(r: MovementRow): PartnerMovementView {
  return {
    id: r.id,
    createdAt: r.created_at.toISOString(),
    customer: r.organization_name,
    type: partnerMovementType(r.kind, r.invoice_number),
    invoiceNumber: r.invoice_number,
    baseUsd: r.list_price_usd === null ? null : Number(r.list_price_usd),
    percent: r.percent === null ? null : Number(r.percent),
    amountUsd: Number(r.amount_usd),
    status: r.status,
    holdUntil: r.hold_until.toISOString(),
    voidReason: r.void_reason,
    note: r.admin_note,
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Tarjetas de Comisiones, sobre TODOS los movimientos (sin filtros):
 * - Listo para cobrar = aprobado (comisiones, bonos y ajustes) + ajustes pendientes (negativos);
 * - Pendiente de liberarse = comisiones y bonos pendientes, con el `hold_until` más cercano;
 * - Pagado hasta hoy = suma de los pagos registrados.
 */
export function movementsSummary(
  rows: Array<Pick<PartnerMovementView, 'type' | 'status' | 'amountUsd' | 'holdUntil'>>,
  paidUsd: number,
  now: Date
): PartnerMovementsSummary {
  let ready = 0;
  let pending = 0;
  let nextRelease: string | null = null;
  for (const r of rows) {
    if (r.status === 'approved') ready += r.amountUsd;
    else if (r.status === 'pending' && r.type === 'adjustment') ready += r.amountUsd;
    else if (r.status === 'pending') {
      pending += r.amountUsd;
      if (!nextRelease || r.holdUntil < nextRelease) nextRelease = r.holdUntil;
    }
  }
  return {
    readyUsd: round2(ready),
    pendingUsd: round2(pending),
    nextReleaseAt: nextRelease,
    paidUsd: round2(paidUsd),
    nextPayoutDay: nextPartnerPayoutDay(now),
  };
}

/** AAAA-MM del mes (UTC) de una fecha ISO. */
export function monthOf(iso: string): string {
  return iso.slice(0, 7);
}
