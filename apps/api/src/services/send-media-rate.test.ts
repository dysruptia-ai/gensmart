/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { redis } from '../config/redis';
import { pool } from '../config/database';
import { handleSendMedia, MEDIA_RATE_LIMIT, mediaPausedMessage, type SendMediaContext } from './send-media.service';

// web-76a: Redis y Postgres falsos en memoria; canal web (sin llamadas a Meta).
const store = new Map<string, { value: string; expiresAt: number | null }>();
const logs: string[] = [];

const fakeRedis = redis as unknown as Record<string, unknown>;
fakeRedis['get'] = async (k: string) => store.get(k)?.value ?? null;
fakeRedis['set'] = async (k: string, v: string) => { store.set(k, { value: v, expiresAt: null }); return 'OK'; };
fakeRedis['incr'] = async (k: string) => {
  const n = Number(store.get(k)?.value ?? 0) + 1;
  store.set(k, { value: String(n), expiresAt: store.get(k)?.expiresAt ?? null });
  return n;
};
fakeRedis['expire'] = async (k: string, s: number) => {
  const e = store.get(k);
  if (e) e.expiresAt = Date.now() + s * 1000;
  return 1;
};
fakeRedis['ttl'] = async (k: string) => {
  const e = store.get(k);
  if (!e) return -2;
  if (e.expiresAt === null) return -1;
  return Math.ceil((e.expiresAt - Date.now()) / 1000);
};
(pool as unknown as Record<string, unknown>)['query'] = async (text: string, params?: unknown[]) => {
  if (text.includes('media_send_logs')) logs.push(String(params?.[7]));
  return { rows: [{ id: 'm1', created_at: new Date().toISOString() }], rowCount: 1 };
};

const URL_OK = 'https://93.184.215.14/foto.jpg'; // IP pública literal: sin DNS
const ctx: SendMediaContext = { conversationId: 'conv-1', agentId: 'agent-1', organizationId: 'org-1', channel: 'web' };

function primeValidation(url: string): void {
  // validateMediaUrl lee su caché de Redis; así no hace red.
  const hash = createHash('sha256').update(url).digest('hex');
  store.set(`media:validated:${hash}`, {
    value: JSON.stringify({ valid: true, mimeType: 'image/jpeg', sizeBytes: 1000 }),
    expiresAt: null,
  });
}

beforeEach(() => {
  store.clear();
  logs.length = 0;
  primeValidation(URL_OK);
});

test('límites nuevos: 15 por conversación / 10 min, 300 por agente / hora', () => {
  assert.equal(MEDIA_RATE_LIMIT.perConversation.maxSends, 15);
  assert.equal(MEDIA_RATE_LIMIT.perConversation.windowSeconds, 600);
  assert.equal(MEDIA_RATE_LIMIT.perAgent.maxSends, 300);
  assert.equal(MEDIA_RATE_LIMIT.perAgent.windowSeconds, 3600);
});

test('el envío 16 dentro de 10 minutos se rechaza', async () => {
  for (let i = 1; i <= 15; i++) {
    const r = await handleSendMedia({ type: 'image', url: URL_OK }, ctx);
    assert.equal(r.success, true, `envío ${i}: ${r.message}`);
  }
  const r16 = await handleSendMedia({ type: 'image', url: URL_OK }, ctx);
  assert.equal(r16.success, false);
  assert.match(r16.message, /Este envío no salió/);
  assert.match(r16.message, /en unos 10 minutos/);
  assert.equal(logs.at(-1), 'rejected_rate_limit');
  assert.equal(store.get('media:rate:conv:conv-1')?.value, '15');
});

test('un envío que falla la validación no suma', async () => {
  const bad = await handleSendMedia({ type: 'image', url: 'http://cdn.example.com/foto.jpg' }, ctx);
  assert.equal(bad.success, false);
  assert.equal(logs.at(-1), 'rejected_validation');
  assert.equal(store.get('media:rate:conv:conv-1'), undefined);
  assert.equal(store.get('media:rate:agent:agent-1'), undefined);
  const ok = await handleSendMedia({ type: 'image', url: URL_OK }, ctx);
  assert.equal(ok.success, true);
  assert.equal(store.get('media:rate:conv:conv-1')?.value, '1');
  assert.equal(store.get('media:rate:agent:agent-1')?.value, '1');
});

test('límite por agente: rechaza con los minutos que faltan', async () => {
  store.set('media:rate:agent:agent-1', { value: '300', expiresAt: Date.now() + 61_000 });
  const r = await handleSendMedia({ type: 'image', url: URL_OK }, ctx);
  assert.equal(r.success, false);
  assert.match(r.message, /en unos 2 minutos/);
});

test('el texto de rechazo no contiene "rate limit" ni "límite"', () => {
  for (const m of [1, 7, 60]) {
    const msg = mediaPausedMessage(m);
    assert.ok(!/rate limit/i.test(msg), msg);
    assert.ok(!/l[ií]mite/i.test(msg), msg);
    assert.match(msg, /describe con texto/);
  }
  assert.match(mediaPausedMessage(1), /en unos 1 minuto\./);
});
