import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONSENT_COOKIE, CONSENT_POLICY_VERSION, type StoredConsent } from './consent';
import { consentWithdrawn, needsLoadCheck } from './ga-consent-sync';

const c = (analytics: boolean): StoredConsent => ({ version: CONSENT_POLICY_VERSION, analytics, ads: false });
const cookie = (a: 0 | 1, v = CONSENT_POLICY_VERSION) => `${CONSENT_COOKIE}=${encodeURIComponent(`v=${v}&a=${a}&m=0`)}`;

test('consentWithdrawn: retirar o rechazar la analítica borra; aceptar o no cambiar, no', () => {
  const yes = c(true);
  const no = c(false);
  assert.equal(consentWithdrawn(yes, no), true, 'retira');
  assert.equal(consentWithdrawn(null, no), true, 'rechaza la primera vez');
  assert.equal(consentWithdrawn(no, c(false)), true, 'vuelve a guardar sin analítica (idempotente)');
  assert.equal(consentWithdrawn(no, yes), false, 'acepta');
  assert.equal(consentWithdrawn(no, no), false, 'mismo estado (otro aviso del store)');
  assert.equal(consentWithdrawn(yes, null), false);
});

test('needsLoadCheck: solo con la analítica aceptada y vigente no se revisa', () => {
  assert.equal(needsLoadCheck(''), true, 'sin elegir');
  assert.equal(needsLoadCheck(cookie(0)), true, 'rechazada');
  assert.equal(needsLoadCheck(cookie(1, '2000-01-01')), true, 'de otra versión de la política');
  assert.equal(needsLoadCheck(cookie(1)), false, 'aceptada');
});
