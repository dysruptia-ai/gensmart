import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metaComposerNotice, sentWithHumanAgentTag } from './metaWindow';

const H = 60 * 60 * 1000;
const now = Date.UTC(2026, 11, 15, 12);
const ago = (h: number) => new Date(now - h * H).toISOString();
const base = { channel: 'facebook', humanAgentEnabled: true, now };

test('menos de 24 h: sin aviso', () => {
  assert.equal(metaComposerNotice({ ...base, lastCustomerMessageAt: ago(2) }), null);
  assert.equal(metaComposerNotice({ ...base, humanAgentEnabled: false, lastCustomerMessageAt: ago(23) }), null);
});

test('24 h a 7 días: aviso de agente humano si está encendido; si no, cerrada', () => {
  assert.deepEqual(metaComposerNotice({ ...base, channel: 'instagram', lastCustomerMessageAt: ago(30) }), {
    kind: 'human_agent',
    closesAt: new Date(now - 30 * H + 7 * 24 * H).toISOString(),
  });
  assert.deepEqual(metaComposerNotice({ ...base, humanAgentEnabled: false, lastCustomerMessageAt: ago(30) }), { kind: 'closed', reason: '24h' });
});

test('7 días o más, o sin mensaje del cliente: cerrada', () => {
  assert.deepEqual(metaComposerNotice({ ...base, lastCustomerMessageAt: ago(7 * 24) }), { kind: 'closed', reason: '7d' });
  assert.deepEqual(metaComposerNotice({ ...base, lastCustomerMessageAt: null }), { kind: 'closed', reason: '24h' });
});

test('el 409 del servidor cierra aunque el reloj diga otra cosa', () => {
  assert.deepEqual(metaComposerNotice({ ...base, lastCustomerMessageAt: ago(30), closedByServer: true }), { kind: 'closed', reason: '7d' });
  assert.deepEqual(metaComposerNotice({ ...base, humanAgentEnabled: false, lastCustomerMessageAt: ago(23), closedByServer: true }), { kind: 'closed', reason: '24h' });
});

test('WhatsApp, Telegram y web no usan este aviso', () => {
  for (const channel of ['whatsapp', 'telegram', 'web', 'email']) {
    assert.equal(metaComposerNotice({ ...base, channel, lastCustomerMessageAt: ago(30 * 24) }), null, channel);
  }
});

test('sentWithHumanAgentTag', () => {
  assert.ok(sentWithHumanAgentTag({ metaTag: 'HUMAN_AGENT' }));
  assert.ok(!sentWithHumanAgentTag({}));
  assert.ok(!sentWithHumanAgentTag(null));
});
