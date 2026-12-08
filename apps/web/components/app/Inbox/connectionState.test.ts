import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OFFLINE_NOTICE_DELAY_MS, applyConnection, initialConnection, isOnline, showOfflineNotice } from './connectionState';

const T0 = 1_000_000;

test('nunca conectó: aviso después del umbral, no antes (web-52b)', () => {
  let s = initialConnection(T0, false);
  assert.equal(isOnline(s), false);
  assert.equal(showOfflineNotice(s, T0 + OFFLINE_NOTICE_DELAY_MS - 1), false);
  s = applyConnection(s, 'connect_error', T0 + 1000);
  assert.equal(s.downSince, T0, 'los errores no reinician el reloj');
  assert.equal(showOfflineNotice(s, T0 + OFFLINE_NOTICE_DELAY_MS), true);
  s = applyConnection(s, 'connect', T0 + 9000);
  assert.equal(isOnline(s), true);
  assert.equal(showOfflineNotice(s, T0 + 9000), false, 'al conectar por primera vez desaparece');
});

test('ya conectado: un corte corto no avisa; uno largo sí; la red también cuenta', () => {
  let s = initialConnection(T0, true);
  assert.equal(showOfflineNotice(s, T0 + 60_000), false);
  s = applyConnection(s, 'disconnect', T0 + 1000);
  assert.equal(showOfflineNotice(s, T0 + 3000), false);
  assert.equal(showOfflineNotice(s, T0 + 5000), true);
  s = applyConnection(s, 'connect', T0 + 6000);
  s = applyConnection(s, 'network-off', T0 + 7000);
  assert.equal(isOnline(s), false);
  assert.equal(showOfflineNotice(s, T0 + 11_000), true);
  s = applyConnection(s, 'network-on', T0 + 12_000);
  assert.equal(isOnline(s), true);
});
