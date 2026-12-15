/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-87: subir de plan cobra en el momento (y se aplica solo si el pago pasa); bajar se aplica en la fecha de
 * corte con un Subscription Schedule. Cliente de Stripe simulado: sin base de datos, Redis ni red.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import type Stripe from 'stripe';
import {
  acceptedProrationDate,
  cancelScheduledChange,
  planChangeView,
  previewPlanChange,
  runCreateCheckout,
  subscriptionPlan,
  scheduleCancellationTarget,
  subscriptionSyncActions,
  type CheckoutStripeClient,
  type PriceMap,
} from './billing-checkout';
import { coversFullInterval, cycleChangeLine, isFullPriceInvoice, planInvoiceFacts, recordPlanInvoiceCommission } from './partner-commissions.service';
import { planForPrice } from './billing-checkout';

const NOW = new Date('2026-12-15T15:00:00.000Z');
const NOW_SEC = Math.floor(NOW.getTime() / 1000);
const DAY = 24 * 60 * 60;
const PERIOD_START = NOW_SEC - 10 * DAY;
const PERIOD_END = NOW_SEC + 20 * DAY;

const PRICES: PriceMap = {
  solo: { monthly: 'price_solo_m', quarterly: 'price_solo_q', yearly: 'price_solo_y' },
  starter: { monthly: 'price_starter_m', quarterly: 'price_starter_q', yearly: 'price_starter_y' },
  pro: { monthly: 'price_pro_m', quarterly: 'price_pro_q', yearly: 'price_pro_y' },
  enterprise: { monthly: 'price_ent_m', quarterly: 'price_ent_q', yearly: 'price_ent_y' },
};

type PaymentOutcome = 'succeeded' | 'requires_action' | 'declined';

interface World {
  /** Precio vigente (lo que cobra Stripe). */
  price: string;
  status: Stripe.Subscription.Status;
  metadata: Record<string, string>;
  schedule: string | null;
  pendingPrice: string | null;
  cancelAtPeriodEnd: boolean;
  /** Plan de la organización en la base (lo que escribe el webhook). */
  dbPlan: string;
}

interface Log {
  calls: string[];
  updates: Stripe.SubscriptionUpdateParams[];
  scheduleCreates: Stripe.SubscriptionScheduleCreateParams[];
  scheduleUpdates: Array<{ id: string; params: Stripe.SubscriptionScheduleUpdateParams }>;
  releases: string[];
  previews: Stripe.InvoiceCreatePreviewParams[];
  sessions: Stripe.Checkout.SessionCreateParams[];
}

function subOf(w: World): Stripe.Subscription {
  return {
    id: 'sub_1',
    status: w.status,
    schedule: w.schedule,
    metadata: { ...w.metadata },
    cancel_at_period_end: w.cancelAtPeriodEnd,
    cancel_at: null,
    pending_update: w.pendingPrice
      ? { expires_at: NOW_SEC + 23 * 3600, subscription_items: [{ id: 'si_1', price: { id: w.pendingPrice } }], billing_cycle_anchor: null, trial_end: null, trial_from_plan: null }
      : null,
    latest_invoice: null,
    items: { data: [{ id: 'si_1', price: { id: w.price }, quantity: 1, current_period_start: PERIOD_START, current_period_end: PERIOD_END }] },
  } as unknown as Stripe.Subscription;
}

/** Stripe simulado: la subida queda pendiente o se aplica según `payment`; el schedule guarda sus fases. */
function fakeStripe(init: Partial<World> = {}, payment: PaymentOutcome = 'succeeded') {
  const w: World = {
    price: 'price_pro_m',
    status: 'active',
    metadata: { orgId: 'org-1', plan: 'pro', interval: 'monthly' },
    schedule: null,
    pendingPrice: null,
    cancelAtPeriodEnd: false,
    dbPlan: 'pro',
    ...init,
  };
  const log: Log = { calls: [], updates: [], scheduleCreates: [], scheduleUpdates: [], releases: [], previews: [], sessions: [] };
  let phases: Stripe.SubscriptionSchedule.Phase[] = [];
  const schedule = (): Stripe.SubscriptionSchedule =>
    ({ id: w.schedule ?? 'sub_sched_1', status: 'active', phases }) as unknown as Stripe.SubscriptionSchedule;
  const invoice = {
    id: 'in_upd', currency: 'usd', amount_paid: payment === 'succeeded' ? 8000 : 0, amount_due: 8000,
    hosted_invoice_url: 'https://invoice.stripe.test/in_upd', billing_reason: 'subscription_update',
  };

  const client: CheckoutStripeClient = {
    subscriptions: {
      retrieve: async () => { log.calls.push('subscriptions.retrieve'); return subOf(w); },
      update: async (_id, params) => {
        log.calls.push('subscriptions.update');
        log.updates.push(params);
        const newPrice = params.items?.[0]?.price;
        if (params.payment_behavior === 'pending_if_incomplete' && newPrice) {
          // Stripe: el cambio se aplica solo si la factura se paga
          if (payment === 'succeeded') w.price = newPrice;
          else w.pendingPrice = newPrice;
        } else if (newPrice) {
          w.price = newPrice;
        }
        if (params.metadata) Object.assign(w.metadata, params.metadata);
        return { ...subOf(w), latest_invoice: invoice } as unknown as Stripe.Subscription;
      },
    },
    subscriptionSchedules: {
      create: async (params) => {
        log.calls.push('subscriptionSchedules.create');
        log.scheduleCreates.push(params);
        w.schedule = 'sub_sched_1';
        phases = [{
          start_date: PERIOD_START, end_date: PERIOD_END,
          items: [{ price: w.price, quantity: 1 }],
          discounts: [{ coupon: null, discount: 'di_xmas', promotion_code: null }],
        } as unknown as Stripe.SubscriptionSchedule.Phase];
        return schedule();
      },
      retrieve: async () => { log.calls.push('subscriptionSchedules.retrieve'); return schedule(); },
      update: async (id, params) => {
        log.calls.push('subscriptionSchedules.update');
        log.scheduleUpdates.push({ id, params });
        phases = (params.phases ?? []).map((p, i) => ({
          start_date: i === 0 ? (p.start_date as number) : PERIOD_END,
          end_date: i === 0 ? (p.end_date as number) : PERIOD_END + 30 * DAY,
          items: p.items.map((it) => ({ price: it.price, quantity: it.quantity })),
          discounts: [],
        })) as unknown as Stripe.SubscriptionSchedule.Phase[];
        return schedule();
      },
      release: async (id) => { log.calls.push('subscriptionSchedules.release'); log.releases.push(id); w.schedule = null; phases = []; return schedule(); },
    },
    invoices: {
      createPreview: async (params) => {
        log.previews.push(params);
        return { amount_due: 6587, currency: 'usd' } as unknown as Stripe.Invoice;
      },
    },
    invoicePayments: {
      list: async () => ({
        data: [{
          is_default: true,
          payment: { type: 'payment_intent', payment_intent: { status: payment === 'requires_action' ? 'requires_action' : 'requires_payment_method' } },
        } as unknown as Stripe.InvoicePayment],
      }),
    },
    checkout: { sessions: { create: async (p) => { log.sessions.push(p); return { url: 'https://checkout.test/s' } as unknown as Stripe.Checkout.Session; } } },
    promotionCodes: { list: async () => ({ data: [] }) },
  };

  /** Lo que hace el webhook `customer.subscription.updated` con la base (plan del precio). */
  const webhook = () => {
    const sub = subOf(w);
    w.dbPlan = subscriptionPlan(sub, PRICES)?.plan ?? w.dbPlan;
    const actions = subscriptionSyncActions(sub, PRICES);
    if (actions.metadata) Object.assign(w.metadata, actions.metadata);
    if (actions.releaseScheduleId) { log.releases.push(actions.releaseScheduleId); w.schedule = null; phases = []; }
  };
  /** El cliente paga la factura pendiente (3-D Secure completado): Stripe aplica el cambio. */
  const payPending = () => { if (w.pendingPrice) { w.price = w.pendingPrice; w.pendingPrice = null; } };
  return { client, w, log, webhook, payPending, schedule };
}

const input = (over: Partial<Parameters<typeof runCreateCheckout>[1]> = {}): Parameters<typeof runCreateCheckout>[1] => ({
  orgId: 'org-1',
  org: { stripe_subscription_id: 'sub_1', trial_ends_at: null },
  plan: 'enterprise',
  interval: 'monthly',
  priceId: 'price_ent_m',
  successUrl: 'https://app.test/ok',
  cancelUrl: 'https://app.test/no',
  getCustomerId: async () => 'cus_1',
  now: NOW,
  prices: PRICES,
  prorationDate: NOW_SEC - 60,
  ...over,
});

describe('web-87: subir de plan', () => {
  test('pago aprobado: always_invoice + pending_if_incomplete + proration_date, sin metadata; el plan cambia después del pago', async () => {
    const s = fakeStripe();
    s.webhook();
    assert.equal(s.w.dbPlan, 'pro');
    const r = await runCreateCheckout(s.client, input());
    assert.equal(r.kind, 'upgraded');
    if (r.kind !== 'upgraded') return;
    assert.equal(r.amountPaid, 8000);
    const p = s.log.updates[0]!;
    assert.equal(p.proration_behavior, 'always_invoice');
    assert.equal(p.payment_behavior, 'pending_if_incomplete');
    assert.equal(p.proration_date, NOW_SEC - 60);
    assert.deepEqual(p.items, [{ id: 'si_1', price: 'price_ent_m' }]);
    assert.equal(p.metadata, undefined, 'la metadata no viaja con la actualización pendiente');
    assert.equal(s.log.sessions.length, 0);
    s.webhook();
    assert.equal(s.w.dbPlan, 'enterprise');
    assert.equal(s.w.metadata['plan'], 'enterprise', 'metadata al día después del pago');
    assert.equal(s.w.metadata['orgId'], 'org-1');
  });

  test('3-D Secure: queda pendiente con la factura de Stripe; el plan cambia solo al completar el pago', async () => {
    const s = fakeStripe({}, 'requires_action');
    const r = await runCreateCheckout(s.client, input());
    assert.equal(r.kind, 'requires_action');
    if (r.kind !== 'requires_action') return;
    assert.equal(r.hostedInvoiceUrl, 'https://invoice.stripe.test/in_upd');
    assert.equal(r.amountDue, 8000);
    s.webhook(); // customer.subscription.updated con pending_update: precio viejo
    assert.equal(s.w.dbPlan, 'pro');
    assert.equal(s.w.metadata['plan'], 'pro');
    s.payPending();
    s.webhook();
    assert.equal(s.w.dbPlan, 'enterprise');
    assert.equal(s.w.metadata['plan'], 'enterprise');
  });

  test('pago rechazado: nada cambia', async () => {
    const s = fakeStripe({}, 'declined');
    const r = await runCreateCheckout(s.client, input());
    assert.equal(r.kind, 'payment_failed');
    s.webhook();
    assert.equal(s.w.dbPlan, 'pro');
    assert.equal(s.w.price, 'price_pro_m');
    assert.deepEqual(s.w.metadata, { orgId: 'org-1', plan: 'pro', interval: 'monthly' });
  });

  test('con un cambio a un plan inferior programado: se suelta el schedule ANTES de subir', async () => {
    const s = fakeStripe({ schedule: 'sub_sched_1' });
    const r = await runCreateCheckout(s.client, input());
    assert.equal(r.kind, 'upgraded');
    const iRelease = s.log.calls.indexOf('subscriptionSchedules.release');
    const iUpdate = s.log.calls.indexOf('subscriptions.update');
    assert.ok(iRelease >= 0 && iRelease < iUpdate, s.log.calls.join(', '));
  });

  test('el mismo plan con un ciclo más largo es subir (cobra ya)', async () => {
    const s = fakeStripe();
    const r = await runCreateCheckout(s.client, input({ plan: 'pro', interval: 'yearly', priceId: 'price_pro_y' }));
    assert.equal(r.kind, 'upgraded');
    assert.equal(s.log.updates[0]!.payment_behavior, 'pending_if_incomplete');
  });

  test('en la prueba de Stripe (trialing): cambio inmediato sin cobro, como antes', async () => {
    const s = fakeStripe({ status: 'trialing' });
    const r = await runCreateCheckout(s.client, input());
    assert.equal(r.kind, 'updated');
    assert.equal(s.log.updates[0]!.proration_behavior, 'create_prorations');
    assert.equal(s.log.updates[0]!.payment_behavior, undefined);
    assert.deepEqual(s.log.updates[0]!.metadata, { plan: 'enterprise', interval: 'monthly' });
  });

  test('sin suscripción (prueba de GenSmart): Checkout, como antes', async () => {
    const s = fakeStripe();
    const r = await runCreateCheckout(s.client, input({ org: { stripe_subscription_id: null, trial_ends_at: null } }));
    assert.equal(r.kind, 'checkout');
    assert.equal(s.log.updates.length, 0);
  });
});

describe('web-87: bajar de plan', () => {
  test('queda programado para la fecha de corte; el plan actual sigue; se aplica al renovar', async () => {
    const s = fakeStripe({ price: 'price_ent_m', metadata: { orgId: 'org-1', plan: 'enterprise', interval: 'monthly' }, dbPlan: 'enterprise' });
    const r = await runCreateCheckout(s.client, input({ plan: 'starter', priceId: 'price_starter_m' }));
    assert.deepEqual(r, { kind: 'scheduled', target: { plan: 'starter', interval: 'monthly' }, effectiveAt: PERIOD_END });
    assert.equal(s.log.updates.length, 0, 'la suscripción no se toca');
    assert.deepEqual(s.log.scheduleCreates, [{ from_subscription: 'sub_1' }]);
    const params = s.log.scheduleUpdates[0]!.params;
    assert.equal(params.end_behavior, 'release');
    const [now, next] = params.phases!;
    assert.deepEqual(now!.items, [{ price: 'price_ent_m', quantity: 1 }]);
    assert.equal(now!.start_date, PERIOD_START);
    assert.equal(now!.end_date, PERIOD_END);
    assert.equal(now!.proration_behavior, 'none');
    assert.deepEqual(now!.discounts, [{ discount: 'di_xmas' }], 'el descuento vigente se conserva');
    assert.deepEqual(next!.items, [{ price: 'price_starter_m', quantity: 1 }]);
    assert.deepEqual(next!.duration, { interval: 'month', interval_count: 1 });
    assert.equal(next!.proration_behavior, 'none');
    assert.deepEqual(next!.metadata, { orgId: 'org-1', plan: 'starter', interval: 'monthly' });
    s.webhook();
    assert.equal(s.w.dbPlan, 'enterprise', 'hasta la fecha de corte sigue con su plan');
    // La pantalla muestra el cambio programado
    const view = planChangeView(await s.client.subscriptions.retrieve('sub_1'), s.schedule(), PRICES, NOW);
    assert.deepEqual(view.scheduledChange, { plan: 'starter', interval: 'monthly', at: new Date(PERIOD_END * 1000).toISOString() });
    // Fecha de corte: Stripe entra en la fase 2 (precio y metadata de la fase)
    s.w.price = 'price_starter_m';
    Object.assign(s.w.metadata, next!.metadata);
    s.webhook();
    assert.equal(s.w.dbPlan, 'starter');
  });

  test('a un ciclo más corto o más largo: la fase nueva dura su ciclo', async () => {
    const s = fakeStripe({ price: 'price_pro_y', metadata: { orgId: 'org-1', plan: 'pro', interval: 'yearly' } });
    await runCreateCheckout(s.client, input({ plan: 'pro', interval: 'quarterly', priceId: 'price_pro_q' }));
    assert.deepEqual(s.log.scheduleUpdates[0]!.params.phases![1]!.duration, { interval: 'month', interval_count: 3 });
    const s2 = fakeStripe();
    await runCreateCheckout(s2.client, input({ plan: 'solo', interval: 'yearly', priceId: 'price_solo_y' }));
    assert.deepEqual(s2.log.scheduleUpdates[0]!.params.phases![1]!.duration, { interval: 'year', interval_count: 1 });
  });

  test('con un schedule ya creado: lo reusa (no crea otro)', async () => {
    const s = fakeStripe();
    await runCreateCheckout(s.client, input({ plan: 'starter', priceId: 'price_starter_m' }));
    await runCreateCheckout(s.client, input({ plan: 'solo', priceId: 'price_solo_m' }));
    assert.equal(s.log.scheduleCreates.length, 1);
    assert.deepEqual(s.log.scheduleUpdates[1]!.params.phases![1]!.items, [{ price: 'price_solo_m', quantity: 1 }]);
  });

  test('"Mantener mi plan actual": suelta el schedule y la suscripción sigue igual', async () => {
    const s = fakeStripe();
    await runCreateCheckout(s.client, input({ plan: 'starter', priceId: 'price_starter_m' }));
    assert.equal(await cancelScheduledChange(s.client, 'sub_1'), true);
    assert.deepEqual(s.log.releases, ['sub_sched_1']);
    assert.equal(s.w.price, 'price_pro_m');
    assert.equal(await cancelScheduledChange(s.client, 'sub_1'), false, 'sin cambio programado no hace nada');
  });

  test('cancelar la suscripción con un cambio programado: la cancelación gana (el webhook suelta el schedule)', async () => {
    const s = fakeStripe();
    await runCreateCheckout(s.client, input({ plan: 'starter', priceId: 'price_starter_m' }));
    s.w.cancelAtPeriodEnd = true; // el cliente cancela en el portal
    s.webhook();
    assert.deepEqual(s.log.releases, ['sub_sched_1']);
    assert.equal(s.w.schedule, null);
    assert.deepEqual(subscriptionSyncActions(subOf({ ...s.w, schedule: null }), PRICES).releaseScheduleId, null);
  });
});

describe('web-87: cancelar desde el portal con una bajada programada', () => {
  test('schedule con end_behavior=cancel → se cancela la suscripción (se suelta el schedule); otros, nada', () => {
    const sch = (end_behavior: string, status = 'active') => ({ end_behavior, status, subscription: 'sub_1' }) as unknown as Stripe.SubscriptionSchedule;
    assert.equal(scheduleCancellationTarget(sch('cancel')), 'sub_1');
    assert.equal(scheduleCancellationTarget(sch('release')), null);
    assert.equal(scheduleCancellationTarget(sch('cancel', 'released')), null);
  });
});

describe('web-87: bajar con la suscripción ya cancelada', () => {
  test('no se programa nada: la cancelación gana', async () => {
    const s = fakeStripe({ cancelAtPeriodEnd: true });
    const r = await runCreateCheckout(s.client, input({ plan: 'starter', priceId: 'price_starter_m' }));
    assert.deepEqual(r, { kind: 'canceling' });
    assert.equal(s.log.scheduleCreates.length, 0);
    assert.equal(s.log.updates.length, 0);
  });
});

describe('web-87: mismo plan y ciclo', () => {
  test('no llama a Stripe para cambiar nada', async () => {
    const s = fakeStripe();
    const r = await runCreateCheckout(s.client, input({ plan: 'pro', interval: 'monthly', priceId: 'price_pro_m' }));
    assert.equal(r.kind, 'unchanged');
    assert.equal(s.log.updates.length, 0);
    assert.equal(s.log.sessions.length, 0);
  });
});

describe('web-87: webhook — el plan sale del precio', () => {
  test('metadata vieja (plan=pro) con precio Enterprise → enterprise', () => {
    const sub = subOf({ price: 'price_ent_y', status: 'active', metadata: { orgId: 'o', plan: 'pro', interval: 'monthly' }, schedule: null, pendingPrice: null, cancelAtPeriodEnd: false, dbPlan: 'pro' });
    assert.deepEqual(subscriptionPlan(sub, PRICES), { plan: 'enterprise', interval: 'yearly', source: 'price' });
    assert.deepEqual(subscriptionSyncActions(sub, PRICES).metadata, { plan: 'enterprise', interval: 'yearly' });
  });

  test('con pending_update: el plan es el del precio actual y la metadata no se toca', () => {
    const sub = subOf({ price: 'price_pro_m', status: 'active', metadata: { orgId: 'o', plan: 'pro', interval: 'monthly' }, schedule: null, pendingPrice: 'price_ent_m', cancelAtPeriodEnd: false, dbPlan: 'pro' });
    assert.equal(subscriptionPlan(sub, PRICES)?.plan, 'pro');
    assert.equal(subscriptionSyncActions(sub, PRICES).metadata, null);
    assert.deepEqual(planChangeView(sub, null, PRICES, NOW).pendingChange?.plan, 'enterprise');
  });

  test('precio desconocido (no configurado): se usa la metadata, como antes', () => {
    const sub = subOf({ price: 'price_legacy', status: 'active', metadata: { orgId: 'o', plan: 'starter', interval: 'quarterly' }, schedule: null, pendingPrice: null, cancelAtPeriodEnd: false, dbPlan: 'x' });
    assert.deepEqual(subscriptionPlan(sub, PRICES), { plan: 'starter', interval: 'quarterly', source: 'metadata' });
    assert.equal(subscriptionSyncActions(sub, PRICES).metadata, null);
  });
});

describe('web-87: vista previa', () => {
  test('subir: invoices.createPreview con always_invoice y el proration_date que devuelve', async () => {
    const s = fakeStripe();
    const p = await previewPlanChange(s.client, { subscriptionId: 'sub_1', target: { plan: 'enterprise', interval: 'monthly' }, priceId: 'price_ent_m', prices: PRICES, now: NOW });
    assert.deepEqual(p, { direction: 'upgrade', amountDue: 6587, currency: 'usd', prorationDate: NOW_SEC });
    const sd = s.log.previews[0]!.subscription_details!;
    assert.equal(sd.proration_date, NOW_SEC);
    assert.equal(sd.proration_behavior, 'always_invoice');
    assert.deepEqual(sd.items, [{ id: 'si_1', price: 'price_ent_m' }]);
    // y create-checkout usa ese mismo proration_date
    await runCreateCheckout(s.client, input({ prorationDate: acceptedProrationDate(p.direction === 'upgrade' ? p.prorationDate : 0, NOW) }));
    assert.equal(s.log.updates[0]!.proration_date, NOW_SEC);
  });

  test('bajar: la fecha de corte; prueba de Stripe o sin suscripción: sin cobro', async () => {
    const s = fakeStripe();
    assert.deepEqual(
      await previewPlanChange(s.client, { subscriptionId: 'sub_1', target: { plan: 'solo', interval: 'monthly' }, priceId: 'price_solo_m', prices: PRICES, now: NOW }),
      { direction: 'downgrade', effectiveAt: PERIOD_END }
    );
    const t = fakeStripe({ status: 'trialing' });
    assert.deepEqual(
      await previewPlanChange(t.client, { subscriptionId: 'sub_1', target: { plan: 'enterprise', interval: 'monthly' }, priceId: 'price_ent_m', prices: PRICES, now: NOW }),
      { direction: 'no_charge' }
    );
    assert.deepEqual(
      await previewPlanChange(s.client, { subscriptionId: null, target: { plan: 'enterprise', interval: 'monthly' }, priceId: 'price_ent_m', prices: PRICES, now: NOW }),
      { direction: 'no_charge' }
    );
    assert.equal(s.log.previews.length, 0);
  });

  test('acceptedProrationDate: el de la vista previa si tiene menos de 1 h y no es futuro', () => {
    assert.equal(acceptedProrationDate(NOW_SEC - 120, NOW), NOW_SEC - 120);
    assert.equal(acceptedProrationDate(NOW_SEC - 2 * 3600, NOW), NOW_SEC);
    assert.equal(acceptedProrationDate(NOW_SEC + 60, NOW), NOW_SEC);
    assert.equal(acceptedProrationDate(undefined, NOW), NOW_SEC);
  });
});

describe('web-87: comisiones de socios', () => {
  test('la factura de prorrateo (subscription_update) no cuenta como factura del plan ni genera comisión', async () => {
    const invoice = {
      id: 'in_upd', billing_reason: 'subscription_update', amount_paid: 8000, discounts: [], total_discount_amounts: [],
      parent: { subscription_details: { subscription: 'sub_1', metadata: { plan: 'pro', interval: 'monthly' } } },
    } as unknown as Stripe.Invoice;
    const facts = planInvoiceFacts(invoice);
    assert.equal(facts.countsAsPlanInvoice, false);
    assert.deepEqual(await recordPlanInvoiceCommission('org-1', facts), { created: false, reason: 'not_plan_invoice' });
  });
});

describe('web-87: comisión en un cambio de plan que inicia un ciclo nuevo', () => {
  const lookup = (id: string) => planForPrice(id, PRICES);
  const CHANGE = Date.UTC(2026, 11, 15, 15, 0, 0) / 1000;
  const YEAR_LATER = Date.UTC(2027, 11, 15, 15, 0, 0) / 1000;
  const line = (o: { amount: number; proration: boolean; price: string; start: number; end: number }) => ({
    amount: o.amount,
    period: { start: o.start, end: o.end },
    pricing: { price_details: { price: o.price, product: 'prod_x' } },
    parent: { type: 'subscription_item_details', subscription_item_details: { proration: o.proration, subscription_item: 'si_1' } },
  });
  const inv = (lines: ReturnType<typeof line>[], over: Record<string, unknown> = {}) =>
    ({
      id: 'in_cycle', billing_reason: 'subscription_update', amount_paid: 75840 - 6000, starting_balance: 0, discounts: [], total_discount_amounts: [],
      parent: { subscription_details: { subscription: 'sub_1', metadata: { plan: 'pro', interval: 'monthly' } } },
      lines: { data: lines },
      ...over,
    }) as unknown as Stripe.Invoice;

  // Pro mensual → Pro anual: crédito por lo no usado + el año nuevo completo
  const monthlyToYearly = inv([
    line({ amount: -6000, proration: true, price: 'price_pro_m', start: CHANGE, end: CHANGE + 23 * DAY }),
    line({ amount: 75840, proration: true, price: 'price_pro_y', start: CHANGE, end: YEAR_LATER }), // así la manda Stripe (prueba real)
  ]);

  test('cuenta como factura del plan, con plan e intervalo del precio nuevo (no de la metadata vieja)', () => {
    const f = planInvoiceFacts(monthlyToYearly, lookup);
    assert.equal(f.countsAsPlanInvoice, true);
    assert.equal(f.cycleChange, true);
    assert.equal(f.plan, 'pro');
    assert.equal(f.interval, 'yearly');
    assert.equal(f.periodCredit, true);
  });

  test('bono: el crédito del período anterior no es descuento — mensual → anual a precio de lista cuenta como precio completo', () => {
    const f = planInvoiceFacts(monthlyToYearly, lookup);
    assert.equal(f.periodCredit, true);
    assert.equal(f.cycleLineAmountCents, 75840);
    assert.equal(isFullPriceInvoice(f, 758.4), true);
  });

  test('bono, control: la misma factura con cupón no es precio completo', () => {
    const withCoupon = planInvoiceFacts(
      inv(
        [
          line({ amount: -6000, proration: true, price: 'price_pro_m', start: CHANGE, end: CHANGE + 23 * DAY }),
          line({ amount: 75840, proration: true, price: 'price_pro_y', start: CHANGE, end: YEAR_LATER }),
        ],
        { discounts: ['di_xmas'], total_discount_amounts: [{ amount: 7584, discount: 'di_xmas' }] }
      ),
      lookup
    );
    assert.equal(withCoupon.countsAsPlanInvoice, true, 'sigue generando comisión');
    assert.equal(isFullPriceInvoice(withCoupon, 758.4), false);
  });

  test('bono: fuera del cambio de ciclo la regla sigue igual (crédito o menos que la lista → no)', () => {
    const base = { discounted: false, cycleLineAmountCents: null };
    assert.equal(isFullPriceInvoice({ ...base, periodCredit: true, amountPaidCents: 7900 }, 79), false);
    assert.equal(isFullPriceInvoice({ ...base, periodCredit: false, amountPaidCents: 7900 }, 79), true);
    assert.equal(isFullPriceInvoice({ ...base, periodCredit: false, amountPaidCents: 7000 }, 79), false);
  });

  test('un prorrateo normal (mismo ciclo: solo líneas proration=true) sigue sin contar', () => {
    const f = planInvoiceFacts(inv([
      line({ amount: -6000, proration: true, price: 'price_pro_m', start: CHANGE, end: CHANGE + 23 * DAY }),
      line({ amount: 15000, proration: true, price: 'price_ent_m', start: CHANGE, end: CHANGE + 23 * DAY }),
    ]), lookup);
    assert.equal(f.countsAsPlanInvoice, false);
    assert.equal(f.cycleChange, false);
  });

  test('subida del mismo ciclo justo después de renovar (cubre casi un mes completo): no cuenta', () => {
    const f = planInvoiceFacts(inv([
      line({ amount: -7880, proration: true, price: 'price_pro_m', start: CHANGE, end: CHANGE + 31 * DAY - 3600 }),
      line({ amount: 19850, proration: true, price: 'price_ent_m', start: CHANGE, end: CHANGE + 31 * DAY - 3600 }),
    ]), lookup);
    assert.equal(f.cycleChange, false);
    assert.equal(f.countsAsPlanInvoice, false);
  });

  test('sin precios configurados, o una línea que no cubre un ciclo completo, no cuenta', () => {
    assert.equal(planInvoiceFacts(monthlyToYearly).countsAsPlanInvoice, false);
    assert.equal(cycleChangeLine(inv([line({ amount: 5000, proration: false, price: 'price_pro_y', start: CHANGE, end: CHANGE + 30 * DAY })]), lookup), null);
    assert.equal(cycleChangeLine(inv([line({ amount: 5000, proration: false, price: 'price_unknown', start: CHANGE, end: YEAR_LATER })]), lookup), null);
  });

  test('si el crédito cubre todo el cargo (lo pagado = 0) no cuenta (Términos de socios §3: monto > 0)', () => {
    const f = planInvoiceFacts(inv([
      line({ amount: -70000, proration: true, price: 'price_pro_y', start: CHANGE, end: CHANGE + 300 * DAY }),
      line({ amount: 19900, proration: true, price: 'price_ent_m', start: CHANGE, end: Date.UTC(2027, 0, 15, 15) / 1000 }),
    ], { amount_paid: 0 }), lookup);
    assert.equal(f.cycleChange, true);
    assert.equal(f.countsAsPlanInvoice, false);
    assert.deepEqual([f.plan, f.interval], ['enterprise', 'monthly']);
  });

  test('coversFullInterval: mes, trimestre y año de calendario (1 día de tolerancia)', () => {
    const jan31 = Date.UTC(2027, 0, 31) / 1000;
    assert.equal(coversFullInterval(CHANGE, Date.UTC(2027, 0, 15, 15) / 1000, 'monthly'), true);
    assert.equal(coversFullInterval(CHANGE, Date.UTC(2027, 2, 15, 15) / 1000, 'quarterly'), true);
    assert.equal(coversFullInterval(CHANGE, YEAR_LATER, 'yearly'), true);
    assert.equal(coversFullInterval(jan31, Date.UTC(2027, 1, 28) / 1000, 'monthly'), true, 'como Stripe: 31 ene → 28 feb');
    assert.equal(coversFullInterval(CHANGE, CHANGE + 20 * DAY, 'monthly'), false);
  });
});
