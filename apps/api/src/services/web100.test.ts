/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-100: la coexistencia de WhatsApp es de Pro y Enterprise (y del agente demo de socios).
 * - Siempre: la bandera por plan.
 * - Con WEB100_DB_TEST=1: base y Redis locales. Nunca llama a Meta ni a un modelo: cualquier `fetch` que no
 *   sea a las rutas locales queda registrado y falla.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Job } from 'bullmq';
import { PARTNER_PLAN_LIMITS, PLAN_LIMITS, limitsForAgent, planLimitsOf } from '@gensmart/shared';

test('planes: whatsappCoexistence solo en Pro y Enterprise; socio y demo con todo', () => {
  assert.equal(PLAN_LIMITS.solo.whatsappCoexistence, false);
  assert.equal(PLAN_LIMITS.starter.whatsappCoexistence, false);
  assert.equal(PLAN_LIMITS.pro.whatsappCoexistence, true);
  assert.equal(PLAN_LIMITS.enterprise.whatsappCoexistence, true);
  assert.equal(PARTNER_PLAN_LIMITS.whatsappCoexistence, true);
  assert.equal(limitsForAgent('solo', { partner_demo_of: 'p1' }).whatsappCoexistence, true);
  assert.equal(limitsForAgent('partner', { partner_demo_of: 'p1' }).whatsappCoexistence, true);
  assert.equal(limitsForAgent('starter', null).whatsappCoexistence, false);
  assert.equal(planLimitsOf('desconocido').whatsappCoexistence, false);
  // La conexión normal de WhatsApp sigue en todos los planes
  for (const p of ['solo', 'starter', 'pro', 'enterprise'] as const) assert.ok(PLAN_LIMITS[p].channels.includes('whatsapp'), p);
});

const dbEnabled = process.env['WEB100_DB_TEST'] === '1';

test('web-100 con la base', { skip: !dbEnabled }, async (t) => {
  process.env['WHATSAPP_FAKE_SEND'] = 'true';
  const { startInboxFixture, errorCode } = await import('./inbox-test-fixture');
  const { redis } = await import('../config/redis');
  const { humanIdleQueue, messageQueue, coexistenceSyncQueue, scoringQueue } = await import('../config/queues');
  const echoSvc = await import('./coexistence-echo.service');
  const { dispatchWhatsAppWebhook } = await import('../routes/whatsapp');
  const { processMessageForTests } = await import('../workers/message.worker');
  const { encryptAccessToken } = await import('./whatsapp.service');
  const { humanIdleDeps } = await import('../workers/human-idle.worker');

  const fx = await startInboxFixture('iweb100');
  await fx.spyEmits();
  const q = fx.query;
  const external: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
    external.push(url.split('?')[0]!);
    throw new Error('Unexpected external fetch in test');
  }) as typeof fetch;

  let seq = 0;
  const coexConfig = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    connected: true, connection_mode: 'coexistence', phone_number_id: `100${Date.now()}${++seq}`, waba_id: `w100${seq}`,
    access_token_encrypted: encryptAccessToken('token-de-prueba'), display_phone: '+57 300 0000100', verified_name: 'Tienda',
    coexistence_connected_at: new Date().toISOString(),
    coexistence_sync: { contacts: { status: 'completed' }, history: { status: 'failed', error: '1: x' } },
    ...extra,
  });
  const makeWaAgent = async (orgId: string, cfg: Record<string, unknown> = {}): Promise<string> => {
    const id = await fx.makeAgent(orgId, 'WA');
    await q(`UPDATE agents SET status = 'active', channels = '["whatsapp"]'::jsonb, message_buffer_seconds = 600, whatsapp_config = $2::jsonb WHERE id = $1`, [id, JSON.stringify(cfg)]);
    return id;
  };
  const cfgOf = async (id: string) => (await q<{ c: Record<string, unknown> }>('SELECT whatsapp_config AS c FROM agents WHERE id = $1', [id])).rows[0]!.c;
  const signup = (token: string, agentId: string) => fx.call(token, 'POST', '/whatsapp/coexistence-signup-complete', { agentId, fbCode: 'code' });
  const retry = (token: string, agentId: string) => fx.call(token, 'POST', `/whatsapp/coexistence-sync/${agentId}/retry`, {});
  const status = (token: string, agentId: string) => fx.call(token, 'GET', `/whatsapp/status/${agentId}`);
  const convIds: string[] = [];
  let partnerId: string | null = null;

  try {
    for (const plan of ['solo', 'starter'] as const) {
      await t.test(`${plan}: 403 PLAN_LIMIT en conectar y reintentar, sin llamar a Meta ni tocar el agente`, async () => {
        const org = await fx.makeOrg(plan);
        const owner = await fx.makeUser(org, `Duena${plan}`, 'owner');
        const agent = await makeWaAgent(org);
        const res = await signup(owner.token, agent);
        assert.equal(res.status, 403);
        assert.equal(errorCode(res), 'PLAN_LIMIT');
        assert.deepEqual(await cfgOf(agent), {});
        const down = await makeWaAgent(org, coexConfig());
        const before = await cfgOf(down);
        const r2 = await retry(owner.token, down);
        assert.equal(r2.status, 403);
        assert.equal(errorCode(r2), 'PLAN_LIMIT');
        assert.deepEqual(await cfgOf(down), before);
        assert.equal((await status(owner.token, agent)).json['coexistenceAvailable'], false);
        // La conexión normal no se bloquea por plan: llega a validar los datos (o la configuración del servidor)
        const normal = await fx.call(owner.token, 'POST', '/whatsapp/connect', { agentId: agent });
        assert.notEqual(normal.status, 403);
        assert.deepEqual(external, []);
      });
    }

    await t.test('pro y enterprise: pasan la puerta del plan; coexistenceAvailable true', async () => {
      for (const plan of ['pro', 'enterprise'] as const) {
        const org = await fx.makeOrg(plan);
        const owner = await fx.makeUser(org, `Duena${plan}`, 'owner');
        const connected = await makeWaAgent(org, { connected: true, phone_number_id: `100${Date.now()}${++seq}`, display_phone: '1', verified_name: 'x' });
        assert.equal(errorCode(await signup(owner.token, connected)), 'AGENT_ALREADY_CONNECTED');
        assert.equal(errorCode(await retry(owner.token, connected)), 'NOT_COEXISTENCE');
        assert.equal((await status(owner.token, connected)).json['coexistenceAvailable'], true);
      }
    });

    await t.test('agente demo de un socio: disponible aunque la organización sea solo', async () => {
      const org = await fx.makeOrg('solo');
      const owner = await fx.makeUser(org, 'Socia', 'owner');
      const agent = await makeWaAgent(org, { connected: true, phone_number_id: `100${Date.now()}${++seq}`, display_phone: '1', verified_name: 'x' });
      partnerId = (await q<{ id: string }>(
        `INSERT INTO partners (user_id, code, status, display_name, country, promotion_plan, language, terms_version, terms_accepted_at)
         VALUES ($1, $2, 'approved', 'Socia W100', 'CO', 'x', 'es', 'v1', NOW()) RETURNING id`,
        [owner.id, Array.from({ length: 10 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join('')],
      )).rows[0]!.id;
      await q('UPDATE agents SET partner_demo_of = $2 WHERE id = $1', [agent, partnerId]);
      assert.equal((await status(owner.token, agent)).json['coexistenceAvailable'], true);
      assert.equal(errorCode(await signup(owner.token, agent)), 'AGENT_ALREADY_CONNECTED');
    });

    await t.test('ya en coexistencia y baja a starter o solo: sigue conectado, con ecos, pausa y retoma', async () => {
      const org = await fx.makeOrg('pro');
      const owner = await fx.makeUser(org, 'Baja', 'owner');
      const agent = await makeWaAgent(org, coexConfig());
      const before = await cfgOf(agent);
      let n = 0;
      for (const plan of ['starter', 'solo'] as const) {
        await q('UPDATE organizations SET plan = $2 WHERE id = $1', [org, plan]);
        const st = (await status(owner.token, agent)).json;
        assert.equal(st['connected'], true, plan);
        assert.equal(st['connectionMode'], 'coexistence');
        assert.equal(st['coexistenceAvailable'], false);
        assert.deepEqual(await cfgOf(agent), before, 'la conexión no se toca');

        // Eco del dueño por el webhook → mensaje human y ventana de pausa
        const phone = `57320000000${++n}`;
        const wamid = `wamid.W100.${Date.now()}.${n}`;
        await dispatchWhatsAppWebhook({ entry: [{ id: 'w', changes: [{ field: 'smb_message_echoes', value: {
          messaging_product: 'whatsapp',
          metadata: { phone_number_id: before['phone_number_id'], display_phone_number: '573000000100' },
          message_echoes: [{ from: '573000000100', to: phone, id: wamid, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'Ya te atiendo' } }],
        } }] }] });
        const m = (await q<{ role: string; conversation_id: string; until: Date | null }>(
          `SELECT m.role, m.conversation_id, c.human_active_until AS until FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.external_id = $1`, [wamid])).rows[0]!;
        convIds.push(m.conversation_id);
        assert.equal(m.role, 'human');
        assert.ok(m.until && new Date(m.until).getTime() > Date.now(), 'el agente queda en pausa');

        // Escribe el cliente con la pausa activa: se guarda y el agente calla
        await redis.rpush(`buffer:${m.conversation_id}`, JSON.stringify({ type: 'text', content: '¿Y el envío?', receivedAt: Date.now() }));
        const data = { conversationId: m.conversation_id, agentId: agent, organizationId: org };
        await processMessageForTests({ data } as unknown as Job<typeof data>);
        const roles = (await q<{ role: string }>('SELECT role FROM messages WHERE conversation_id = $1 ORDER BY created_at, id', [m.conversation_id])).rows.map((r) => r.role);
        assert.deepEqual([...roles].sort(), ['human', 'user']);
        assert.deepEqual(external, [], 'sin llamar al modelo');

        // Vence la ventana: el agente retoma lo pendiente
        await q(`UPDATE messages SET created_at = NOW() + interval '1 second' WHERE conversation_id = $1 AND role = 'user'`, [m.conversation_id]);
        await q(`UPDATE conversations SET human_active_until = NOW() - interval '1 second' WHERE id = $1`, [m.conversation_id]);
        let enqueued = 0;
        const outcome = await echoSvc.handleHumanIdle(data, { ...humanIdleDeps, hasBufferedJob: async () => false, enqueuePendingReply: async () => { enqueued += 1; } });
        assert.equal(outcome, 'reply_enqueued');
        assert.equal(enqueued, 1);
      }
      // El tiempo de espera y "Que el agente retome ahora" tampoco dependen del plan
      assert.equal((await fx.call(owner.token, 'PUT', `/whatsapp/coexistence-settings/${agent}`, { humanIdleMinutes: 15 })).status, 200);
      assert.equal((await fx.call(owner.token, 'POST', `/conversations/${convIds[0]}/resume-agent`)).status, 200);
    });
  } finally {
    globalThis.fetch = realFetch;
    for (const conv of convIds) {
      const j = await humanIdleQueue.getJob(`human-idle-${conv}`);
      if (j) await j.remove().catch(() => {});
      await redis.del(`buffer:${conv}`, `job_id:${conv}`);
    }
    if (partnerId) {
      await q('UPDATE agents SET partner_demo_of = NULL WHERE partner_demo_of = $1', [partnerId]);
      await q('DELETE FROM partners WHERE id = $1', [partnerId]);
    }
    await fx.cleanup();
    await Promise.all([humanIdleQueue.close(), messageQueue.close(), coexistenceSyncQueue.close(), scoringQueue.close()]);
    redis.disconnect();
  }
});
