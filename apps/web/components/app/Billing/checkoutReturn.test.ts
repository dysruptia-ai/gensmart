import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startTrialFromReturn } from './checkoutReturn';
import { PRICING } from '@gensmart/shared';
import { trackStartTrialOnce } from '../../../lib/analytics';

const store = new Map<string, string>();
const fakeWindow = {
  dataLayer: [] as unknown[],
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
};
(globalThis as unknown as { window: typeof fakeWindow }).window = fakeWindow;
beforeEach(() => {
  fakeWindow.dataLayer.length = 0;
  store.clear();
});

const SID = 'cs_test_a1B2c3D4e5F6g7H8';
const back = (extra: string) => `?success=1&plan=pro&interval=monthly&session_id=${SID}${extra}`;

/** Lo mismo que hace BillingScreen al volver de Stripe. */
function onReturn(search: string) {
  const p = startTrialFromReturn(search);
  if (p) trackStartTrialOnce(p);
}

test('checkout con prueba (trial=1) → un start_trial', () => {
  onReturn(back('&trial=1'));
  assert.equal(fakeWindow.dataLayer.length, 1);
  assert.deepEqual(fakeWindow.dataLayer[0], { event: 'start_trial', plan: 'pro', interval: 'monthly', value: PRICING.pro.monthly, currency: 'USD', transaction_id: SID });
  onReturn(back('&trial=1'));
  assert.equal(fakeWindow.dataLayer.length, 1, 'recargar no repite');
});

test('cobro inmediato (trial=0) → ningún start_trial', () => {
  onReturn(back('&trial=0'));
  assert.equal(fakeWindow.dataLayer.length, 0);
});

test('URL vieja sin trial → ningún start_trial', () => {
  onReturn(back(''));
  assert.equal(fakeWindow.dataLayer.length, 0);
});

test('paquete de mensajes (addon_success, modo payment) → nada', () => {
  onReturn('?addon_success=1');
  onReturn('?addon_success=1&trial=1');
  assert.equal(fakeWindow.dataLayer.length, 0);
});
