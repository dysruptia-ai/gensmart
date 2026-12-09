import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONSENT_COOKIE, CONSENT_POLICY_VERSION } from './consent';
import { gaClientIdWithConsent, parseGaClientId } from './ga-client-id';

const consent = (a: 0 | 1) => `${CONSENT_COOKIE}=${encodeURIComponent(`v=${CONSENT_POLICY_VERSION}&a=${a}&m=0`)}`;

test('parseGaClientId: GA1.1.<a>.<b> → <a>.<b>', () => {
  assert.equal(parseGaClientId('_ga=GA1.1.123456789.1700000000'), '123456789.1700000000');
  assert.equal(parseGaClientId('foo=1; _ga=GA1.2.42.17; bar=2'), '42.17');
  // otras cookies de GA4 (`_ga_<id>`) no cuentan
  assert.equal(parseGaClientId('_ga_ABC123=GS1.1.1700000000.1.1.1700000000.0.0.0'), null);
  assert.equal(parseGaClientId('_ga=algo-raro'), null);
  assert.equal(parseGaClientId('_ga=GA1.1.12a.34'), null);
  assert.equal(parseGaClientId(''), null);
});

test('gaClientIdWithConsent: sin analítica aceptada no devuelve nada', () => {
  const ga = '_ga=GA1.1.111.222';
  assert.equal(gaClientIdWithConsent(ga), null, 'sin gs_consent');
  assert.equal(gaClientIdWithConsent(`${ga}; ${consent(0)}`), null, 'analítica rechazada');
  assert.equal(gaClientIdWithConsent(`${ga}; ${consent(1)}`), '111.222');
  const old = `${CONSENT_COOKIE}=${encodeURIComponent('v=2000-01-01&a=1&m=1')}`;
  assert.equal(gaClientIdWithConsent(`${ga}; ${old}`), null, 'consentimiento de otra versión de la política');
});
