/**
 * web-64: comisiones de socios desde el webhook de Stripe.
 *
 * Qué factura cuenta ("factura del plan"):
 * - tiene suscripción (`invoice.parent.subscription_details`): los paquetes de mensajes se cobran con
 *   Checkout `mode: 'payment'` (stripe.service.ts, `createAddonCheckout`) y no generan factura;
 * - `billing_reason` es `subscription_create` o `subscription_cycle` (el alta y cada renovación; un
 *   pago trimestral o anual es UNA factura). `subscription_update` (prorrateo al cambiar de plan) no
 *   es una factura nueva del plan;
 * - `amount_paid > 0`: las de 0 USD (prueba, prorrateos en cero) no cuentan.
 *
 * El monto sale del precio de LISTA (`PRICING[plan][intervalo]`, con plan e intervalo de la metadata
 * de la suscripción), nunca de lo cobrado.
 */
import type Stripe from 'stripe';
import type { PoolClient } from 'pg';
import {
  PARTNER_HOLD_DAYS,
  commissionAmount,
  partnerListPrice,
  partnerTerms,
} from '@gensmart/shared';
import { getClient, query } from '../config/database';

const PLAN_REASONS = new Set<string>(['subscription_create', 'subscription_cycle']);

export interface PlanInvoiceFacts {
  invoiceId: string;
  /** Es del plan (suscripción) y cuenta como factura pagada (ver arriba). */
  countsAsPlanInvoice: boolean;
  billingReason: string | null;
  amountPaidCents: number;
  plan: string | null;
  interval: string | null;
  /** Hubo cupón o descuento (invoice.discounts o total_discount_amounts > 0). */
  discounted: boolean;
}

export function planInvoiceFacts(invoice: Stripe.Invoice): PlanInvoiceFacts {
  const sub = invoice.parent?.subscription_details ?? null;
  const meta = sub?.metadata ?? {};
  const discounted =
    (invoice.discounts?.length ?? 0) > 0 || (invoice.total_discount_amounts ?? []).some((d) => d.amount > 0);
  const amountPaidCents = invoice.amount_paid ?? 0;
  const billingReason = invoice.billing_reason ?? null;
  return {
    invoiceId: invoice.id ?? '',
    countsAsPlanInvoice: !!sub?.subscription && !!billingReason && PLAN_REASONS.has(billingReason) && amountPaidCents > 0,
    billingReason,
    amountPaidCents,
    plan: meta['plan'] ?? null,
    interval: meta['interval'] ?? null,
    discounted,
  };
}

interface ReferredOrg {
  id: string;
  name: string;
  partner_id: string | null;
  commission_percent: string | null;
  commission_invoices: number | null;
  is_sub_account: boolean;
}

export type CommissionOutcome =
  | { created: false; reason: 'not_plan_invoice' | 'not_referred' | 'sub_account' | 'unknown_price' | 'beyond_terms' | 'duplicate' }
  | { created: true; invoiceNumber: number; commission: boolean; bonus: boolean };

function holdUntil(now: Date): Date {
  return new Date(now.getTime() + PARTNER_HOLD_DAYS * 24 * 60 * 60 * 1000);
}

/**
 * Número de esta factura del plan para la organización: las anteriores que contaron (billing_events
 * de `invoice.payment_succeeded` con `planInvoice: true`, sin contar esta misma) + 1.
 */
async function invoiceOrdinal(client: Pick<PoolClient, 'query'>, orgId: string, invoiceId: string): Promise<number> {
  const res = await client.query<{ n: string }>(
    `SELECT COUNT(DISTINCT metadata->>'invoiceId') AS n FROM billing_events
     WHERE organization_id = $1 AND event_type = 'invoice.payment_succeeded'
       AND metadata->>'planInvoice' = 'true' AND metadata->>'invoiceId' <> $2`,
    [orgId, invoiceId]
  );
  return Number(res.rows[0]?.n ?? 0) + 1;
}

/**
 * `invoice.payment_succeeded`: comisión (facturas 1..N del partner) y bono (factura `bonusOnInvoice`
 * a precio completo). Idempotente por (stripe_invoice_id, kind). Se llama ANTES de guardar el
 * billing_event de la factura (el número se calcula con las anteriores).
 */
export async function recordPlanInvoiceCommission(orgId: string, facts: PlanInvoiceFacts, now: Date = new Date()): Promise<CommissionOutcome> {
  if (!facts.countsAsPlanInvoice || !facts.invoiceId) return { created: false, reason: 'not_plan_invoice' };

  const client = await getClient();
  try {
    await client.query('BEGIN');
    // Bloquea la organización: dos facturas a la vez no toman el mismo número
    const orgRes = await client.query<ReferredOrg>(
      `SELECT o.id, o.name, p.id AS partner_id, p.commission_percent, p.commission_invoices,
              EXISTS (SELECT 1 FROM sub_accounts sa WHERE sa.child_organization_id = o.id) AS is_sub_account
       FROM organizations o LEFT JOIN partners p ON p.id = o.referred_by_partner_id
       WHERE o.id = $1 FOR UPDATE OF o`,
      [orgId]
    );
    const org = orgRes.rows[0];
    if (!org || !org.partner_id) {
      await client.query('ROLLBACK');
      return { created: false, reason: 'not_referred' };
    }
    // web-60: una subcuenta nunca genera comisión por sí misma (paga la madre)
    if (org.is_sub_account) {
      await client.query('ROLLBACK');
      return { created: false, reason: 'sub_account' };
    }
    const listPrice = facts.plan && facts.interval ? partnerListPrice(facts.plan, facts.interval) : null;
    if (listPrice === null) {
      console.warn(`[partners] Invoice ${facts.invoiceId} has no known plan/interval (${facts.plan}/${facts.interval}); no commission`);
      await client.query('ROLLBACK');
      return { created: false, reason: 'unknown_price' };
    }

    const terms = partnerTerms({
      commissionPercent: org.commission_percent === null ? null : Number(org.commission_percent),
      commissionInvoices: org.commission_invoices,
    });
    const n = await invoiceOrdinal(client, orgId, facts.invoiceId);
    const until = holdUntil(now);
    let commission = false;
    let bonus = false;

    if (n <= terms.invoices) {
      const res = await client.query(
        `INSERT INTO partner_commissions
           (partner_id, organization_id, organization_name, kind, stripe_invoice_id, invoice_number, plan, billing_interval,
            list_price_usd, percent, amount_usd, status, hold_until, created_at, updated_at)
         VALUES ($1, $2, $3, 'commission', $4, $5, $6, $7, $8, $9, $10, 'pending', $11, $12, $12)
         ON CONFLICT DO NOTHING`,
        [org.partner_id, orgId, org.name, facts.invoiceId, n, facts.plan, facts.interval, listPrice, terms.percent,
          commissionAmount(listPrice, terms.percent), until.toISOString(), now.toISOString()]
      );
      commission = (res.rowCount ?? 0) > 0;
    }

    // Bono: la factura número `bonusOnInvoice`, pagada a precio completo (sin cupón ni descuento y sin cobrar menos que la lista)
    const fullPrice = !facts.discounted && facts.amountPaidCents >= Math.round(listPrice * 100);
    if (n === terms.bonusOnInvoice && fullPrice) {
      const res = await client.query(
        `INSERT INTO partner_commissions
           (partner_id, organization_id, organization_name, kind, stripe_invoice_id, invoice_number, plan, billing_interval,
            list_price_usd, percent, amount_usd, status, hold_until, created_at, updated_at)
         VALUES ($1, $2, $3, 'bonus', $4, $5, $6, $7, $8, NULL, $9, 'pending', $10, $11, $11)
         ON CONFLICT DO NOTHING`,
        [org.partner_id, orgId, org.name, facts.invoiceId, n, facts.plan, facts.interval, listPrice, terms.bonusUsd,
          until.toISOString(), now.toISOString()]
      );
      bonus = (res.rowCount ?? 0) > 0;
    }

    await client.query('COMMIT');
    if (commission || bonus) return { created: true, invoiceNumber: n, commission, bonus };
    return { created: false, reason: n > terms.invoices && n !== terms.bonusOnInvoice ? 'beyond_terms' : 'duplicate' };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export interface RefundOutcome {
  voided: number;
  adjustments: number;
}

/**
 * Reembolso TOTAL de la factura (`charge.refunded` con `charge.refunded === true`):
 * - comisión o bono `pending`/`approved` → `voided` (motivo `refunded`);
 * - comisión `paid` → no se toca; se crea un ajuste negativo `pending` que se descuenta del siguiente pago;
 * - bono `paid` → no se toca (el bono solo se anula si el reembolso llega antes de pagarlo).
 * Idempotente: un ajuste por fila compensada.
 */
export async function recordInvoiceRefund(invoiceId: string, now: Date = new Date()): Promise<RefundOutcome> {
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const voided = await client.query(
      `UPDATE partner_commissions
       SET status = 'voided', void_reason = 'refunded', voided_at = $2, updated_at = $2
       WHERE stripe_invoice_id = $1 AND kind IN ('commission', 'bonus') AND status IN ('pending', 'approved')`,
      [invoiceId, now.toISOString()]
    );
    const adjustments = await client.query(
      `INSERT INTO partner_commissions
         (partner_id, organization_id, organization_name, kind, stripe_invoice_id, adjusts_commission_id, invoice_number,
          plan, billing_interval, list_price_usd, percent, amount_usd, status, hold_until, created_at, updated_at)
       SELECT partner_id, organization_id, organization_name, 'adjustment', stripe_invoice_id, id, invoice_number,
              plan, billing_interval, list_price_usd, percent, -amount_usd, 'pending', $2, $2, $2
       FROM partner_commissions
       WHERE stripe_invoice_id = $1 AND kind = 'commission' AND status = 'paid'
       ON CONFLICT DO NOTHING`,
      [invoiceId, now.toISOString()]
    );
    await client.query('COMMIT');
    return { voided: voided.rowCount ?? 0, adjustments: adjustments.rowCount ?? 0 };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/**
 * web-65: reembolso PARCIAL de una factura con comisión: no toca las comisiones (web-64) y deja una alerta
 * para Admin ("Reembolso parcial en la factura N de {organización}") hasta que la marque "Revisado".
 * Stripe manda en `amount_refunded` el acumulado del cobro: un segundo parcial actualiza el monto y
 * vuelve a abrir la alerta. Sin comisiones en esa factura no hay alerta.
 */
export async function recordPartialRefundAlert(invoiceId: string, chargeId: string, amountRefundedCents: number): Promise<number> {
  const r = await query(
    `INSERT INTO partner_refund_alerts
       (partner_id, organization_id, organization_name, stripe_invoice_id, stripe_charge_id, invoice_number, amount_refunded_usd)
     SELECT c.partner_id, c.organization_id, c.organization_name, c.stripe_invoice_id, $2, c.invoice_number, $3
     FROM partner_commissions c
     WHERE c.stripe_invoice_id = $1 AND c.kind IN ('commission', 'bonus')
     ORDER BY (c.kind = 'commission') DESC
     LIMIT 1
     ON CONFLICT (stripe_charge_id) DO UPDATE
       SET amount_refunded_usd = EXCLUDED.amount_refunded_usd,
           reviewed_at = CASE WHEN partner_refund_alerts.amount_refunded_usd = EXCLUDED.amount_refunded_usd
                              THEN partner_refund_alerts.reviewed_at ELSE NULL END,
           reviewed_by = CASE WHEN partner_refund_alerts.amount_refunded_usd = EXCLUDED.amount_refunded_usd
                              THEN partner_refund_alerts.reviewed_by ELSE NULL END,
           updated_at = NOW()`,
    [invoiceId, chargeId, (amountRefundedCents / 100).toFixed(2)]
  );
  return r.rowCount ?? 0;
}

/**
 * Trabajo diario: `pending` → `approved` cuando se cumplió `hold_until`, solo de partners aprobados
 * (las de un partner suspendido o rechazado esperan a Admin, web-65).
 */
export async function approveDueCommissions(now: Date = new Date()): Promise<number> {
  const res = await query(
    `UPDATE partner_commissions c
     SET status = 'approved', approved_at = $1, updated_at = $1
     FROM partners p
     WHERE p.id = c.partner_id AND p.status = 'approved' AND c.status = 'pending' AND c.hold_until <= $1`,
    [now.toISOString()]
  );
  return res.rowCount ?? 0;
}
