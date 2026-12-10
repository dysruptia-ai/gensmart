/**
 * POST /api/billing/create-checkout logic, kept free of config imports so it can be tested with a
 * simulated Stripe client (billing-checkout.test.ts).
 *
 * Paying during the GenSmart trial: the card is saved in Checkout and the subscription starts the
 * same day, but the first charge is deferred to the day the trial ends (subscription_data.trial_end).
 * Stripe requires trial_end ≥ 48 h in the future; with less time left, Checkout charges at once.
 *
 * web-66b: promotion codes. Checkout always let the customer type a code (`allow_promotion_codes`), also
 * with trial_end. A code from the site (`?promo=`, saved on the organization at signup) is checked against
 * Stripe (`promotionCodes.list`, active only) and pre-applied with `discounts`; Stripe does not accept both
 * fields at once, so `allow_promotion_codes` is left out then. An unknown, inactive or rejected code never
 * breaks the checkout: it goes on without the discount.
 */
import type Stripe from 'stripe';
import { TRIAL_DEFERRED_CHARGE_MIN_HOURS } from '@gensmart/shared';

export type PlanName = 'solo' | 'starter' | 'pro' | 'enterprise';
export type Interval = 'monthly' | 'quarterly' | 'yearly';

/** Unix seconds of trialEndsAt when at least TRIAL_DEFERRED_CHARGE_MIN_HOURS remain; otherwise null. */
export function checkoutTrialEnd(trialEndsAt: Date | null, now: Date): number | null {
  if (!trialEndsAt || isNaN(trialEndsAt.getTime())) return null;
  const minMs = TRIAL_DEFERRED_CHARGE_MIN_HOURS * 60 * 60 * 1000;
  if (trialEndsAt.getTime() - now.getTime() < minMs) return null;
  return Math.floor(trialEndsAt.getTime() / 1000);
}

/**
 * web-76: `trial=1` si Checkout difiere el cobro (lleva `trial_end`), `trial=0` si cobra de inmediato.
 * Solo se agrega al final: la ruta y los demás parámetros (`success=1`, `session_id={CHECKOUT_SESSION_ID}`…)
 * quedan tal cual (sin `URL`, que codificaría las llaves que Stripe reemplaza).
 */
export function withTrialFlag(successUrl: string, trial: boolean): string {
  const hashAt = successUrl.indexOf('#');
  const path = hashAt === -1 ? successUrl : successUrl.slice(0, hashAt);
  const hash = hashAt === -1 ? '' : successUrl.slice(hashAt);
  const sep = path.includes('?') ? (path.endsWith('?') || path.endsWith('&') ? '' : '&') : '?';
  return `${path}${sep}trial=${trial ? 1 : 0}${hash}`;
}

export function checkoutSessionParams(params: {
  orgId: string;
  customerId: string;
  priceId: string;
  plan: PlanName;
  interval: Interval;
  successUrl: string;
  cancelUrl: string;
  trialEnd?: number | null;
  /** web-66b: Stripe promotion code id (promo_…) already checked; null = the customer may type one. */
  promotionCodeId?: string | null;
}): Stripe.Checkout.SessionCreateParams {
  return {
    customer: params.customerId,
    mode: 'subscription',
    line_items: [{ price: params.priceId, quantity: 1 }],
    success_url: withTrialFlag(params.successUrl, Boolean(params.trialEnd)),
    cancel_url: params.cancelUrl,
    ...(params.promotionCodeId
      ? { discounts: [{ promotion_code: params.promotionCodeId }] }
      : { allow_promotion_codes: true }),
    billing_address_collection: 'auto',
    metadata: {
      orgId: params.orgId,
      plan: params.plan,
      interval: params.interval,
      type: 'subscription',
    },
    subscription_data: {
      metadata: {
        orgId: params.orgId,
        plan: params.plan,
        interval: params.interval,
      },
      ...(params.trialEnd ? { trial_end: params.trialEnd } : {}),
    },
  };
}

/**
 * customer.subscription.updated reads the plan from the subscription metadata, so a plan change
 * must update metadata.plan/interval along with the price.
 */
export function subscriptionPlanUpdateParams(
  itemId: string,
  newPriceId: string,
  plan: PlanName,
  interval: Interval
): Stripe.SubscriptionUpdateParams {
  return {
    items: [{ id: itemId, price: newPriceId }],
    proration_behavior: 'create_prorations',
    metadata: { plan, interval },
  };
}

/** The slice of the Stripe client create-checkout uses (real client or a test double). */
export interface CheckoutStripeClient {
  subscriptions: {
    retrieve(id: string): Promise<Stripe.Subscription>;
    update(id: string, params: Stripe.SubscriptionUpdateParams): Promise<Stripe.Subscription>;
  };
  checkout: {
    sessions: {
      create(params: Stripe.Checkout.SessionCreateParams): Promise<Stripe.Checkout.Session>;
    };
  };
  promotionCodes: {
    list(params: Stripe.PromotionCodeListParams): Promise<{ data: Stripe.PromotionCode[] }>;
  };
}

/** web-66b: the id of an ACTIVE Stripe promotion code with exactly this code, or null (also on any Stripe error). */
export async function findActivePromotionCode(stripe: CheckoutStripeClient, code: string | null): Promise<string | null> {
  if (!code) return null;
  try {
    const { data } = await stripe.promotionCodes.list({ code, active: true, limit: 1 });
    const found = data[0];
    return found && found.active ? found.id : null;
  } catch (err) {
    console.warn('[billing] promotion code lookup failed, checkout goes on without it:', err instanceof Error ? err.message : 'unknown');
    return null;
  }
}

/**
 * web-66b: the code to try at checkout: the one sent with this checkout (`?promo=` on Billing) or, if none,
 * the one saved on the organization while it has not expired. Both must be the configured code
 * (`acceptPromoCode`).
 */
export function checkoutPromoCandidate(
  fromRequest: string | null | undefined,
  saved: { code: string | null; expiresAt: Date | string | null },
  accept: (raw: string | null | undefined) => string | null,
  now: Date
): string | null {
  const direct = accept(fromRequest);
  if (direct) return direct;
  if (!saved.code || saved.expiresAt === null) return null;
  const exp = new Date(saved.expiresAt);
  if (isNaN(exp.getTime()) || exp.getTime() <= now.getTime()) return null;
  return accept(saved.code);
}

export type CreateCheckoutResult =
  | { kind: 'updated'; subscription: Stripe.Subscription }
  | { kind: 'checkout'; url: string | null };

export async function runCreateCheckout(
  stripe: CheckoutStripeClient,
  input: {
    orgId: string;
    org: { stripe_subscription_id: string | null; trial_ends_at: Date | string | null };
    plan: PlanName;
    interval: Interval;
    priceId: string;
    successUrl: string;
    cancelUrl: string;
    getCustomerId: () => Promise<string>;
    now: Date;
    /** web-66b: promotion code to pre-apply (already accepted by `checkoutPromoCandidate`), or null. */
    promoCode?: string | null;
  }
): Promise<CreateCheckoutResult> {
  // Existing subscription → change its price and metadata (no new checkout). The same plan is allowed.
  if (input.org.stripe_subscription_id) {
    const subscription = await stripe.subscriptions.retrieve(input.org.stripe_subscription_id);
    const itemId = subscription.items.data[0]?.id;
    if (itemId) {
      const updated = await stripe.subscriptions.update(
        input.org.stripe_subscription_id,
        subscriptionPlanUpdateParams(itemId, input.priceId, input.plan, input.interval)
      );
      return { kind: 'updated', subscription: updated };
    }
  }

  const customerId = await input.getCustomerId();
  // Only an org without a subscription is on the GenSmart (DB-only) trial.
  const trialEndsAt = input.org.trial_ends_at === null ? null : new Date(input.org.trial_ends_at);
  const trialEnd = input.org.stripe_subscription_id ? null : checkoutTrialEnd(trialEndsAt, input.now);

  const base = {
    orgId: input.orgId,
    customerId,
    priceId: input.priceId,
    plan: input.plan,
    interval: input.interval,
    successUrl: input.successUrl,
    cancelUrl: input.cancelUrl,
    trialEnd,
  };
  const promotionCodeId = await findActivePromotionCode(stripe, input.promoCode ?? null);
  if (promotionCodeId) {
    try {
      const session = await stripe.checkout.sessions.create(checkoutSessionParams({ ...base, promotionCodeId }));
      return { kind: 'checkout', url: session.url };
    } catch (err) {
      // Stripe can still reject the code for this customer or price (restrictions): go on without it
      console.warn('[billing] checkout with promotion code rejected, retrying without it:', err instanceof Error ? err.message : 'unknown');
    }
  }
  const session = await stripe.checkout.sessions.create(checkoutSessionParams(base));
  return { kind: 'checkout', url: session.url };
}

// ── GET /api/billing/invoices (web-57) ─────────────────────────────────────

/** Lo único que la ruta usa del cliente de Stripe para listar facturas (simulable en las pruebas). */
export interface InvoicesStripeClient {
  invoices: {
    list: (params: Stripe.InvoiceListParams) => Promise<{ data: Stripe.Invoice[] }>;
  };
}

export interface InvoiceResponse {
  id: string | undefined;
  number: string | null;
  /** Lo pagado (centavos). Una factura abierta lo trae en 0: para esa, `amountDue`. */
  amount: number;
  /** Lo que se debe o se cobró (centavos), aditivo en web-57. */
  amountDue: number;
  currency: string;
  status: Stripe.Invoice.Status | null;
  description: string | null;
  created: number;
  periodStart: number;
  periodEnd: number;
  pdfUrl: string | null | undefined;
  hostedUrl: string | null | undefined;
}

export function invoiceResponse(inv: Stripe.Invoice): InvoiceResponse {
  return {
    id: inv.id,
    number: inv.number,
    amount: inv.amount_paid,
    amountDue: inv.amount_due,
    currency: inv.currency,
    status: inv.status,
    description: inv.description,
    created: inv.created,
    periodStart: inv.period_start,
    periodEnd: inv.period_end,
    pdfUrl: inv.invoice_pdf,
    hostedUrl: inv.hosted_invoice_url,
  };
}

/** Las últimas facturas del cliente, en la forma que devuelve la API. */
export async function listInvoices(client: InvoicesStripeClient, customerId: string, limit = 20): Promise<InvoiceResponse[]> {
  const result = await client.invoices.list({ customer: customerId, limit, expand: ['data.subscription'] });
  return result.data.map(invoiceResponse);
}

/**
 * web-73: lo que Plan y facturación necesita de la suscripción de Stripe.
 * - `cancelAtPeriodEnd`: hay una cancelación programada. El portal puede programarla con
 *   `cancel_at_period_end` o con `cancel_at` (fecha): cuenta cualquiera de los dos.
 * - `cancelAt`: la fecha que muestra Stripe ("Se cancela el…"): `cancel_at`, o el fin del periodo
 *   (en la prueba, `trial_end`).
 * - `firstChargeAt`: pagó durante la prueba de GenSmart (`trialing`): el primer cobro, `trial_end`.
 * Reactivar en Stripe quita las dos marcas: vuelve el texto del primer cobro.
 */
export function subscriptionBillingView(sub: Pick<Stripe.Subscription, 'status' | 'trial_end' | 'cancel_at' | 'cancel_at_period_end' | 'items'>): {
  cancelAtPeriodEnd: boolean;
  cancelAt: string | null;
  firstChargeAt: string | null;
} {
  const iso = (ts: number | null | undefined) => (ts ? new Date(ts * 1000).toISOString() : null);
  const firstChargeAt = sub.status === 'trialing' ? iso(sub.trial_end) : null;
  const cancelAtPeriodEnd = sub.cancel_at_period_end || !!sub.cancel_at;
  const periodEnd = sub.status === 'trialing' ? sub.trial_end : sub.items?.data?.[0]?.current_period_end;
  const cancelAt = cancelAtPeriodEnd ? iso(sub.cancel_at) ?? iso(periodEnd) : null;
  return { cancelAtPeriodEnd, cancelAt, firstChargeAt };
}

/**
 * web-77: lo que se guarda en `organizations.cancel_at`: la fecha en que termina una
 * suscripción con cancelación programada, o `null` si no la tiene (o se reactivó).
 * Misma regla que `subscriptionBillingView`.
 */
export function subscriptionCancelAt(sub: Pick<Stripe.Subscription, 'status' | 'trial_end' | 'cancel_at' | 'cancel_at_period_end' | 'items'>): Date | null {
  const { cancelAt } = subscriptionBillingView(sub);
  return cancelAt ? new Date(cancelAt) : null;
}
