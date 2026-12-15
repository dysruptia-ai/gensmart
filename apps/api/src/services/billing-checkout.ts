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
import { TRIAL_DEFERRED_CHARGE_MIN_HOURS, planChangeDirection } from '@gensmart/shared';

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
 * Cambio inmediato (sin cobro aparte) de una suscripción en la prueba de Stripe (`trialing`: pagó durante la
 * prueba de GenSmart). No hay nada que prorratear: el primer cobro, al terminar la prueba, ya es del plan
 * nuevo. Precio y metadata van juntos (el webhook toma el plan del precio y, si no lo conoce, de la metadata).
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

// ── web-87: subir y bajar de plan ──────────────────────────────────────────

/** Los precios configurados (`STRIPE_PRICE_<PLAN>_<INTERVALO>`): plan → ciclo → id del precio de Stripe. */
export type PriceMap = Record<PlanName, Record<Interval, string>>;

export interface PlanAndInterval {
  plan: PlanName;
  interval: Interval;
}

const PLAN_NAMES: readonly PlanName[] = ['solo', 'starter', 'pro', 'enterprise'];
const INTERVAL_NAMES: readonly Interval[] = ['monthly', 'quarterly', 'yearly'];
const isPlanName = (v: unknown): v is PlanName => typeof v === 'string' && (PLAN_NAMES as readonly string[]).includes(v);
const isInterval = (v: unknown): v is Interval => typeof v === 'string' && (INTERVAL_NAMES as readonly string[]).includes(v);

/** El plan y el ciclo de un precio configurado, o null (precio viejo, de otra cuenta o vacío). */
export function planForPrice(priceId: string | null | undefined, prices: PriceMap): PlanAndInterval | null {
  if (!priceId || priceId === 'price_placeholder') return null;
  for (const plan of PLAN_NAMES) {
    for (const interval of INTERVAL_NAMES) {
      if (prices[plan]?.[interval] === priceId) return { plan, interval };
    }
  }
  return null;
}

const idOf = (v: string | { id: string } | null | undefined): string | null => (typeof v === 'string' ? v : v?.id ?? null);

/**
 * El plan VIGENTE de la suscripción: el del precio del primer ítem (lo que Stripe cobra). Solo si el precio no
 * es uno de los configurados se usa la metadata. Una actualización pendiente de pago (`pending_update`) no
 * cambia los ítems: mientras no se pague, aquí sigue saliendo el plan anterior.
 */
export function subscriptionPlan(
  sub: Pick<Stripe.Subscription, 'items' | 'metadata'>,
  prices: PriceMap
): (PlanAndInterval & { source: 'price' | 'metadata' }) | null {
  const fromPrice = planForPrice(idOf(sub.items?.data?.[0]?.price), prices);
  if (fromPrice) return { ...fromPrice, source: 'price' };
  const plan = sub.metadata?.['plan'];
  const interval = sub.metadata?.['interval'];
  if (isPlanName(plan)) return { plan, interval: isInterval(interval) ? interval : 'monthly', source: 'metadata' };
  return null;
}

/**
 * web-87: lo que el webhook hace después de guardar el plan vigente:
 * - `metadata`: la subida no lleva metadata (ver `upgradeUpdateParams`); cuando ya se aplicó (precio nuevo,
 *   sin `pending_update`) se pone plan/ciclo del precio para que facturas y comisiones lean el plan correcto;
 * - `releaseScheduleId`: con una cancelación programada (`cancel_at_period_end` o `cancel_at`), un cambio a un
 *   plan inferior programado se suelta: la cancelación gana.
 */
export function subscriptionSyncActions(
  sub: Pick<Stripe.Subscription, 'items' | 'metadata' | 'pending_update' | 'schedule' | 'cancel_at_period_end' | 'cancel_at'>,
  prices: PriceMap
): { metadata: { plan: PlanName; interval: Interval } | null; releaseScheduleId: string | null } {
  const current = subscriptionPlan(sub, prices);
  const stale = current?.source === 'price' && !sub.pending_update &&
    (sub.metadata?.['plan'] !== current.plan || sub.metadata?.['interval'] !== current.interval);
  const scheduleId = idOf(sub.schedule);
  return {
    metadata: stale && current ? { plan: current.plan, interval: current.interval } : null,
    releaseScheduleId: scheduleId && (sub.cancel_at_period_end || sub.cancel_at) ? scheduleId : null,
  };
}

/**
 * web-87: Stripe no deja poner `cancel_at_period_end`/`cancel_at` en una suscripción que maneja un schedule
 * ("updating any cancelation behavior directly is not allowed. Please update the schedule instead", comprobado
 * en modo prueba). Una cancelación con un cambio a un plan inferior programado llega entonces como un schedule
 * con `end_behavior = 'cancel'`. La cancelación gana: se suelta el schedule (sin bajar de plan) y se programa
 * la cancelación al fin del período en curso. Devuelve la suscripción a cancelar, o null si no aplica.
 */
export function scheduleCancellationTarget(
  schedule: Pick<Stripe.SubscriptionSchedule, 'end_behavior' | 'status' | 'subscription'>
): string | null {
  if (schedule.end_behavior !== 'cancel' || schedule.status !== 'active') return null;
  return idOf(schedule.subscription);
}

/**
 * Subir de plan: se cobra el prorrateo ya (`always_invoice`) y el cambio queda PENDIENTE hasta que la factura
 * se pague (`pending_if_incomplete`, https://docs.stripe.com/billing/subscriptions/pending-updates). Sin
 * metadata a propósito: el webhook saca el plan del precio y actualiza la metadata cuando el cambio se aplicó.
 * `proration_date` es el de la vista previa, para que lo cobrado sea lo que se mostró.
 */
export function upgradeUpdateParams(itemId: string, newPriceId: string, prorationDate: number): Stripe.SubscriptionUpdateParams {
  return {
    items: [{ id: itemId, price: newPriceId }],
    proration_behavior: 'always_invoice',
    payment_behavior: 'pending_if_incomplete',
    proration_date: prorationDate,
    expand: ['latest_invoice'],
  };
}

/** `duration` de una fase de Subscription Schedule para un ciclo. */
export function phaseDuration(interval: Interval): Stripe.SubscriptionScheduleUpdateParams.Phase.Duration {
  if (interval === 'quarterly') return { interval: 'month', interval_count: 3 };
  if (interval === 'yearly') return { interval: 'year', interval_count: 1 };
  return { interval: 'month', interval_count: 1 };
}

function phaseDiscounts(
  discounts: Stripe.SubscriptionSchedule.Phase.Discount[] | null | undefined
): Stripe.SubscriptionScheduleUpdateParams.Phase.Discount[] {
  return (discounts ?? []).flatMap((d): Stripe.SubscriptionScheduleUpdateParams.Phase.Discount[] => {
    const discount = idOf(d.discount);
    if (discount) return [{ discount }];
    const coupon = idOf(d.coupon);
    if (coupon) return [{ coupon }];
    const promotion = idOf(d.promotion_code);
    return promotion ? [{ promotion_code: promotion }] : [];
  });
}

/** La fase en curso de un schedule (la que contiene `now`), o la primera. */
export function currentPhase(schedule: Pick<Stripe.SubscriptionSchedule, 'phases'>, nowSec: number): Stripe.SubscriptionSchedule.Phase | null {
  return schedule.phases.find((p) => p.start_date <= nowSec && nowSec < p.end_date) ?? schedule.phases[0] ?? null;
}

/**
 * Bajar de plan: dos fases. La actual, tal cual (mismos ítems, descuentos y metadata) hasta su `end_date`
 * (= fin del período pagado), y la del plan nuevo desde ahí, sin prorrateo. Al terminar, el schedule se
 * suelta (`release`) y la suscripción sigue sola con el precio nuevo. La metadata de la fase nueva pone
 * plan/ciclo/orgId en la suscripción cuando la fase empieza.
 */
export function downgradeScheduleParams(
  phase: Stripe.SubscriptionSchedule.Phase,
  subscriptionMetadata: Record<string, string>,
  newPriceId: string,
  target: PlanAndInterval
): Stripe.SubscriptionScheduleUpdateParams {
  const discounts = phaseDiscounts(phase.discounts);
  return {
    end_behavior: 'release',
    phases: [
      {
        items: phase.items.map((i) => ({ price: idOf(i.price) ?? '', quantity: i.quantity ?? 1 })),
        start_date: phase.start_date,
        end_date: phase.end_date,
        proration_behavior: 'none',
        discounts,
        metadata: { ...subscriptionMetadata },
      },
      {
        items: [{ price: newPriceId, quantity: 1 }],
        duration: phaseDuration(target.interval),
        proration_behavior: 'none',
        discounts,
        metadata: { ...subscriptionMetadata, plan: target.plan, interval: target.interval },
      },
    ],
  };
}

/** The slice of the Stripe client create-checkout uses (real client or a test double). */
export interface CheckoutStripeClient {
  subscriptions: {
    retrieve(id: string, params?: Stripe.SubscriptionRetrieveParams): Promise<Stripe.Subscription>;
    update(id: string, params: Stripe.SubscriptionUpdateParams): Promise<Stripe.Subscription>;
  };
  subscriptionSchedules: {
    create(params: Stripe.SubscriptionScheduleCreateParams): Promise<Stripe.SubscriptionSchedule>;
    retrieve(id: string): Promise<Stripe.SubscriptionSchedule>;
    update(id: string, params: Stripe.SubscriptionScheduleUpdateParams): Promise<Stripe.SubscriptionSchedule>;
    release(id: string): Promise<Stripe.SubscriptionSchedule>;
  };
  invoices: {
    createPreview(params: Stripe.InvoiceCreatePreviewParams): Promise<Stripe.Invoice>;
  };
  invoicePayments: {
    list(params: Stripe.InvoicePaymentListParams): Promise<{ data: Stripe.InvoicePayment[] }>;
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
export async function findActivePromotionCode(stripe: Pick<CheckoutStripeClient, 'promotionCodes'>, code: string | null): Promise<string | null> {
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

/** Un `proration_date` de la vista previa vale si no es futuro ni tiene más de 1 h; si no, ahora. */
export const PRORATION_DATE_MAX_AGE_SEC = 60 * 60;
export function acceptedProrationDate(fromRequest: number | null | undefined, now: Date): number {
  const nowSec = Math.floor(now.getTime() / 1000);
  if (!fromRequest || !Number.isInteger(fromRequest)) return nowSec;
  if (fromRequest > nowSec || nowSec - fromRequest > PRORATION_DATE_MAX_AGE_SEC) return nowSec;
  return fromRequest;
}

export type CreateCheckoutResult =
  /** Suscripción en `trialing` (pagó en la prueba): cambio inmediato, sin cobro, como antes. */
  | { kind: 'updated'; subscription: Stripe.Subscription }
  /** Mismo plan y ciclo: nada que cambiar (si había un cambio programado, se canceló). */
  | { kind: 'unchanged'; subscription: Stripe.Subscription; cancelledScheduled: boolean }
  /** Subió y el pago pasó: el plan nuevo ya está en Stripe. */
  | { kind: 'upgraded'; subscription: Stripe.Subscription; target: PlanAndInterval; amountPaid: number; currency: string }
  /** Subió pero el banco pide autenticación (3-D Secure): se completa en la factura de Stripe. */
  | { kind: 'requires_action'; target: PlanAndInterval; hostedInvoiceUrl: string | null; amountDue: number; currency: string }
  /** Subió pero el pago fue rechazado: nada cambia. */
  | { kind: 'payment_failed'; target: PlanAndInterval; hostedInvoiceUrl: string | null; amountDue: number; currency: string }
  /** Quiso bajar con una cancelación ya programada: la cancelación gana, no se programa nada. */
  | { kind: 'canceling' }
  /** Bajó: el plan nuevo empieza en `effectiveAt` (fin del período pagado). */
  | { kind: 'scheduled'; target: PlanAndInterval; effectiveAt: number }
  | { kind: 'checkout'; url: string | null };

/** Estado del PaymentIntent de la factura (InvoicePayments, API ≥ 2025-03-31), o null si no tiene. */
async function invoicePaymentIntentStatus(stripe: CheckoutStripeClient, invoiceId: string): Promise<Stripe.PaymentIntent.Status | null> {
  const { data } = await stripe.invoicePayments.list({ invoice: invoiceId, limit: 10, expand: ['data.payment.payment_intent'] });
  const payment = data.find((p) => p.is_default) ?? data[0];
  const pi = payment?.payment?.payment_intent;
  return pi && typeof pi === 'object' ? pi.status : null;
}

/** Suelta el schedule de la suscripción (si tiene): un cambio a un plan inferior programado se cancela. */
export async function releaseSchedule(stripe: Pick<CheckoutStripeClient, 'subscriptionSchedules'>, sub: Pick<Stripe.Subscription, 'schedule'>): Promise<boolean> {
  const id = idOf(sub.schedule);
  if (!id) return false;
  await stripe.subscriptionSchedules.release(id);
  return true;
}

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
    /** web-87: los precios configurados (para saber el plan vigente de la suscripción). */
    prices: PriceMap;
    /** web-87: `proration_date` de la vista previa (ya validado con `acceptedProrationDate`). */
    prorationDate?: number;
  }
): Promise<CreateCheckoutResult> {
  if (input.org.stripe_subscription_id) {
    const subscription = await stripe.subscriptions.retrieve(input.org.stripe_subscription_id);
    const itemId = subscription.items.data[0]?.id;
    if (itemId) {
      const target: PlanAndInterval = { plan: input.plan, interval: input.interval };
      const current = subscriptionPlan(subscription, input.prices);
      const direction = current ? planChangeDirection(current, target) : 'upgrade';

      if (direction === 'unchanged') {
        const cancelledScheduled = await releaseSchedule(stripe, subscription);
        return { kind: 'unchanged', subscription, cancelledScheduled };
      }

      // Pagó durante la prueba de GenSmart: Stripe en `trialing`, nada que cobrar hasta el primer cobro
      if (subscription.status === 'trialing') {
        await releaseSchedule(stripe, subscription);
        const updated = await stripe.subscriptions.update(
          input.org.stripe_subscription_id,
          subscriptionPlanUpdateParams(itemId, input.priceId, input.plan, input.interval)
        );
        return { kind: 'updated', subscription: updated };
      }

      if (direction === 'downgrade') {
        // La cancelación gana: el webhook soltaría el schedule en cuanto se creara (subscriptionSyncActions)
        if (subscription.cancel_at_period_end || subscription.cancel_at) return { kind: 'canceling' };
        const nowSec = Math.floor(input.now.getTime() / 1000);
        const scheduleId = idOf(subscription.schedule);
        const schedule = scheduleId
          ? await stripe.subscriptionSchedules.retrieve(scheduleId)
          : await stripe.subscriptionSchedules.create({ from_subscription: subscription.id });
        const phase = currentPhase(schedule, nowSec);
        if (!phase) throw new Error(`Subscription schedule ${schedule.id} has no phases`);
        await stripe.subscriptionSchedules.update(
          schedule.id,
          downgradeScheduleParams(phase, { ...subscription.metadata, orgId: input.orgId }, input.priceId, target)
        );
        return { kind: 'scheduled', target, effectiveAt: phase.end_date };
      }

      // Subir: un cambio a un plan inferior programado se cancela antes
      await releaseSchedule(stripe, subscription);
      const prorationDate = input.prorationDate ?? Math.floor(input.now.getTime() / 1000);
      const updated = await stripe.subscriptions.update(
        input.org.stripe_subscription_id,
        upgradeUpdateParams(itemId, input.priceId, prorationDate)
      );
      const invoice = typeof updated.latest_invoice === 'object' ? updated.latest_invoice : null;
      const currency = invoice?.currency ?? 'usd';
      if (!updated.pending_update) {
        return { kind: 'upgraded', subscription: updated, target, amountPaid: invoice?.amount_paid ?? 0, currency };
      }
      const status = invoice?.id ? await invoicePaymentIntentStatus(stripe, invoice.id) : null;
      const pending = { target, hostedInvoiceUrl: invoice?.hosted_invoice_url ?? null, amountDue: invoice?.amount_due ?? 0, currency };
      return status === 'requires_action' || status === 'requires_confirmation'
        ? { kind: 'requires_action', ...pending }
        : { kind: 'payment_failed', ...pending };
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

// ── web-87: vista previa del cambio y cambio programado ─────────────────────

export type PlanChangePreview =
  | { direction: 'unchanged' }
  /** Sin suscripción o en `trialing`: el cambio no cobra nada hoy (Checkout o cambio inmediato). */
  | { direction: 'no_charge' }
  | { direction: 'upgrade'; amountDue: number; currency: string; prorationDate: number }
  | { direction: 'downgrade'; effectiveAt: number };

/**
 * Lo que se mostrará antes de confirmar: al subir, el monto exacto de hoy (`invoices.createPreview` con el
 * mismo `proration_date` que luego usa la actualización); al bajar, la fecha de corte.
 */
export async function previewPlanChange(
  stripe: Pick<CheckoutStripeClient, 'subscriptions' | 'invoices'>,
  input: { subscriptionId: string | null; target: PlanAndInterval; priceId: string; prices: PriceMap; now: Date }
): Promise<PlanChangePreview> {
  if (!input.subscriptionId) return { direction: 'no_charge' };
  const sub = await stripe.subscriptions.retrieve(input.subscriptionId);
  const item = sub.items.data[0];
  if (!item) return { direction: 'no_charge' };
  const current = subscriptionPlan(sub, input.prices);
  const direction = current ? planChangeDirection(current, input.target) : 'upgrade';
  if (direction === 'unchanged') return { direction };
  if (sub.status === 'trialing') return { direction: 'no_charge' };
  if (direction === 'downgrade') return { direction, effectiveAt: item.current_period_end };
  const prorationDate = Math.floor(input.now.getTime() / 1000);
  const preview = await stripe.invoices.createPreview({
    subscription: sub.id,
    subscription_details: {
      items: [{ id: item.id, price: input.priceId }],
      proration_behavior: 'always_invoice',
      proration_date: prorationDate,
    },
  });
  return { direction, amountDue: preview.amount_due, currency: preview.currency, prorationDate };
}

/** "Mantener mi plan actual": suelta el schedule; la suscripción sigue con su precio. */
export async function cancelScheduledChange(
  stripe: Pick<CheckoutStripeClient, 'subscriptions' | 'subscriptionSchedules'>,
  subscriptionId: string
): Promise<boolean> {
  const sub = await stripe.subscriptions.retrieve(subscriptionId);
  return releaseSchedule(stripe, sub);
}

export interface PlanChangeView {
  /** Cambio a un plan inferior programado para la fecha de corte. */
  scheduledChange: { plan: PlanName; interval: Interval; at: string } | null;
  /** Subida esperando el pago (3-D Secure o tarjeta rechazada) hasta `expiresAt`. */
  pendingChange: { plan: PlanName; interval: Interval; hostedInvoiceUrl: string | null; expiresAt: string } | null;
}

/** Para Plan y facturación: el cambio programado (fase siguiente del schedule) y la subida pendiente de pago. */
export function planChangeView(
  sub: Pick<Stripe.Subscription, 'pending_update' | 'latest_invoice'>,
  schedule: Pick<Stripe.SubscriptionSchedule, 'phases' | 'status'> | null,
  prices: PriceMap,
  now: Date
): PlanChangeView {
  const iso = (ts: number) => new Date(ts * 1000).toISOString();
  let scheduledChange: PlanChangeView['scheduledChange'] = null;
  if (schedule && (schedule.status === 'active' || schedule.status === 'not_started')) {
    const nowSec = Math.floor(now.getTime() / 1000);
    const next = schedule.phases.find((p) => p.start_date > nowSec);
    const target = next ? planForPrice(idOf(next.items[0]?.price), prices) : null;
    if (next && target) scheduledChange = { ...target, at: iso(next.start_date) };
  }
  let pendingChange: PlanChangeView['pendingChange'] = null;
  const pu = sub.pending_update;
  const target = pu ? planForPrice(idOf(pu.subscription_items?.[0]?.price), prices) : null;
  if (pu && target) {
    const invoice = typeof sub.latest_invoice === 'object' ? sub.latest_invoice : null;
    pendingChange = { ...target, hostedInvoiceUrl: invoice?.hosted_invoice_url ?? null, expiresAt: iso(pu.expires_at) };
  }
  return { scheduledChange, pendingChange };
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
