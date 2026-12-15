import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isMetaWindowChannel, metaMessagingWindow, metaSendMode, metaWindowClosesAt } from './meta-window';

const H = 60 * 60 * 1000;
const now = Date.UTC(2026, 11, 15, 12, 0, 0);
const ago = (ms: number) => new Date(now - ms).toISOString();

test('metaMessagingWindow: bordes de 24 h y 7 días', () => {
  assert.equal(metaMessagingWindow(ago(0), now), 'standard');
  assert.equal(metaMessagingWindow(ago(24 * H - 1), now), 'standard');
  assert.equal(metaMessagingWindow(ago(24 * H), now), 'human_agent', 'justo 24 h ya no es estándar');
  assert.equal(metaMessagingWindow(ago(7 * 24 * H - 1), now), 'human_agent');
  assert.equal(metaMessagingWindow(ago(7 * 24 * H), now), 'closed', 'justo 7 días ya está cerrada');
  assert.equal(metaMessagingWindow(ago(30 * 24 * H), now), 'closed');
  assert.equal(metaMessagingWindow(now - 2 * H, new Date(now)), 'standard', 'acepta número y Date');
});

test('metaMessagingWindow: sin mensaje o fecha inválida → closed', () => {
  for (const v of [null, undefined, '', 'no-es-fecha', Number.NaN]) assert.equal(metaMessagingWindow(v, now), 'closed', String(v));
});

test('metaWindowClosesAt', () => {
  const last = ago(30 * H);
  assert.equal(metaWindowClosesAt(last)!.getTime(), now - 30 * H + 7 * 24 * H);
  assert.equal(metaWindowClosesAt(last, false)!.getTime(), now - 30 * H + 24 * H);
  assert.equal(metaWindowClosesAt(null), null);
  assert.equal(metaWindowClosesAt('basura'), null);
});

test('metaSendMode: el interruptor apagado bloquea human_agent', () => {
  assert.equal(metaSendMode('standard', false), 'standard');
  assert.equal(metaSendMode('standard', true), 'standard');
  assert.equal(metaSendMode('human_agent', true), 'human_agent');
  assert.equal(metaSendMode('human_agent', false), 'blocked');
  assert.equal(metaSendMode('closed', true), 'blocked');
  assert.equal(metaSendMode('closed', false), 'blocked');
});

test('isMetaWindowChannel', () => {
  assert.ok(isMetaWindowChannel('facebook'));
  assert.ok(isMetaWindowChannel('instagram'));
  for (const c of ['whatsapp', 'telegram', 'web', 'email', null]) assert.ok(!isMetaWindowChannel(c));
});
