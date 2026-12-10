/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-73: `purchase` de GA4 desde el webhook de Stripe. Sin red ni base de datos: `fetch` falso y una
 * tabla en memoria. Nada sale hacia Google.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Stripe from 'stripe';
import { gaClientIdSchema } from '@gensmart/shared';
import { GA4_MP_ENDPOINT, STRIPE_ZERO_DECIMAL_CURRENCIES, buildGa4PurchaseBody, stripeAmountToValue, saveGaClientId, sendGa4Purchase, type Ga4PurchaseDeps } from './ga4-purchase.service';

function invoice(over: Partial<Record<string, unknown>> = {}): Stripe.Invoice {
  return {
    id: 'in_123',
    customer: 'cus_x',
    amount_paid: 2900,
    currency: 'usd',
    billing_reason: 'subscription_cycle',
    discounts: [],
    total_discount_amounts: [],
    parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_x', metadata: { plan: 'starter', interval: 'monthly' } } },
    ...over,
  } as unknown as Stripe.Invoice;
}

interface Call {
  url: string;
  body: unknown;
}

/** Base en memoria: organizations.ga_client_id y ga4_purchase_events (clave = factura). */
function fakeEnv(opts: { clientId?: string | null; status?: number; fetchError?: Error; dbError?: boolean } = {}) {
  const claimed = new Map<string, string>();
  const calls: Call[] = [];
  const logs: string[] = [];
  const deps: Partial<Ga4PurchaseDeps> = {
    measurementId: 'G-TEST123',
    apiSecret: 'secret-xyz',
    timeoutMs: 50,
    log: (m) => logs.push(m),
    fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
      if (opts.fetchError) throw opts.fetchError;
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return new Response(null, { status: opts.status ?? 204 });
    }) as typeof fetch,
    query: (async <T>(text: string, params: unknown[] = []) => {
      if (opts.dbError) throw new Error('db down');
      if (text.startsWith('SELECT ga_client_id')) {
        const id = opts.clientId === undefined ? '123456789.1700000000' : opts.clientId;
        return { rows: [{ ga_client_id: id }] as unknown as T[], rowCount: 1 };
      }
      if (text.includes('INSERT INTO ga4_purchase_events')) {
        const key = String(params[0]);
        if (claimed.has(key)) return { rows: [] as T[], rowCount: 0 };
        claimed.set(key, 'pending');
        return { rows: [{ stripe_invoice_id: key }] as unknown as T[], rowCount: 1 };
      }
      if (text.startsWith('UPDATE ga4_purchase_events')) {
        claimed.set(String(params[0]), String(params[1]));
        return { rows: [] as T[], rowCount: 1 };
      }
      throw new Error(`unexpected query: ${text}`);
    }) as Ga4PurchaseDeps['query'],
  };
  return { deps, calls, logs, claimed };
}

test('cuerpo: transaction_id = factura, value = amount_paid/100, moneda en mayúsculas, items con el plan', () => {
  const body = buildGa4PurchaseBody(invoice({ amount_paid: 8700, currency: 'usd', billing_reason: 'subscription_cycle' }), '1.2');
  assert.equal(body.client_id, '1.2');
  assert.equal(body.events.length, 1);
  const ev = body.events[0]!;
  assert.equal(ev.name, 'purchase');
  assert.equal(ev.params.transaction_id, 'in_123');
  assert.equal(ev.params.value, 87);
  assert.equal(ev.params.currency, 'USD');
  assert.deepEqual(ev.params.items, [
    { item_id: 'starter', item_name: 'GenSmart Starter', item_category: 'subscription', item_variant: 'monthly', price: 87, quantity: 1 },
  ]);
});

test('envía una compra real (primer cobro tras la prueba / renovación) al endpoint de MP', async () => {
  const { deps, calls, claimed } = fakeEnv();
  assert.equal(await sendGa4Purchase(invoice(), 'org-1', deps), 'sent');
  assert.equal(calls.length, 1);
  const url = new URL(calls[0]!.url);
  assert.equal(`${url.origin}${url.pathname}`, GA4_MP_ENDPOINT);
  assert.equal(url.searchParams.get('measurement_id'), 'G-TEST123');
  assert.equal(url.searchParams.get('api_secret'), 'secret-xyz');
  assert.equal(claimed.get('in_123'), 'sent');
  // también el alta con cobro (sin prueba)
  const { deps: d2, calls: c2 } = fakeEnv();
  assert.equal(await sendGa4Purchase(invoice({ id: 'in_new', billing_reason: 'subscription_create' }), 'org-1', d2), 'sent');
  assert.equal(c2.length, 1);
});

test('idempotente por factura: el reintento de Stripe no se envía dos veces', async () => {
  const { deps, calls } = fakeEnv();
  assert.equal(await sendGa4Purchase(invoice(), 'org-1', deps), 'sent');
  assert.equal(await sendGa4Purchase(invoice(), 'org-1', deps), 'duplicate');
  assert.equal(calls.length, 1);
});

test('no envía: sin variables, factura de 0 (prueba), prorrateo, sin suscripción, sin client_id', async () => {
  const cases: Array<[string, Partial<Ga4PurchaseDeps>, Stripe.Invoice, string]> = [];
  const base = fakeEnv();
  cases.push(['sin measurement id', { ...base.deps, measurementId: '' }, invoice(), 'disabled']);
  cases.push(['sin api secret', { ...base.deps, apiSecret: '' }, invoice(), 'disabled']);
  cases.push(['0 USD (inicio de prueba)', base.deps, invoice({ amount_paid: 0, billing_reason: 'subscription_create' }), 'not_plan_invoice']);
  cases.push(['prorrateo', base.deps, invoice({ billing_reason: 'subscription_update' }), 'not_plan_invoice']);
  cases.push(['sin suscripción', base.deps, invoice({ parent: null, billing_reason: 'manual' }), 'not_plan_invoice']);
  for (const [name, deps, inv, expected] of cases) {
    assert.equal(await sendGa4Purchase(inv, 'org-1', deps), expected, name);
  }
  assert.equal(base.calls.length, 0);
  const none = fakeEnv({ clientId: null });
  assert.equal(await sendGa4Purchase(invoice(), 'org-1', none.deps), 'no_client_id');
  const bad = fakeEnv({ clientId: 'GA1.1.123.456' });
  assert.equal(await sendGa4Purchase(invoice(), 'org-1', bad.deps), 'no_client_id');
  assert.equal(none.calls.length + bad.calls.length, 0);
});

test('nunca lanza: error de red, timeout, HTTP no 2xx y base caída quedan en el log sin datos personales', async () => {
  const net = fakeEnv({ fetchError: new TypeError('fetch failed') });
  assert.equal(await sendGa4Purchase(invoice(), 'org-1', net.deps), 'failed');
  assert.equal(net.claimed.get('in_123'), 'failed');

  const timeout = fakeEnv({ fetchError: Object.assign(new Error('timed out'), { name: 'TimeoutError' }) });
  assert.equal(await sendGa4Purchase(invoice(), 'org-1', timeout.deps), 'failed');
  assert.match(timeout.logs[0]!, /timeout/);

  const http = fakeEnv({ status: 500 });
  assert.equal(await sendGa4Purchase(invoice(), 'org-1', http.deps), 'failed');

  const db = fakeEnv({ dbError: true });
  assert.equal(await sendGa4Purchase(invoice(), 'org-1', db.deps), 'failed');

  for (const line of [...net.logs, ...timeout.logs, ...http.logs, ...db.logs]) {
    assert.ok(!line.includes('123456789.1700000000'), 'sin client_id en el log');
    assert.ok(!line.includes('secret-xyz'), 'sin secreto en el log');
    assert.ok(!line.includes('org-1'), 'sin organización en el log');
  }
});

test('un timeout real corta la petición (fetch que no responde)', async () => {
  const { deps } = fakeEnv();
  const hanging = ((_url: string, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
    })) as unknown as typeof fetch;
  // AbortSignal.timeout no retiene el event loop: este timer lo mantiene vivo mientras se espera el corte
  const keepAlive = setTimeout(() => undefined, 5000);
  const started = Date.now();
  try {
    assert.equal(await sendGa4Purchase(invoice(), 'org-1', { ...deps, fetchImpl: hanging, timeoutMs: 30 }), 'failed');
    assert.ok(Date.now() - started < 2000);
  } finally {
    clearTimeout(keepAlive);
  }
});

test('gaClientIdSchema y saveGaClientId: solo <a>.<b>; lo demás se descarta sin error', async () => {
  assert.equal(gaClientIdSchema.parse('123456789.1700000000'), '123456789.1700000000');
  assert.equal(gaClientIdSchema.parse('GA1.1.123.456'), undefined);
  assert.equal(gaClientIdSchema.parse('<script>'), undefined);
  assert.equal(gaClientIdSchema.parse(12), undefined);
  assert.equal(gaClientIdSchema.parse(undefined), undefined);

  const saved: unknown[][] = [];
  const q = async (_t: string, p: unknown[]) => {
    saved.push(p);
    return {};
  };
  await saveGaClientId('org-1', undefined, q);
  await saveGaClientId('org-1', 'nope', q);
  await saveGaClientId('org-1', '42.17', q);
  assert.deepEqual(saved, [['org-1', '42.17']]);
});

test('web-76: factura en COP → value = amount_paid/100, currency COP y el mismo valor en items[].price', () => {
  const ev = buildGa4PurchaseBody(invoice({ amount_paid: 9900000, currency: 'cop' }), '1.2').events[0]!;
  assert.equal(ev.params.value, 99000);
  assert.equal(ev.params.currency, 'COP');
  assert.equal(ev.params.items[0]!.price, 99000);
});

test('web-76: moneda sin decimales (CLP) → no se divide entre 100', () => {
  const ev = buildGa4PurchaseBody(invoice({ amount_paid: 25000, currency: 'clp' }), '1.2').events[0]!;
  assert.equal(ev.params.value, 25000);
  assert.equal(ev.params.currency, 'CLP');
  assert.equal(ev.params.items[0]!.price, 25000);
});

test('web-76: lista de monedas sin decimales de Stripe', () => {
  for (const c of ['JPY', 'CLP', 'KRW', 'PYG', 'VND', 'BIF', 'DJF', 'GNF', 'KMF', 'MGA', 'RWF', 'UGX', 'VUV', 'XAF', 'XOF', 'XPF']) {
    assert.ok(STRIPE_ZERO_DECIMAL_CURRENCIES.has(c), c);
  }
  for (const c of ['USD', 'COP', 'EUR', 'MXN']) assert.equal(STRIPE_ZERO_DECIMAL_CURRENCIES.has(c), false, c);
  assert.equal(stripeAmountToValue(1000, 'jpy'), 1000);
  assert.equal(stripeAmountToValue(2900, 'usd'), 29);
});
