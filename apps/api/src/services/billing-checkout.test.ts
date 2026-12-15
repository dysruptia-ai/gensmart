/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * Paying during the GenSmart trial: checkoutTrialEnd and create-checkout with a simulated Stripe
 * client. No database, Redis or network.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import type Stripe from 'stripe';
import { TRIAL_DEFERRED_CHARGE_MIN_HOURS } from '@gensmart/shared';
import { CHRISTMAS_PROMO, acceptPromoCode } from '@gensmart/shared';
import { checkoutPromoCandidate, checkoutTrialEnd, listInvoices, runCreateCheckout, subscriptionBillingView, withTrialFlag, type CheckoutStripeClient, type InvoicesStripeClient } from './billing-checkout';

const NOW = new Date('2026-11-28T12:00:00.000Z');
const H = 60 * 60 * 1000;
const at = (ms: number): Date => new Date(NOW.getTime() + ms);

describe('checkoutTrialEnd', () => {
  test('threshold is 49 h', () => assert.equal(TRIAL_DEFERRED_CHARGE_MIN_HOURS, 49));

  test('10 days left → Unix seconds of the trial end', () => {
    const end = at(10 * 24 * H);
    assert.equal(checkoutTrialEnd(end, NOW), Math.floor(end.getTime() / 1000));
  });

  test('49 h left → timestamp', () => {
    const end = at(49 * H);
    assert.equal(checkoutTrialEnd(end, NOW), Math.floor(end.getTime() / 1000));
  });

  test('47 h left → null', () => assert.equal(checkoutTrialEnd(at(47 * H), NOW), null));
  test('expired trial → null', () => assert.equal(checkoutTrialEnd(at(-H), NOW), null));
  test('null input → null', () => assert.equal(checkoutTrialEnd(null, NOW), null));
});

interface Calls {
  sessions: Stripe.Checkout.SessionCreateParams[];
  updates: Array<{ id: string; params: Stripe.SubscriptionUpdateParams }>;
}

function fakeStripe(opts: {
  /** Active promotion codes in Stripe: code → id. */
  promos?: Record<string, string>;
  /** Stripe rejects the session when it carries `discounts` (restrictions). */
  rejectDiscounts?: boolean;
  /** promotionCodes.list fails (network). */
  listFails?: boolean;
} = {}): { client: CheckoutStripeClient; calls: Calls; metadata: Record<string, string>; lists: Stripe.PromotionCodeListParams[] } {
  const calls: Calls = { sessions: [], updates: [] };
  const lists: Stripe.PromotionCodeListParams[] = [];
  const metadata: Record<string, string> = { orgId: 'org-1', plan: 'starter', interval: 'monthly' };
  const sub = (): Stripe.Subscription =>
    ({ id: 'sub_1', status: 'trialing', schedule: null, metadata: { ...metadata }, items: { data: [{ id: 'si_1' }] } }) as unknown as Stripe.Subscription;
  const client: CheckoutStripeClient = {
    subscriptions: {
      retrieve: async () => sub(),
      update: async (id, params) => {
        calls.updates.push({ id, params });
        Object.assign(metadata, params.metadata as Record<string, string>);
        return sub();
      },
    },
    subscriptionSchedules: {
      create: async () => { throw new Error('not expected'); },
      retrieve: async () => { throw new Error('not expected'); },
      update: async () => { throw new Error('not expected'); },
      release: async () => { throw new Error('not expected'); },
    },
    invoices: { createPreview: async () => { throw new Error('not expected'); } },
    invoicePayments: { list: async () => ({ data: [] }) },
    checkout: {
      sessions: {
        create: async (params) => {
          calls.sessions.push(params);
          if (opts.rejectDiscounts && params.discounts) throw new Error('This promotion code cannot be redeemed');
          return { url: 'https://checkout.test/s' } as unknown as Stripe.Checkout.Session;
        },
      },
    },
    promotionCodes: {
      list: async (params) => {
        lists.push(params);
        if (opts.listFails) throw new Error('network');
        const id = params.code && params.active ? opts.promos?.[params.code] : undefined;
        return { data: id ? [{ id, active: true, code: params.code } as unknown as Stripe.PromotionCode] : [] };
      },
    },
  };
  return { client, calls, metadata, lists };
}

const base = {
  orgId: 'org-1',
  plan: 'pro' as const,
  interval: 'monthly' as const,
  priceId: 'price_pro_m',
  successUrl: 'https://app.test/ok',
  cancelUrl: 'https://app.test/no',
  getCustomerId: async () => 'cus_1',
  now: NOW,
  prices: {
    solo: { monthly: 'price_solo_m', quarterly: 'price_solo_q', yearly: 'price_solo_y' },
    starter: { monthly: 'price_starter_m', quarterly: 'price_starter_q', yearly: 'price_starter_y' },
    pro: { monthly: 'price_pro_m', quarterly: 'price_pro_q', yearly: 'price_pro_y' },
    enterprise: { monthly: 'price_ent_m', quarterly: 'price_ent_q', yearly: 'price_ent_y' },
  },
};

describe('create-checkout (simulated Stripe)', () => {
  test('trial org without subscription, 10 days left → session carries subscription_data.trial_end', async () => {
    const { client, calls } = fakeStripe();
    const end = at(10 * 24 * H);
    const r = await runCreateCheckout(client, { ...base, org: { stripe_subscription_id: null, trial_ends_at: end } });
    assert.deepEqual(r, { kind: 'checkout', url: 'https://checkout.test/s' });
    assert.equal(calls.sessions.length, 1);
    const s = calls.sessions[0]!;
    assert.equal(s.subscription_data?.trial_end, Math.floor(end.getTime() / 1000));
    assert.deepEqual(s.subscription_data?.metadata, { orgId: 'org-1', plan: 'pro', interval: 'monthly' });
    assert.deepEqual(s.metadata, { orgId: 'org-1', plan: 'pro', interval: 'monthly', type: 'subscription' });
    assert.equal(s.customer, 'cus_1');
  });

  test('same case with 1 day left → no trial_end (charged now)', async () => {
    const { client, calls } = fakeStripe();
    await runCreateCheckout(client, { ...base, org: { stripe_subscription_id: null, trial_ends_at: at(24 * H) } });
    assert.equal(calls.sessions.length, 1);
    assert.equal('trial_end' in (calls.sessions[0]!.subscription_data ?? {}), false);
  });

  test('trial_ends_at as ISO string is accepted', async () => {
    const { client, calls } = fakeStripe();
    const end = at(5 * 24 * H);
    await runCreateCheckout(client, { ...base, org: { stripe_subscription_id: null, trial_ends_at: end.toISOString() } });
    assert.equal(calls.sessions[0]!.subscription_data?.trial_end, Math.floor(end.getTime() / 1000));
  });

  test('org with a subscription in Stripe trial (trialing) → no session; immediate update and metadata.plan changes (web-87: as before)', async () => {
    const { client, calls, metadata } = fakeStripe();
    const r = await runCreateCheckout(client, {
      ...base,
      interval: 'yearly',
      org: { stripe_subscription_id: 'sub_1', trial_ends_at: at(10 * 24 * H) },
    });
    assert.equal(r.kind, 'updated');
    assert.equal(calls.sessions.length, 0);
    assert.equal(calls.updates.length, 1);
    assert.deepEqual(calls.updates[0]!.params.items, [{ id: 'si_1', price: 'price_pro_m' }]);
    assert.equal(metadata['plan'], 'pro');
    assert.equal(metadata['interval'], 'yearly');
    assert.equal(metadata['orgId'], 'org-1', 'orgId kept (Stripe merges metadata keys)');
  });

  test('same plan as the current one is allowed', async () => {
    const { client, calls } = fakeStripe();
    await runCreateCheckout(client, { ...base, plan: 'starter', org: { stripe_subscription_id: null, trial_ends_at: null } });
    assert.equal(calls.sessions.length, 1);
    assert.equal(calls.sessions[0]!.subscription_data?.metadata?.['plan'], 'starter');
  });
});

describe('listInvoices (web-57: amountDue)', () => {
  const inv = (over: Partial<Stripe.Invoice>): Stripe.Invoice =>
    ({
      id: 'in_1',
      number: 'GS-0001',
      amount_paid: 7900,
      amount_due: 7900,
      currency: 'usd',
      status: 'paid',
      description: null,
      created: 1764000000,
      period_start: 1764000000,
      period_end: 1766600000,
      invoice_pdf: 'https://pdf.test/1',
      hosted_invoice_url: 'https://hosted.test/1',
      ...over,
    }) as unknown as Stripe.Invoice;

  test('paid and open invoices carry amount and amountDue; the list asks for the customer and limit', async () => {
    const calls: Stripe.InvoiceListParams[] = [];
    const client: InvoicesStripeClient = {
      invoices: {
        list: async (params) => {
          calls.push(params);
          return { data: [inv({}), inv({ id: 'in_2', status: 'open', amount_paid: 0, amount_due: 21330 })] };
        },
      },
    };
    const out = await listInvoices(client, 'cus_1', 20);
    assert.equal(calls[0]?.customer, 'cus_1');
    assert.equal(calls[0]?.limit, 20);
    assert.equal(out.length, 2);
    assert.equal(out[0]?.amount, 7900);
    assert.equal(out[0]?.amountDue, 7900);
    assert.equal(out[1]?.status, 'open');
    assert.equal(out[1]?.amount, 0, 'amount stays amount_paid (unchanged shape)');
    assert.equal(out[1]?.amountDue, 21330);
    assert.equal(out[1]?.pdfUrl, 'https://pdf.test/1');
  });
});

// ── web-66b: código de promoción de la barra ──────────────────────────────

describe('create-checkout with a promotion code (web-66b)', () => {
  const trialOrg = { stripe_subscription_id: null, trial_ends_at: at(10 * 24 * H) };

  test('without a code: the customer may type one (allow_promotion_codes), also with trial_end', async () => {
    const { client, calls, lists } = fakeStripe();
    await runCreateCheckout(client, { ...base, org: trialOrg });
    assert.equal(calls.sessions[0]!.allow_promotion_codes, true);
    assert.ok(calls.sessions[0]!.subscription_data?.trial_end);
    assert.equal(calls.sessions[0]!.discounts, undefined);
    assert.equal(lists.length, 0);
  });

  test('active code in Stripe → discounts with its id, no allow_promotion_codes, trial_end kept', async () => {
    const { client, calls, lists } = fakeStripe({ promos: { NAVIDAD25: 'promo_123' } });
    await runCreateCheckout(client, { ...base, org: trialOrg, promoCode: 'NAVIDAD25' });
    assert.deepEqual(lists[0], { code: 'NAVIDAD25', active: true, limit: 1 });
    assert.deepEqual(calls.sessions[0]!.discounts, [{ promotion_code: 'promo_123' }]);
    assert.equal(calls.sessions[0]!.allow_promotion_codes, undefined);
    assert.ok(calls.sessions[0]!.subscription_data?.trial_end);
  });

  test('code not active in Stripe → checkout without discount, no error', async () => {
    const { client, calls } = fakeStripe({ promos: {} });
    const r = await runCreateCheckout(client, { ...base, org: trialOrg, promoCode: 'NAVIDAD25' });
    assert.equal(r.kind, 'checkout');
    assert.equal(calls.sessions.length, 1);
    assert.equal(calls.sessions[0]!.discounts, undefined);
    assert.equal(calls.sessions[0]!.allow_promotion_codes, true);
  });

  test('Stripe lookup fails → checkout without discount, no error', async () => {
    const { client, calls } = fakeStripe({ listFails: true });
    const r = await runCreateCheckout(client, { ...base, org: trialOrg, promoCode: 'NAVIDAD25' });
    assert.deepEqual(r, { kind: 'checkout', url: 'https://checkout.test/s' });
    assert.equal(calls.sessions[0]!.allow_promotion_codes, true);
  });

  test('Stripe rejects the session with the code → retried once without it', async () => {
    const { client, calls } = fakeStripe({ promos: { NAVIDAD25: 'promo_123' }, rejectDiscounts: true });
    const r = await runCreateCheckout(client, { ...base, org: trialOrg, promoCode: 'NAVIDAD25' });
    assert.deepEqual(r, { kind: 'checkout', url: 'https://checkout.test/s' });
    assert.equal(calls.sessions.length, 2);
    assert.equal(calls.sessions[1]!.discounts, undefined);
    assert.equal(calls.sessions[1]!.allow_promotion_codes, true);
  });

  test('existing subscription → price change, the code is not looked up', async () => {
    const { client, calls, lists } = fakeStripe({ promos: { NAVIDAD25: 'promo_123' } });
    const r = await runCreateCheckout(client, { ...base, org: { stripe_subscription_id: 'sub_1', trial_ends_at: null }, promoCode: 'NAVIDAD25' });
    assert.equal(r.kind, 'updated');
    assert.equal(calls.sessions.length, 0);
    assert.equal(lists.length, 0);
  });
});

describe('checkoutPromoCandidate + acceptPromoCode (web-66b)', () => {
  const W = { startsAt: '2026-12-10T00:00:00-05:00', endsAt: '2027-01-16T00:00:00-05:00' };
  const accept = (now: Date) => (raw: string | null | undefined) => acceptPromoCode(raw, 'NAVIDAD25', W, now.getTime());
  const dec = new Date('2026-12-20T12:00:00Z');

  test('dates are the ones GenSmart set (Dec 10, 2026 00:00 → Jan 15, 2027 23:59 Bogotá)', () => {
    assert.equal(CHRISTMAS_PROMO.startsAt, W.startsAt);
    assert.equal(CHRISTMAS_PROMO.endsAt, W.endsAt);
    assert.equal(Date.parse(W.endsAt), Date.parse('2027-01-16T04:59:59Z') + 1000, 'same instant as the Stripe expires_at (2027-01-16 04:59 UTC) + 1 min');
  });

  test('only the configured code, any case; nothing configured → nothing', () => {
    assert.equal(acceptPromoCode('navidad25', 'NAVIDAD25', W, dec.getTime()), 'NAVIDAD25');
    assert.equal(acceptPromoCode('OTRO', 'NAVIDAD25', W, dec.getTime()), null);
    assert.equal(acceptPromoCode('NAVIDAD25', '', W, dec.getTime()), null);
    assert.equal(acceptPromoCode('NAV IDAD;--', 'NAVIDAD25', W, dec.getTime()), null);
  });

  test('before the start, inside and after the end', () => {
    assert.equal(acceptPromoCode('NAVIDAD25', 'NAVIDAD25', W, Date.parse('2026-12-09T23:59:59-05:00')), null);
    assert.equal(acceptPromoCode('NAVIDAD25', 'NAVIDAD25', W, Date.parse('2026-12-10T00:00:00-05:00')), 'NAVIDAD25');
    assert.equal(acceptPromoCode('NAVIDAD25', 'NAVIDAD25', W, Date.parse('2027-01-15T23:59:00-05:00')), 'NAVIDAD25');
    assert.equal(acceptPromoCode('NAVIDAD25', 'NAVIDAD25', W, Date.parse('2027-01-16T00:00:00-05:00')), null);
  });

  test('request code first; else the saved one while not expired; nothing before the start', () => {
    const saved = { code: 'NAVIDAD25', expiresAt: W.endsAt };
    assert.equal(checkoutPromoCandidate('navidad25', { code: null, expiresAt: null }, accept(dec), dec), 'NAVIDAD25');
    assert.equal(checkoutPromoCandidate(undefined, saved, accept(dec), dec), 'NAVIDAD25');
    assert.equal(checkoutPromoCandidate('basura', saved, accept(dec), dec), 'NAVIDAD25');
    const jan17 = new Date('2027-01-17T12:00:00Z');
    assert.equal(checkoutPromoCandidate(undefined, saved, accept(jan17), jan17), null);
    const dec5 = new Date('2026-12-05T12:00:00Z');
    assert.equal(checkoutPromoCandidate('NAVIDAD25', { code: null, expiresAt: null }, accept(dec5), dec5), null);
  });
});

// ── web-73: cancelación durante la prueba pagada ─────────────────────────────
const TRIAL_END = Date.UTC(2026, 11, 24, 15, 0, 0) / 1000; // 24 dic. 2026
const PERIOD_END = Date.UTC(2027, 0, 24, 15, 0, 0) / 1000;
type ViewSub = Parameters<typeof subscriptionBillingView>[0];
const viewSub = (over: Partial<Record<keyof ViewSub, unknown>>): ViewSub =>
  ({
    status: 'trialing',
    trial_end: TRIAL_END,
    cancel_at: null,
    cancel_at_period_end: false,
    items: { data: [{ current_period_end: TRIAL_END }] },
    ...over,
  }) as unknown as ViewSub;

test('web-73: pagó en la prueba y no canceló → primer cobro', () => {
  assert.deepEqual(subscriptionBillingView(viewSub({})), {
    cancelAtPeriodEnd: false,
    cancelAt: null,
    firstChargeAt: '2026-12-24T15:00:00.000Z',
  });
});

test('web-73: canceló durante la prueba → cancelada con la fecha de Stripe (cancel_at o cancel_at_period_end)', () => {
  // Portal con `cancel_at_period_end` (Stripe rellena también `cancel_at` con el fin del periodo)
  const a = subscriptionBillingView(viewSub({ cancel_at_period_end: true, cancel_at: TRIAL_END }));
  assert.equal(a.cancelAtPeriodEnd, true);
  assert.equal(a.cancelAt, '2026-12-24T15:00:00.000Z');
  assert.equal(a.firstChargeAt, a.cancelAt, 'misma fecha que el primer cobro: termina ese día, sin cobro');
  // Solo `cancel_at_period_end`, sin `cancel_at`
  assert.equal(subscriptionBillingView(viewSub({ cancel_at_period_end: true })).cancelAt, '2026-12-24T15:00:00.000Z');
  // Solo `cancel_at` (versiones nuevas del portal)
  const c = subscriptionBillingView(viewSub({ cancel_at: TRIAL_END }));
  assert.equal(c.cancelAtPeriodEnd, true);
  assert.equal(c.cancelAt, '2026-12-24T15:00:00.000Z');
});

test('web-73: cancelada ya pagando → sin primer cobro, termina al fin del periodo', () => {
  const v = subscriptionBillingView(
    viewSub({ status: 'active', trial_end: null, cancel_at_period_end: true, items: { data: [{ current_period_end: PERIOD_END }] } })
  );
  assert.deepEqual(v, { cancelAtPeriodEnd: true, cancelAt: '2027-01-24T15:00:00.000Z', firstChargeAt: null });
});

test('web-73: reactivada en Stripe → vuelve el primer cobro', () => {
  assert.equal(subscriptionBillingView(viewSub({ cancel_at_period_end: false, cancel_at: null })).cancelAtPeriodEnd, false);
});

describe('web-76: success_url con trial=1 / trial=0', () => {
  const realSuccess = 'https://app.test/dashboard/billing?success=1&plan=pro&interval=monthly&session_id={CHECKOUT_SESSION_ID}';

  test('checkout con prueba (trial_end) → trial=1, sin tocar los parámetros existentes', async () => {
    const { client, calls } = fakeStripe();
    await runCreateCheckout(client, { ...base, successUrl: realSuccess, org: { stripe_subscription_id: null, trial_ends_at: at(10 * 24 * H) } });
    const s = calls.sessions[0]!;
    assert.ok(s.subscription_data?.trial_end);
    assert.equal(s.success_url, `${realSuccess}&trial=1`);
  });

  test('cobro inmediato (sin trial_end) → trial=0', async () => {
    const { client, calls } = fakeStripe();
    await runCreateCheckout(client, { ...base, successUrl: realSuccess, org: { stripe_subscription_id: null, trial_ends_at: at(24 * H) } });
    const s = calls.sessions[0]!;
    assert.equal('trial_end' in (s.subscription_data ?? {}), false);
    assert.equal(s.success_url, `${realSuccess}&trial=0`);
  });

  test('sin prueba en la base (trial_ends_at null) → trial=0; cancel_url sin cambios', async () => {
    const { client, calls } = fakeStripe();
    await runCreateCheckout(client, { ...base, org: { stripe_subscription_id: null, trial_ends_at: null } });
    assert.equal(calls.sessions[0]!.success_url, 'https://app.test/ok?trial=0');
    assert.equal(calls.sessions[0]!.cancel_url, 'https://app.test/no');
  });

  test('withTrialFlag: conserva las llaves de Stripe y el fragmento', () => {
    assert.equal(withTrialFlag('https://a.test/x?session_id={CHECKOUT_SESSION_ID}#h', true), 'https://a.test/x?session_id={CHECKOUT_SESSION_ID}&trial=1#h');
    assert.equal(withTrialFlag('https://a.test/x?', false), 'https://a.test/x?trial=0');
  });
});
