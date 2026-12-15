import Stripe from 'stripe';
import { stripe } from '../config/stripe';
import { env } from '../config/env';
import { query } from '../config/database';
import { redis } from '../config/redis';
import { getIO } from '../config/websocket';
import { createNotification } from './notification.service';
import { subscriptionPausedText } from './notification-texts';
import { emitToFamily, isSubAccount, syncSubAccountsFromParent } from './billing-family.service';
import {
  checkoutSessionParams,
  planForPrice,
  scheduleCancellationTarget,
  subscriptionPlan,
  subscriptionPlanUpdateParams,
  subscriptionSyncActions,
  type PlanName,
  type Interval,
  type PriceMap,
} from './billing-checkout';
import { planInvoiceFacts, recordInvoiceRefund, recordPartialRefundAlert, recordPlanInvoiceCommission } from './partner-commissions.service';
import { orgOwnedByApprovedPartner, toPartnerPlan } from './partner-plan.service';
import { sendGa4Purchase } from './ga4-purchase.service';
import { subscriptionCancelAt } from './billing-checkout';
import { INTERNAL_BILLING_SOURCE, INTERNAL_STRIPE_EVENT, internalStripeEventText } from './internal-account.service';

export { checkoutTrialEnd } from './billing-checkout';

// ── Price ID resolution ───────────────────────────────────────────────────────

type AddonKey = 'messages_500' | 'messages_2000' | 'messages_5000';

function getPriceId(plan: PlanName, interval: Interval): string {
  const key = `STRIPE_PRICE_${plan.toUpperCase()}_${interval.toUpperCase()}` as keyof typeof env;
  return (env[key] as string) ?? '';
}

function getAddonPriceId(addon: AddonKey): string {
  const map: Record<AddonKey, string> = {
    messages_500: env.STRIPE_PRICE_ADDON_500,
    messages_2000: env.STRIPE_PRICE_ADDON_2000,
    messages_5000: env.STRIPE_PRICE_ADDON_5000,
  };
  return map[addon] ?? '';
}

// ── Customer management ───────────────────────────────────────────────────────

export async function createCustomer(
  orgId: string,
  email: string,
  name: string
): Promise<Stripe.Customer> {
  const customer = await stripe.customers.create({
    email,
    name,
    metadata: { orgId },
  });

  await query(
    'UPDATE organizations SET stripe_customer_id = $1, updated_at = NOW() WHERE id = $2',
    [customer.id, orgId]
  );

  return customer;
}

export async function getOrCreateCustomer(
  orgId: string,
  email: string,
  name: string
): Promise<string> {
  const result = await query<{ stripe_customer_id: string | null }>(
    'SELECT stripe_customer_id FROM organizations WHERE id = $1',
    [orgId]
  );
  const existing = result.rows[0]?.stripe_customer_id;
  if (existing) return existing;

  const customer = await createCustomer(orgId, email, name);
  return customer.id;
}

export async function updateCustomerEmail(
  customerId: string,
  email: string
): Promise<void> {
  await stripe.customers.update(customerId, { email });
}

// ── Checkout & portal ─────────────────────────────────────────────────────────

export async function createCheckoutSession(params: {
  orgId: string;
  customerId: string;
  priceId: string;
  plan: PlanName;
  interval: Interval;
  successUrl: string;
  cancelUrl: string;
  trialEnd?: number | null;
}): Promise<Stripe.Checkout.Session> {
  return stripe.checkout.sessions.create(checkoutSessionParams(params));
}

export async function createPortalSession(
  customerId: string,
  returnUrl: string
): Promise<Stripe.BillingPortal.Session> {
  return stripe.billingPortal.sessions.create({
    customer: customerId,
    return_url: returnUrl,
  });
}

// ── Subscription management ───────────────────────────────────────────────────

export async function getSubscription(
  subscriptionId: string
): Promise<Stripe.Subscription> {
  return stripe.subscriptions.retrieve(subscriptionId);
}

export async function cancelSubscription(
  subscriptionId: string
): Promise<Stripe.Subscription> {
  return stripe.subscriptions.update(subscriptionId, {
    cancel_at_period_end: true,
  });
}

export async function updateSubscriptionPlan(
  subscriptionId: string,
  itemId: string,
  newPriceId: string,
  plan: PlanName,
  interval: Interval
): Promise<Stripe.Subscription> {
  return stripe.subscriptions.update(
    subscriptionId,
    subscriptionPlanUpdateParams(itemId, newPriceId, plan, interval)
  );
}

// ── Add-on payments ───────────────────────────────────────────────────────────

export async function createAddOnCheckout(params: {
  customerId: string;
  addon: AddonKey;
  orgId: string;
  successUrl: string;
  cancelUrl: string;
}): Promise<Stripe.Checkout.Session> {
  const priceId = getAddonPriceId(params.addon);
  if (!priceId || priceId === 'price_placeholder') {
    throw new Error(
      'Add-on price ID not configured. Run: npm run stripe:seed --workspace=apps/api'
    );
  }

  const addonMessages: Record<AddonKey, number> = {
    messages_500: 500,
    messages_2000: 2000,
    messages_5000: 5000,
  };

  return stripe.checkout.sessions.create({
    customer: params.customerId,
    mode: 'payment',
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: params.successUrl,
    cancel_url: params.cancelUrl,
    metadata: {
      orgId: params.orgId,
      type: 'addon',
      addon: params.addon,
      messageCount: String(addonMessages[params.addon]),
    },
  });
}

// ── Invoice history ───────────────────────────────────────────────────────────

export async function getInvoices(
  customerId: string,
  limit = 20
): Promise<Stripe.Invoice[]> {
  const invoices = await stripe.invoices.list({
    customer: customerId,
    limit,
    expand: ['data.subscription'],
  });
  return invoices.data;
}

// ── Price resolution (for frontend) ──────────────────────────────────────────

export function getPricesForPlan(plan: PlanName): {
  monthly: string;
  quarterly: string;
  yearly: string;
} {
  return {
    monthly: getPriceId(plan, 'monthly'),
    quarterly: getPriceId(plan, 'quarterly'),
    yearly: getPriceId(plan, 'yearly'),
  };
}

/** web-87: todos los precios configurados, para saber el plan de una suscripción por su precio. */
export function getPriceMap(): PriceMap {
  return {
    solo: getPricesForPlan('solo'),
    starter: getPricesForPlan('starter'),
    pro: getPricesForPlan('pro'),
    enterprise: getPricesForPlan('enterprise'),
  };
}

export function getAddonPrices(): {
  messages_500: string;
  messages_2000: string;
  messages_5000: string;
} {
  return {
    messages_500: env.STRIPE_PRICE_ADDON_500,
    messages_2000: env.STRIPE_PRICE_ADDON_2000,
    messages_5000: env.STRIPE_PRICE_ADDON_5000,
  };
}

// ── Webhook helpers ───────────────────────────────────────────────────────────

export function constructWebhookEvent(
  payload: Buffer,
  signature: string
): Stripe.Event {
  return stripe.webhooks.constructEvent(
    payload,
    signature,
    env.STRIPE_WEBHOOK_SECRET
  );
}

export async function saveBillingEvent(
  orgId: string,
  stripeEventId: string,
  eventType: string,
  amount: number | null,
  metadata: Record<string, unknown>
): Promise<boolean> {
  try {
    await query(
      `INSERT INTO billing_events (organization_id, stripe_event_id, event_type, amount, metadata, created_at)
       VALUES ($1, $2, $3, $4, $5, NOW())
       ON CONFLICT (stripe_event_id) DO NOTHING`,
      [orgId, stripeEventId, eventType, amount, JSON.stringify(metadata)]
    );
    return true;
  } catch {
    return false;
  }
}

export async function updateOrgSubscription(params: {
  orgId: string;
  plan: string;
  subscriptionId: string;
  status: string;
  periodStart: Date | null;
  periodEnd: Date | null;
  /** web-77: fin de una cancelación programada; `null` = sin cancelar (o reactivada). Sin el campo no se toca. */
  cancelAt?: Date | null;
}): Promise<void> {
  // Only a healthy status means the org actually has a working, paid relationship with us again —
  // 'past_due' / 'unpaid' / 'incomplete' / 'incomplete_expired' / 'paused' must NOT clear suspension,
  // or a subscription.updated webhook for a still-broken subscription could un-suspend an org that
  // should stay blocked.
  const HEALTHY_STATUSES = new Set(['active', 'trialing']);
  const clearsSuspension = HEALTHY_STATUSES.has(params.status);

  await query(
    `UPDATE organizations
     SET plan = $1,
         stripe_subscription_id = $2,
         subscription_status = $3,
         current_period_start = $4,
         current_period_end = $5,
         is_suspended = CASE WHEN $7 THEN false ELSE is_suspended END,
         trial_ends_at = CASE WHEN $7 THEN NULL ELSE trial_ends_at END,
         -- web-65: el plan pagado reemplaza al interno partner
         plan_before_partner = NULL,
         cancel_at = CASE WHEN $8 THEN $9::timestamptz ELSE cancel_at END,
         updated_at = NOW()
     WHERE id = $6`,
    [
      params.plan,
      params.subscriptionId,
      params.status,
      params.periodStart?.toISOString() ?? null,
      params.periodEnd?.toISOString() ?? null,
      params.orgId,
      clearsSuspension,
      params.cancelAt !== undefined,
      params.cancelAt?.toISOString() ?? null,
    ]
  );
  // web-60: las subcuentas reflejan el plan y el estado de la madre
  const childIds = await syncSubAccountsFromParent(params.orgId);
  if (clearsSuspension) {
    await emitToFamily(params.orgId, 'org:reactivated', {}, childIds);
  }
}

/**
 * Suspends the org on subscription cancellation. Unlike the old "downgrade to free" behavior,
 * `plan` is left untouched — there is no free tier to fall back to, and preserving `plan` is what
 * lets a later resubscribe (via updateOrgSubscription) restore exactly what the org was paying for.
 */
export async function suspendOrgOnCancellation(orgId: string): Promise<void> {
  await query(
    `UPDATE organizations
     SET stripe_subscription_id = NULL,
         subscription_status = 'canceled',
         current_period_start = NULL,
         current_period_end = NULL,
         cancel_at = NULL,
         is_suspended = true,
         updated_at = NOW()
     WHERE id = $1`,
    [orgId]
  );
  // web-60: la suspensión de la madre llega a sus subcuentas
  await syncSubAccountsFromParent(orgId);
}

/**
 * web-60: una subcuenta no paga (no tiene `stripe_customer_id` ni metadata propia). Si un evento la
 * nombra igual, se registra en el log y se ignora.
 */
async function ignoredForSubAccount(orgId: string, event: Stripe.Event): Promise<boolean> {
  if (!(await isSubAccount(orgId))) return false;
  console.warn(`[webhook] Event ${event.id} (${event.type}) names sub-account ${orgId} — ignored (the parent pays)`);
  return true;
}

/**
 * web-88: una organización interna (sin cobro) no cambia por un evento de suscripción de Stripe (p. ej.
 * alguien pagó por error): el evento se registra como `internal_account_stripe_event` (con el tipo de
 * Stripe en la metadata, fuera del MRR reconstruido) y se avisa a los superadmin. Devuelve true si la
 * organización es interna (el llamador no hace nada más).
 */
export async function ignoredForInternalOrg(
  orgId: string,
  event: Stripe.Event,
  amount: number | null,
  metadata: Record<string, unknown> = {}
): Promise<boolean> {
  const org = (await query<{ name: string; billing_source: string }>(
    'SELECT name, billing_source FROM organizations WHERE id = $1', [orgId]
  )).rows[0];
  if (!org || org.billing_source !== INTERNAL_BILLING_SOURCE) return false;
  console.warn(`[webhook] Event ${event.id} (${event.type}) names internal org ${orgId} — recorded, plan unchanged`);
  await saveBillingEvent(orgId, event.id, INTERNAL_STRIPE_EVENT, amount, { stripeEventType: event.type, ...metadata });
  await notifySuperAdminsOfInternalEvent(orgId, org.name, event).catch((err: unknown) =>
    console.error(`[webhook] Could not notify super admins of ${event.id}:`, err instanceof Error ? err.message : err)
  );
  return true;
}

async function notifySuperAdminsOfInternalEvent(orgId: string, orgName: string, event: Stripe.Event): Promise<void> {
  const admins = await query<{ id: string; organization_id: string | null }>(
    'SELECT id, organization_id FROM users WHERE is_super_admin = true'
  );
  const text = internalStripeEventText(orgName, event.type, event.id);
  for (const a of admins.rows) {
    if (!a.organization_id) continue;
    await createNotification({
      userId: a.id,
      organizationId: a.organization_id,
      type: 'internal_account_stripe_event',
      ...text,
      data: { organizationId: orgId, stripeEventId: event.id, stripeEventType: event.type },
    });
  }
}

/**
 * web-64: la factura de un cobro. Desde la API 2025-03-31 el Charge ya no trae `invoice`; se busca por
 * el PaymentIntent en InvoicePayments. Null si el cobro no es de una factura (p. ej. un paquete).
 */
async function invoiceIdForPaymentIntent(paymentIntentId: string): Promise<string | null> {
  const list = await stripe.invoicePayments.list({ payment: { type: 'payment_intent', payment_intent: paymentIntentId }, limit: 1 });
  const inv = list.data[0]?.invoice;
  if (!inv) return null;
  return typeof inv === 'string' ? inv : inv.id ?? null;
}

/** Lo que `syncOrgFromSubscription` usa de Stripe (simulable en las pruebas). */
export interface SyncStripeClient {
  subscriptions: { update(id: string, params: Stripe.SubscriptionUpdateParams): Promise<Stripe.Subscription> };
  subscriptionSchedules: { release(id: string): Promise<Stripe.SubscriptionSchedule> };
}

/**
 * web-87: la organización con el plan VIGENTE de la suscripción. El plan y el ciclo salen del precio
 * (`subscriptionPlan`), no de la metadata: una subida pendiente de pago no cambia los ítems, así que el plan
 * de la base no cambia hasta que el pago se complete. Después:
 * - si la metadata quedó vieja (la subida no la lleva), se actualiza (sin esperar: un error solo se registra);
 * - con una cancelación programada, un cambio a un plan inferior programado se suelta: la cancelación gana.
 */
export async function syncOrgFromSubscription(
  client: SyncStripeClient,
  orgId: string,
  sub: Stripe.Subscription,
  prices: PriceMap
): Promise<{ plan: string; interval: string | null }> {
  const current = subscriptionPlan(sub, prices);
  const plan = current?.plan ?? sub.metadata?.['plan'] ?? 'starter';
  const interval = current?.interval ?? sub.metadata?.['interval'] ?? null;
  const item = sub.items.data[0];
  const periodStartTs = item?.current_period_start ?? sub.billing_cycle_anchor;
  const periodEndTs = item?.current_period_end;
  await updateOrgSubscription({
    orgId, plan, subscriptionId: sub.id, status: sub.status,
    periodStart: new Date(periodStartTs * 1000),
    periodEnd: periodEndTs ? new Date(periodEndTs * 1000) : null,
    // web-77: cancelación programada (o null si se reactivó)
    cancelAt: subscriptionCancelAt(sub),
  });

  const actions = subscriptionSyncActions(sub, prices);
  if (actions.metadata) {
    await client.subscriptions.update(sub.id, { metadata: actions.metadata }).catch((err: unknown) =>
      console.error(`[webhook] Could not update metadata of ${sub.id}:`, err instanceof Error ? err.message : err)
    );
  }
  if (actions.releaseScheduleId) {
    const id = actions.releaseScheduleId;
    await client.subscriptionSchedules.release(id).catch((err: unknown) =>
      console.error(`[webhook] Could not release schedule ${id} of canceled ${sub.id}:`, err instanceof Error ? err.message : err)
    );
  }
  return { plan, interval };
}

// ── Webhook event processing ──────────────────────────────────────────────────

export async function handleWebhookEvent(event: Stripe.Event): Promise<void> {
  // Idempotency: skip events already recorded
  const existing = await query<{ id: string }>(
    'SELECT id FROM billing_events WHERE stripe_event_id = $1',
    [event.id]
  );
  if (existing.rows.length > 0) {
    console.log(`[webhook] Event ${event.id} already processed, skipping`);
    return;
  }

  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object as Stripe.Checkout.Session;
      const orgId = session.metadata?.['orgId'];
      const type = session.metadata?.['type'];
      if (!orgId) return;
      if (await ignoredForSubAccount(orgId, event)) return;

      if (type === 'addon') {
        const addonStr = session.metadata?.['addon'];
        const messageCount = parseInt(session.metadata?.['messageCount'] ?? '0', 10);
        if (addonStr && messageCount > 0) {
          const now = new Date();
          const yearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
          const addonKey = `usage:${orgId}:${yearMonth}:addon_messages`;
          await redis.incrby(addonKey, messageCount);
          await redis.expire(addonKey, 45 * 24 * 60 * 60);
          console.log(`[webhook] Added ${messageCount} addon messages for org ${orgId}`);
          // web-60: los extra de la madre sirven para toda la familia
          await emitToFamily(orgId, 'billing:addon_applied', { addon: addonStr, messageCount });
        }
        await saveBillingEvent(orgId, event.id, event.type, session.amount_total,
          { addon: addonStr, sessionId: session.id });
        return;
      }

      if (type === 'subscription') {
        if (await ignoredForInternalOrg(orgId, event, session.amount_total, { sessionId: session.id, plan: session.metadata?.['plan'] ?? null })) return;
        const plan = session.metadata?.['plan'] ?? 'starter';
        const interval = session.metadata?.['interval'] ?? 'monthly';
        const subscriptionId = typeof session.subscription === 'string'
          ? session.subscription
          : session.subscription?.id;

        if (subscriptionId) {
          try {
            const sub = await getSubscription(subscriptionId);
            const item = sub.items.data[0];
            const periodStartTs = item?.current_period_start ?? sub.billing_cycle_anchor;
            const periodEndTs = item?.current_period_end;
            await updateOrgSubscription({
              orgId, plan, subscriptionId,
              status: sub.status,
              periodStart: new Date(periodStartTs * 1000),
              periodEnd: periodEndTs ? new Date(periodEndTs * 1000) : null,
              cancelAt: subscriptionCancelAt(sub),
            });
            console.log(`[webhook] Subscription created: org=${orgId} plan=${plan}`);
            await emitToFamily(orgId, 'billing:subscription_updated', { plan, status: sub.status });
          } catch (err) {
            console.error('[webhook] Error fetching subscription:', err);
          }
        }
        await saveBillingEvent(orgId, event.id, event.type, session.amount_total,
          { plan, interval, sessionId: session.id });
      }
      break;
    }

    case 'customer.subscription.updated': {
      const sub = event.data.object as Stripe.Subscription;
      const orgId = sub.metadata?.['orgId'];
      if (!orgId) return;
      if (await ignoredForSubAccount(orgId, event)) return;
      if (await ignoredForInternalOrg(orgId, event, null, { status: sub.status, subscriptionId: sub.id })) return;
      const synced = await syncOrgFromSubscription(stripe, orgId, sub, getPriceMap());
      await saveBillingEvent(orgId, event.id, event.type, null, { plan: synced.plan, interval: synced.interval, status: sub.status });
      await emitToFamily(orgId, 'billing:subscription_updated', { plan: synced.plan, status: sub.status });
      break;
    }

    case 'subscription_schedule.updated': {
      // web-87: cancelación (portal) con un cambio a un plan inferior programado: la cancelación gana
      const schedule = event.data.object as Stripe.SubscriptionSchedule;
      const subId = scheduleCancellationTarget(schedule);
      if (!subId) break;
      await stripe.subscriptionSchedules.release(schedule.id);
      const sub = await stripe.subscriptions.update(subId, { cancel_at_period_end: true });
      const orgId = sub.metadata?.['orgId'];
      if (orgId) {
        await saveBillingEvent(orgId, event.id, event.type, null, { scheduleId: schedule.id, cancelAtPeriodEnd: true, releasedScheduledChange: true });
      }
      console.log(`[webhook] Schedule ${schedule.id} canceling ${subId}: released, cancel_at_period_end set`);
      break;
    }

    case 'customer.subscription.deleted': {
      const sub = event.data.object as Stripe.Subscription;
      const orgId = sub.metadata?.['orgId'];
      if (!orgId) return;
      if (await ignoredForSubAccount(orgId, event)) return;
      if (await ignoredForInternalOrg(orgId, event, null, { status: sub.status, subscriptionId: sub.id })) return;
      // web-65: si el dueño es socio aprobado, vuelve al plan interno `partner` (activa, sin cobro)
      if (await orgOwnedByApprovedPartner(orgId)) {
        await query(
          `UPDATE organizations SET stripe_subscription_id = NULL, current_period_start = NULL, current_period_end = NULL,
             updated_at = NOW() WHERE id = $1`,
          [orgId]
        );
        await toPartnerPlan(orgId);
        await saveBillingEvent(orgId, event.id, event.type, null, { reason: 'subscription_deleted', toPartnerPlan: true });
        console.log(`[webhook] Subscription deleted — org ${orgId} back to the partner plan`);
        await emitToFamily(orgId, 'billing:subscription_updated', { status: 'canceled' });
        break;
      }
      await suspendOrgOnCancellation(orgId);
      await saveBillingEvent(orgId, event.id, event.type, null, { reason: 'subscription_deleted' });
      console.log(`[webhook] Subscription deleted — org ${orgId} suspended`);
      await emitToFamily(orgId, 'billing:subscription_updated', { status: 'canceled' });
      await emitToFamily(orgId, 'org:suspended', { reason: 'subscription_cancelled' });
      try {
        await createNotification({
          organizationId: orgId,
          type: 'org_suspended',
          ...subscriptionPausedText('en', 'subscription_cancelled'),
          localized: (lang) => subscriptionPausedText(lang, 'subscription_cancelled'),
          data: { reason: 'subscription_cancelled' },
          sendEmail: true,
        });
      } catch (err) {
        console.error(`[webhook] Failed to notify org ${orgId} of suspension:`, err);
      }
      break;
    }

    case 'invoice.payment_succeeded': {
      const invoice = event.data.object as Stripe.Invoice;
      const customerId = typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id;
      if (!customerId) return;
      const orgResult = await query<{ id: string }>(
        'SELECT id FROM organizations WHERE stripe_customer_id = $1', [customerId]
      );
      const orgId = orgResult.rows[0]?.id;
      if (!orgId) return;
      // web-64: comisión del socio (si la organización tiene uno). Va antes del billing_event (el número
      // de factura se calcula con las anteriores). Un error aquí no cambia lo que ya hacía el evento.
      // web-87: el plan y ciclo de un cambio que reinicia el ciclo salen del precio de la línea
      const prices = getPriceMap();
      const facts = planInvoiceFacts(invoice, (priceId) => planForPrice(priceId, prices));
      try {
        const commission = await recordPlanInvoiceCommission(orgId, facts);
        // web-88: un pago de una cuenta interna (por error): se registra como siempre, sin comisión, y se avisa
        if (!commission.created && commission.reason === 'internal_account') {
          const name = (await query<{ name: string }>('SELECT name FROM organizations WHERE id = $1', [orgId])).rows[0]?.name ?? orgId;
          await notifySuperAdminsOfInternalEvent(orgId, name, event).catch(() => undefined);
        }
      } catch (err) {
        console.error(`[webhook] Partner commission failed for invoice ${invoice.id}:`, err);
      }
      await saveBillingEvent(orgId, event.id, event.type, invoice.amount_paid,
        { invoiceId: invoice.id, invoiceNumber: invoice.number, billingReason: facts.billingReason, planInvoice: facts.countsAsPlanInvoice, ...(facts.cycleChange ? { cycleChange: true, interval: facts.interval } : {}) });
      // web-73: `purchase` en GA4 (Measurement Protocol). Sin esperar: nunca demora ni hace fallar el webhook
      void sendGa4Purchase(invoice, orgId);
      break;
    }

    case 'charge.refunded': {
      // web-64: solo el reembolso TOTAL anula la comisión de la factura (un parcial queda en el log para Admin)
      const charge = event.data.object as Stripe.Charge;
      const customerId = typeof charge.customer === 'string' ? charge.customer : charge.customer?.id;
      if (!customerId) return;
      const orgResult = await query<{ id: string }>(
        'SELECT id FROM organizations WHERE stripe_customer_id = $1', [customerId]
      );
      const orgId = orgResult.rows[0]?.id;
      if (!orgId) return;
      const paymentIntentId = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id;
      const invoiceId = paymentIntentId ? await invoiceIdForPaymentIntent(paymentIntentId) : null;
      if (invoiceId && charge.refunded) {
        const outcome = await recordInvoiceRefund(invoiceId);
        console.log(`[webhook] Refund of invoice ${invoiceId}: ${outcome.voided} voided, ${outcome.adjustments} adjustment(s)`);
      } else if (invoiceId) {
        console.warn(`[webhook] Partial refund on invoice ${invoiceId} (charge ${charge.id}): partner commissions unchanged`);
        // web-65: alerta para Admin (ficha del socio y corte de pagos) hasta que la marque "Revisado"
        await recordPartialRefundAlert(invoiceId, charge.id, charge.amount_refunded).catch((err) =>
          console.error('[webhook] Failed to record partial refund alert:', (err as Error).message)
        );
      }
      await saveBillingEvent(orgId, event.id, event.type, charge.amount_refunded,
        { chargeId: charge.id, invoiceId, fullRefund: charge.refunded });
      break;
    }

    case 'invoice.payment_failed': {
      const invoice = event.data.object as Stripe.Invoice;
      const customerId = typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id;
      if (!customerId) return;
      const orgResult = await query<{ id: string }>(
        'SELECT id FROM organizations WHERE stripe_customer_id = $1', [customerId]
      );
      const orgId = orgResult.rows[0]?.id;
      if (!orgId) return;
      // web-88: una cuenta interna nunca queda en "Pago vencido"
      if (await ignoredForInternalOrg(orgId, event, invoice.amount_due, { invoiceId: invoice.id })) return;
      // web-87: la factura de una subida de plan (`subscription_update`, actualización pendiente) que no se
      // pagó no cambia nada: la suscripción sigue al día con su plan actual. Solo se registra.
      if (invoice.billing_reason === 'subscription_update') {
        await saveBillingEvent(orgId, event.id, event.type, invoice.amount_due, { invoiceId: invoice.id, billingReason: invoice.billing_reason });
        break;
      }
      await query(
        'UPDATE organizations SET subscription_status = $1, updated_at = NOW() WHERE id = $2',
        ['past_due', orgId]
      );
      await syncSubAccountsFromParent(orgId);
      await saveBillingEvent(orgId, event.id, event.type, invoice.amount_due, { invoiceId: invoice.id });
      try { getIO().to(`org:${orgId}`).emit('billing:payment_failed', { message: 'Your payment failed. Please update your payment method.' }); } catch { /* ignore */ }
      break;
    }

    default:
      console.log(`[webhook] Unhandled event type: ${event.type}`);
  }
}
