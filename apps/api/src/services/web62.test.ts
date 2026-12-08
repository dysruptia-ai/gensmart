/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-62 (Grupo D): el widget del chat web.
 * - Siempre: `replyGate` (suspendida / límite / clave propia), `widgetPublicConfig` (accepts, colores,
 *   org_slug) y los textos al agente sin planes.
 * - Con WEB62_DB_TEST=1 (solo filas y claves propias, se borran al final; nunca llama a un modelo ni a Meta):
 *   1. GET config: activo, borrador, suspendido, canal apagado, Solo sin imágenes;
 *   2. POST message: deferred al 100 % y suspendida, handoff, clientMessageId sin duplicar, texto al agente;
 *   3. el worker guarda el mensaje (widget y WhatsApp) sin modelo ni uso, y no lo guarda dos veces;
 *      con una clave propia que cubre al proveedor sigue de largo.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Job } from 'bullmq';
import type { AddressInfo } from 'node:net';
import { replyGate, type ReplyGateOrg } from './reply-gate';
import {
  WIDGET_IMAGE_UNREADABLE,
  WIDGET_IMAGE_UNREADABLE_ALSO,
  WIDGET_VOICE_UNREADABLE,
  widgetAccepts,
  widgetPublicConfig,
} from './widget-config';

const org = (over: Partial<ReplyGateOrg> = {}): ReplyGateOrg => ({
  plan: 'pro',
  is_suspended: false,
  byo_openai_key_encrypted: null,
  byo_anthropic_key_encrypted: null,
  ...over,
});
const full = async () => ({ allowed: false, current: 10, limit: 10 });
const free = async () => ({ allowed: true, current: 1, limit: 10 });

test('replyGate: suspendida gana a todo, sin revisar el límite', async () => {
  let called = false;
  const g = await replyGate('o', org({ is_suspended: true }), 'openai', async () => {
    called = true;
    return free();
  });
  assert.deepEqual(g, { kind: 'suspended' });
  assert.equal(called, false);
});

test('replyGate: límite, cupo y clave propia', async () => {
  assert.deepEqual(await replyGate('o', org(), 'openai', full), { kind: 'usage_limit', current: 10, limit: 10 });
  assert.deepEqual(await replyGate('o', org(), 'openai', free), { kind: 'ok', byoCovered: false });
  const ent = org({ plan: 'enterprise', byo_openai_key_encrypted: 'enc' });
  assert.deepEqual(await replyGate('o', ent, 'openai', full), { kind: 'ok', byoCovered: true });
  assert.equal((await replyGate('o', ent, 'anthropic', full)).kind, 'usage_limit', 'la clave de OpenAI no cubre Anthropic');
});

test('config: accepts según el plan, colores y org_slug solo con «Funciona con GenSmart»', () => {
  assert.deepEqual(widgetAccepts('solo'), { images: false, voice: false });
  assert.deepEqual(widgetAccepts('pro'), { images: true, voice: true });
  const agent = { id: 'a1', name: 'Ventas', avatar_url: null, avatar_initials: null };
  const on = widgetPublicConfig(agent, { primary_color: '#FFD400' }, 'Hola', { plan: 'pro', slug: 'flores-ana' });
  assert.equal(on.available, true);
  assert.equal(on.org_slug, 'flores-ana');
  assert.equal(on.on_primary, '#0c1014');
  assert.equal(on.bubble_text_color, '#0c1014');
  const off = widgetPublicConfig(agent, { show_powered_by: false }, 'Hola', { plan: 'pro', slug: 'flores-ana' });
  assert.equal('org_slug' in off, false);
});

test('los textos al agente no hablan de planes ni de mejoras', () => {
  for (const t of [WIDGET_IMAGE_UNREADABLE, WIDGET_IMAGE_UNREADABLE_ALSO, WIDGET_VOICE_UNREADABLE]) {
    assert.doesNotMatch(t, /plan|upgrade|pro\b/i, t);
  }
});

const dbEnabled = process.env['WEB62_DB_TEST'] === '1';

// 1×1 PNG
const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

test('web-62 con la base', { skip: !dbEnabled }, async (t) => {
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const { redis } = await import('../config/redis');
  const { messageQueue } = await import('../config/queues');
  const { errorHandler } = await import('../middleware/errorHandler');
  const widgetRouter = (await import('../routes/widget')).default;
  const { processMessageForTests } = await import('../workers/message.worker');
  const express = (await import('express')).default;

  const fx = await startInboxFixture('iweb62');
  const app = express();
  app.use('/api/widget', widgetRouter);
  app.use(errorHandler);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/widget`;
  const spy = await fx.spyEmits();

  const keys: string[] = [];
  const convs: string[] = [];
  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const usageKey = (o: string) => `usage:${o}:${month}:messages`;

  const publishedAgent = async (orgId: string, webConfig: Record<string, unknown> = {}) => {
    const id = await fx.makeAgent(orgId, 'Widget');
    await fx.query(
      `UPDATE agents SET status = 'active', channels = '["web"]'::jsonb, web_config = $2::jsonb, message_buffer_seconds = 600 WHERE id = $1`,
      [id, JSON.stringify(webConfig)]
    );
    keys.push(`widget:config:v2:${id}`);
    return id;
  };
  const conversation = async (orgId: string, agentId: string, opts: { status?: string; channel?: string } = {}) => {
    const id = await fx.makeConversation(orgId, agentId, { status: opts.status });
    if (opts.channel) await fx.query('UPDATE conversations SET channel = $2 WHERE id = $1', [id, opts.channel]);
    convs.push(id);
    keys.push(`buffer:${id}`, `job_id:${id}`, `rl:widget:msg:${id}`);
    return id;
  };
  const getJson = async (p: string) => {
    const r = await fetch(`${base}${p}`);
    return { status: r.status, json: (await r.json()) as Record<string, unknown> };
  };
  const post = async (agentId: string, body: Record<string, unknown>) => {
    const r = await fetch(`${base}/${agentId}/message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: r.status, json: (await r.json()) as Record<string, unknown> };
  };
  const buffered = async (conv: string) => (await redis.lrange(`buffer:${conv}`, 0, -1)).map((s) => JSON.parse(s) as { content: string });
  const userMessages = async (conv: string) =>
    (await fx.query<{ content: string }>(`SELECT content FROM messages WHERE conversation_id = $1 AND role = 'user' ORDER BY created_at`, [conv])).rows;
  const runWorker = (conv: string, agentId: string, orgId: string) =>
    processMessageForTests({ data: { conversationId: conv, agentId, organizationId: orgId } } as unknown as Job<{
      conversationId: string;
      agentId: string;
      organizationId: string;
    }>);

  try {
    await t.test('1. config: available y accepts', async () => {
      const pro = await fx.makeOrg('pro');
      const active = await publishedAgent(pro, { primary_color: '#FFD400' });
      const r = await getJson(`/${active}/config`);
      assert.equal(r.status, 200);
      assert.equal(r.json['available'], true);
      assert.deepEqual(r.json['accepts'], { images: true, voice: true });
      assert.equal(r.json['on_primary'], '#0c1014');
      assert.equal(typeof r.json['org_slug'], 'string', 'con show_powered_by encendido');

      const off = await publishedAgent(pro, { show_powered_by: false });
      assert.equal('org_slug' in (await getJson(`/${off}/config`)).json, false, 'apagado: no expone el slug');

      const draft = await fx.makeAgent(pro, 'Borrador');
      keys.push(`widget:config:v2:${draft}`);
      const d = await getJson(`/${draft}/config`);
      assert.equal(d.status, 404);
      assert.equal(d.json['available'], false);
      assert.equal('name' in d.json, false);

      const missing = await getJson('/00000000-0000-4000-8000-000000000000/config');
      assert.equal(missing.status, 404);
      assert.equal(missing.json['available'], false);

      const noWeb = await publishedAgent(pro);
      await fx.query(`UPDATE agents SET channels = '[]'::jsonb WHERE id = $1`, [noWeb]);
      const nw = await getJson(`/${noWeb}/config`);
      assert.equal(nw.status, 403, 'canal apagado: el mismo 403 de siempre');
      assert.equal(nw.json['available'], false);

      const suspended = await fx.makeOrg('pro');
      await fx.query('UPDATE organizations SET is_suspended = true WHERE id = $1', [suspended]);
      const s = await getJson(`/${await publishedAgent(suspended)}/config`);
      assert.equal(s.status, 404);
      assert.deepEqual(Object.keys(s.json).sort(), ['available', 'error']);

      const solo = await fx.makeOrg('solo');
      const so = await getJson(`/${await publishedAgent(solo)}/config`);
      assert.deepEqual(so.json['accepts'], { images: false, voice: false });
    });

    await t.test('2. message: deferred, handoff, clientMessageId y texto al agente', async () => {
      // al 100 %: deferred, y el mensaje queda en el búfer como siempre
      const full100 = await fx.makeOrg('pro');
      const fAgent = await publishedAgent(full100);
      await redis.set(usageKey(full100), '999999', 'EX', 600);
      keys.push(usageKey(full100));
      const fConv = await conversation(full100, fAgent);
      const r1 = await post(fAgent, { sessionId: fConv, message: 'hola al 100' });
      assert.equal(r1.status, 200);
      assert.equal(r1.json['deferred'], true);
      assert.equal((await buffered(fConv)).length, 1);

      // suspendida: deferred
      const susp = await fx.makeOrg('pro');
      await fx.query('UPDATE organizations SET is_suspended = true WHERE id = $1', [susp]);
      const sAgent = await publishedAgent(susp);
      const sConv = await conversation(susp, sAgent);
      const r2 = await post(sAgent, { sessionId: sConv, message: 'hola suspendida' });
      assert.equal(r2.json['deferred'], true);
      assert.equal((await buffered(sConv)).length, 1);

      // tomada por una persona: handoff, sin deferred
      const tConv = await conversation(susp, sAgent, { status: 'human_takeover' });
      const r3 = await post(sAgent, { sessionId: tConv, message: 'hola persona' });
      assert.equal(r3.json['handoff'], true);
      assert.equal('deferred' in r3.json, false);

      // clientMessageId repetido: misma respuesta, un solo mensaje en el búfer
      const dConv = await conversation(susp, sAgent);
      const cmid = '3f0c6a8e-6f4b-4c2a-9b1a-1d2e3f4a5b6c';
      keys.push(`widget:cmid:${dConv}:${cmid}`);
      const a = await post(sAgent, { sessionId: dConv, message: 'una vez', clientMessageId: cmid });
      const b = await post(sAgent, { sessionId: dConv, message: 'una vez', clientMessageId: cmid });
      assert.deepEqual(b.json, a.json);
      assert.equal((await buffered(dConv)).length, 1, 'el reintento no se encola otra vez');
      assert.equal((await post(sAgent, { sessionId: dConv, message: 'x', clientMessageId: 'no-uuid' })).status, 400);

      // Solo: imagen y voz que el plan no admite → texto sin planes
      const solo = await fx.makeOrg('solo');
      await fx.query('UPDATE organizations SET is_suspended = true WHERE id = $1', [solo]); // nunca llega al modelo
      const soAgent = await publishedAgent(solo);
      const soConv = await conversation(solo, soAgent);
      await post(soAgent, { sessionId: soConv, image: PNG_1PX, imageMimeType: 'image/png' });
      await post(soAgent, { sessionId: soConv, audio: 'AAAA', audioMimeType: 'audio/webm' });
      const texts = (await buffered(soConv)).map((i) => i.content);
      assert.deepEqual(texts, [WIDGET_IMAGE_UNREADABLE, WIDGET_VOICE_UNREADABLE]);
      for (const text of texts) assert.doesNotMatch(text, /plan|upgrade/i);
    });

    await t.test('3. worker: guarda sin modelo ni uso (widget y WhatsApp), una sola vez', async () => {
      const cases: Array<{ name: string; setup: (o: string) => Promise<void>; event: string; channel?: string }> = [
        { name: 'suspendida (widget)', setup: async (o) => void (await fx.query('UPDATE organizations SET is_suspended = true WHERE id = $1', [o])), event: 'org:suspended' },
        { name: 'al 100 % (widget)', setup: async (o) => void (await redis.set(usageKey(o), '999999', 'EX', 600)), event: 'usage:limit_reached' },
        { name: 'suspendida (WhatsApp)', setup: async (o) => void (await fx.query('UPDATE organizations SET is_suspended = true WHERE id = $1', [o])), event: 'org:suspended', channel: 'whatsapp' },
        { name: 'al 100 % (WhatsApp)', setup: async (o) => void (await redis.set(usageKey(o), '999999', 'EX', 600)), event: 'usage:limit_reached', channel: 'whatsapp' },
      ];
      for (const c of cases) {
        const o = await fx.makeOrg('pro');
        keys.push(usageKey(o));
        await c.setup(o);
        const usageBefore = await redis.get(usageKey(o));
        const agentId = await publishedAgent(o);
        const conv = await conversation(o, agentId, { channel: c.channel });
        spy.reset();
        await redis.rpush(`buffer:${conv}`, JSON.stringify({ type: 'text', content: `guardado ${c.name}`, receivedAt: Date.now() }));
        await runWorker(conv, agentId, o);
        await runWorker(conv, agentId, o); // reintento del trabajo: el búfer ya está vacío

        const saved = (await userMessages(conv)).filter((m) => m.content.startsWith('guardado'));
        assert.equal(saved.length, 1, `${c.name}: se guarda una sola vez`);
        assert.equal(await redis.get(usageKey(o)), usageBefore, `${c.name}: no suma uso`);
        const events = spy.emits.map((e) => e.event);
        assert.ok(events.includes('message:new'), `${c.name}: aparece en vivo en la Bandeja`);
        assert.ok(events.includes('conversation:update'), c.name);
        assert.ok(events.includes(c.event), `${c.name}: ${c.event}`);
        const assistant = await fx.query(`SELECT 1 FROM messages WHERE conversation_id = $1 AND role = 'assistant'`, [conv]);
        assert.equal(assistant.rowCount, 0, `${c.name}: no responde`);
      }

      // clave propia que cubre al proveedor: pasa el límite (y el agente en borrador lo detiene en el paso 5)
      const { encrypt } = await import('../config/encryption');
      const ent = await fx.makeOrg('enterprise');
      keys.push(usageKey(ent));
      await redis.set(usageKey(ent), '999999', 'EX', 600);
      await fx.query('UPDATE organizations SET byo_openai_key_encrypted = $2 WHERE id = $1', [ent, encrypt('sk-web62-test')]);
      const entAgent = await publishedAgent(ent);
      const entConv = await conversation(ent, entAgent);
      const viaWidget = await post(entAgent, { sessionId: entConv, message: 'byo' });
      assert.equal('deferred' in viaWidget.json, false, 'BYO: el widget espera la respuesta');
      await redis.del(`buffer:${entConv}`);
      await fx.query(`UPDATE agents SET status = 'draft' WHERE id = $1`, [entAgent]);
      spy.reset();
      await redis.rpush(`buffer:${entConv}`, JSON.stringify({ type: 'text', content: 'guardado byo', receivedAt: Date.now() }));
      await runWorker(entConv, entAgent, ent);
      assert.equal(spy.emits.some((e) => e.event === 'usage:limit_reached'), false, 'BYO: no se detiene en el límite');
      assert.equal((await userMessages(entConv)).filter((m) => m.content === 'guardado byo').length, 0, 'BYO: no se guarda por el camino sin respuesta');
    });
  } finally {
    for (const conv of convs) {
      const jobId = await redis.get(`job_id:${conv}`);
      if (jobId) await (await messageQueue.getJob(jobId))?.remove().catch(() => undefined);
    }
    if (keys.length) await redis.del(...keys);
    server.close();
    await fx.cleanup();
    await messageQueue.close();
    redis.disconnect();
  }
});
