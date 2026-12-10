import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { EVENTS, analyticsSlug, cleanParams, newsletterSourceSlug, track, trackStartTrialOnce } from './analytics';

const store = new Map<string, string>();
const fakeWindow = {
  dataLayer: [] as unknown[],
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  },
};
// analytics.ts solo toca `window` al llamarse, no al importarse
(globalThis as unknown as { window: typeof fakeWindow }).window = fakeWindow;

beforeEach(() => {
  fakeWindow.dataLayer.length = 0;
  store.clear();
});

test('track nunca manda datos personales: lo que no está en la lista se descarta', () => {
  track('sign_up', {
    method: 'email',
    flow: 'normal',
    promo: 'no',
    // @ts-expect-error: parámetros que no son del evento
    email: 'ana@example.com',
    name: 'Ana',
    phone: '+573001234567',
    user_id: 'u-1',
  });
  assert.deepEqual(fakeWindow.dataLayer, [{ event: 'sign_up', method: 'email', flow: 'normal', promo: 'no' }]);
});

test('track descarta valores con formato inválido aunque la clave sea válida', () => {
  assert.deepEqual(cleanParams('newsletter_subscribe', { source: 'ana@example.com' }), {});
  assert.deepEqual(cleanParams('contact_sales', { type: 'Hola, quiero una demo' }), {});
  assert.deepEqual(cleanParams('sign_up', { promo: 'sí' }), {});
  assert.deepEqual(cleanParams('begin_checkout', { plan: 'pro', interval: 'monthly', value: 79, currency: 'USD' }), {
    plan: 'pro',
    interval: 'monthly',
    value: 79,
    currency: 'USD',
  });
  assert.deepEqual(cleanParams('email_verified', { email: 'ana@example.com' }), {});
});

test('start_trial una sola vez por sesión de Stripe (aunque recargue)', () => {
  const p = { plan: 'pro', interval: 'yearly', value: 758.4, currency: 'USD', transaction_id: 'cs_test_a1B2c3D4e5F6g7' };
  assert.equal(trackStartTrialOnce(p), true);
  assert.equal(trackStartTrialOnce(p), false);
  assert.equal(fakeWindow.dataLayer.length, 1);
  assert.deepEqual(fakeWindow.dataLayer[0], { event: 'start_trial', ...p });
  assert.equal(trackStartTrialOnce({ ...p, transaction_id: 'cus_123' }), false);
  assert.equal(trackStartTrialOnce({ ...p, transaction_id: 'cs_test_otraSesion12345' }), true);
});

test('purchase no sale del navegador (web-73): solo start_trial', () => {
  assert.equal('purchase' in EVENTS, false);
  assert.deepEqual(Object.keys(EVENTS.start_trial), ['plan', 'interval', 'value', 'currency', 'transaction_id']);
});

test('analyticsSlug: minúsculas, sin tildes, con guiones', () => {
  assert.equal(analyticsSlug('Agente de Ventas — Clínica'), 'agente-de-ventas-clinica');
  assert.equal(analyticsSlug('WooCommerce Sales Agent'), 'woocommerce-sales-agent');
});

test('web-77: newsletter_subscribe conserva el source de categoría y artículo del blog', () => {
  assert.deepEqual(cleanParams('newsletter_subscribe', { source: 'blog-category-whatsapp' }), { source: 'blog-category-whatsapp' });
  const post = 'blog-post-como-responder-whatsapp-con-un-agente-de-ia-en-tu-negocio';
  assert.ok(post.length > 40);
  assert.deepEqual(cleanParams('newsletter_subscribe', { source: post }), { source: post });
  assert.equal(newsletterSourceSlug('blog-category:whatsapp'), 'blog-category-whatsapp');
  assert.equal(newsletterSourceSlug('blog-post:mi-slug'), 'blog-post-mi-slug');
  assert.equal(newsletterSourceSlug('blog-index'), 'blog-index');
  assert.deepEqual(cleanParams('newsletter_subscribe', { source: 'blog-category:whatsapp' }), {});
});
