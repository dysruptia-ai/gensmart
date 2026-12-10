import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type Stripe from 'stripe';
import { paymentMissingFrom, wabaPaymentWarning, PENDING_SUSPECT_MS } from './whatsapp-waba-payment.service';
import { subscriptionCancelAt } from './billing-checkout';

// ── Punto 6: método de pago del WABA ──
test('Meta: error de pago en health_status → falta el pago', () => {
  assert.equal(
    paymentMissingFrom({ health_status: { can_send_message: 'BLOCKED', entities: [{ errors: [{ error_code: 141006, error_description: 'Payment method issue' }] }] } }),
    true
  );
  assert.equal(paymentMissingFrom({ health_status: { entities: [{ errors: [{ error_code: 1, error_description: 'There is an error with the payment method' }] }] } }), true);
});

test('Meta: primary_funding_id vacío → falta el pago; con valor → no', () => {
  assert.equal(paymentMissingFrom({ primary_funding_id: null, health_status: { can_send_message: 'AVAILABLE' } }), true);
  assert.equal(paymentMissingFrom({ primary_funding_id: '123', health_status: { can_send_message: 'AVAILABLE' } }), false);
});

test('Meta sin datos de pago → no se sabe', () => {
  assert.equal(paymentMissingFrom(null), null);
  assert.equal(paymentMissingFrom({}), null);
});

test('decisión del aviso', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  const old = new Date(now - PENDING_SUSPECT_MS - 1000).toISOString();
  const recent = new Date(now - 60 * 60 * 1000).toISOString();
  assert.equal(wabaPaymentWarning(true, [], now), 'missing');
  assert.equal(wabaPaymentWarning(false, [old], now), null);
  assert.equal(wabaPaymentWarning(null, [old], now), 'possible');
  assert.equal(wabaPaymentWarning(null, [recent], now), null);
  assert.equal(wabaPaymentWarning(null, [], now), null);
});

test('el listado de plantillas manda paymentWarning con caché (no consulta Meta en cada carga)', () => {
  const src = readFileSync(join(__dirname, 'whatsapp-waba-payment.service.ts'), 'utf8');
  assert.match(src, /redis\.get\(key\)/);
  assert.match(src, /WABA_PAYMENT_CACHE_SECONDS/);
  const tpl = readFileSync(join(__dirname, 'whatsapp-templates.service.ts'), 'utf8');
  assert.match(tpl, /paymentWarning: wabaPaymentWarning\(missing, pending\)/);
});

// ── Punto 7: cancel_at ──
type Sub = Pick<Stripe.Subscription, 'status' | 'trial_end' | 'cancel_at' | 'cancel_at_period_end' | 'items'>;
const items = (end: number) => ({ data: [{ current_period_end: end }] }) as unknown as Stripe.Subscription['items'];
const dec24 = Date.parse('2026-12-24T00:00:00Z') / 1000;

test('cancelada durante la prueba (cancel_at_period_end) → cancel_at = fin de la prueba', () => {
  const sub: Sub = { status: 'trialing', trial_end: dec24, cancel_at: null, cancel_at_period_end: true, items: items(dec24) };
  assert.equal(subscriptionCancelAt(sub)?.toISOString(), '2026-12-24T00:00:00.000Z');
});

test('cancel_at con fecha → esa fecha', () => {
  const sub: Sub = { status: 'active', trial_end: null, cancel_at: dec24, cancel_at_period_end: false, items: items(dec24 + 999) };
  assert.equal(subscriptionCancelAt(sub)?.toISOString(), '2026-12-24T00:00:00.000Z');
});

test('reactivada → null (se borra)', () => {
  const sub: Sub = { status: 'trialing', trial_end: dec24, cancel_at: null, cancel_at_period_end: false, items: items(dec24) };
  assert.equal(subscriptionCancelAt(sub), null);
});

test('el webhook guarda cancel_at y lo borra al cancelar del todo; la migración existe', () => {
  const src = readFileSync(join(__dirname, 'stripe.service.ts'), 'utf8');
  assert.match(src, /cancel_at = CASE WHEN \$8 THEN \$9::timestamptz ELSE cancel_at END/);
  assert.equal((src.match(/cancelAt: subscriptionCancelAt\(sub\)/g) ?? []).length, 2);
  const mig = readFileSync(join(__dirname, '../db/migrations/100_org-cancel-at.sql'), 'utf8');
  assert.match(mig, /ADD COLUMN IF NOT EXISTS cancel_at TIMESTAMPTZ/);
  const admin = readFileSync(join(__dirname, 'admin-orgs.service.ts'), 'utf8');
  assert.match(admin, /cancelAt: r\.status === 'paying' \? r\.cancel_at : null/);
});
