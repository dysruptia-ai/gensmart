/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-97: coexistencia de WhatsApp (A5).
 * - Siempre: revisión del código (la guardia va antes de guardar y de /register; resume-agent reutiliza
 *   handleHumanIdle).
 * - Con WEB97_DB_TEST=1: base y Redis locales. `fetch` a Meta es simulado: nunca se llama a Meta.
 *   Ecos de edición, reacción y eliminación; POST /conversations/:id/resume-agent; 409 USE_COEXISTENCE en
 *   embedded-signup-complete y la misma ruta sin cambios para un número normal.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = (p: string): string => readFileSync(join(__dirname, '..', p), 'utf8');

test('revisión del código: guardia antes de guardar y de /register; resume-agent reutiliza el vencimiento', () => {
  const wa = src('routes/whatsapp.ts');
  const start = wa.indexOf("'/embedded-signup-complete'");
  const guard = wa.indexOf('await assertNotCoexistencePhone(agentId, phoneNumberId, fbAccessToken)', start);
  assert.ok(start > 0 && guard > start, 'la guardia está en embedded-signup-complete');
  // Antes de la idempotencia (que guarda el token), del webhook y de /register
  for (const later of ["SELECT whatsapp_config FROM agents WHERE id = $1", '/subscribed_apps`', '${phoneNumberId}/register']) {
    const at = wa.indexOf(later, start);
    assert.ok(at > guard, `la guardia va antes de ${later}`);
  }
  // Ninguna escritura entre el inicio de la ruta y la guardia
  assert.doesNotMatch(wa.slice(start, guard), /UPDATE agents|INSERT INTO/);
  // web-97b: /connect también, antes de guardar
  const manual = wa.indexOf("'/connect'");
  const manualGuard = wa.indexOf('await assertNotCoexistencePhone(agentId, phoneNumberId, finalAccessToken)', manual);
  assert.ok(manual > 0 && manualGuard > manual && manualGuard < wa.indexOf('SET whatsapp_config = $1::jsonb', manual));
  const echo = src('services/coexistence-echo.service.ts');
  const resume = echo.slice(echo.indexOf('export async function resumeAgentNow'));
  assert.match(resume, /return handleHumanIdle\(/);
  assert.doesNotMatch(resume, /PENDING_USER_MESSAGES_SQL|enqueuePendingReply\(/);
  // Los ecos de edición/reacción/eliminación no crean mensajes
  const action = echo.slice(echo.indexOf('async function processActionEcho'), echo.indexOf('async function processOneEcho'));
  assert.doesNotMatch(action, /INSERT INTO messages/);
});

const dbEnabled = process.env['WEB97_DB_TEST'] === '1';

test('web-97 con la base', { skip: !dbEnabled }, async (t) => {
  const { startInboxFixture, errorCode } = await import('./inbox-test-fixture');
  const { redis } = await import('../config/redis');
  const { humanIdleQueue, messageQueue } = await import('../config/queues');
  const echoSvc = await import('./coexistence-echo.service');
  const { createSignupSession } = await import('./whatsapp-signup-session.service');

  const fx = await startInboxFixture('iweb97');
  const spy = await fx.spyEmits();
  const q = fx.query;

  // ── Meta simulado ──
  type Reply = { status?: number; body: unknown };
  const graphCalls: string[] = [];
  let graph: Array<[RegExp, Reply]> = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
    if (!url.startsWith('https://graph.facebook.com/')) throw new Error(`Unexpected fetch in test: ${url}`);
    graphCalls.push(`${init?.method ?? 'GET'} ${url.replace(/access_token=[^&]+/g, 'access_token=*')}`);
    const hit = graph.find(([re]) => re.test(url));
    const r = hit?.[1] ?? { status: 500, body: { error: { message: 'no route' } } };
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;

  const PLATFORM_KEY = 'platform_setting:whatsapp_system_user_token';
  const previousPlatform = await redis.get(PLATFORM_KEY);
  const redisKeys: string[] = [];
  const convIds: string[] = [];

  const orgId = await fx.makeOrg('enterprise');
  const owner = await fx.makeUser(orgId, 'Dueña', 'owner');
  const member = await fx.makeUser(orgId, 'Asesor', 'member');
  const otherOrg = await fx.makeOrg('enterprise');
  const stranger = await fx.makeUser(otherOrg, 'Otra', 'owner');

  const BIZ = '573000000097';
  let seq = 0;
  const makeWaAgent = async (cfg: Record<string, unknown>): Promise<string> => {
    const id = await fx.makeAgent(orgId, `WA ${++seq}`);
    await q(`UPDATE agents SET status = 'active', channels = '["whatsapp"]'::jsonb, whatsapp_config = $2::jsonb WHERE id = $1`, [id, JSON.stringify(cfg)]);
    return id;
  };
  const coexAgent = await makeWaAgent({ connected: true, connection_mode: 'coexistence', phone_number_id: `97${Date.now()}`, waba_id: 'w97' });

  const waConversation = async (agentId: string, phone: string): Promise<string> => {
    const c = await q<{ id: string }>(
      `INSERT INTO contacts (organization_id, agent_id, phone, source_channel) VALUES ($1, $2, $3, 'whatsapp') RETURNING id`,
      [orgId, agentId, phone],
    );
    const r = await q<{ id: string }>(
      `INSERT INTO conversations (organization_id, agent_id, contact_id, channel, status, channel_metadata, last_message_at, message_count)
       VALUES ($1, $2, $3, 'whatsapp', 'active', jsonb_build_object('wa_from', $4::text), NOW() - interval '1 hour', 0) RETURNING id`,
      [orgId, agentId, c.rows[0]!.id, phone],
    );
    convIds.push(r.rows[0]!.id);
    redisKeys.push(`buffer:${r.rows[0]!.id}`, `job_id:${r.rows[0]!.id}`);
    return r.rows[0]!.id;
  };
  const addMsg = async (conv: string, role: string, content: string, secondsAgo: number, meta: Record<string, unknown> = {}, externalId: string | null = null) => {
    const r = await q<{ id: string }>(
      `INSERT INTO messages (conversation_id, role, content, metadata, external_id, created_at)
       VALUES ($1, $2, $3, $4::jsonb, $5, NOW() - make_interval(secs => $6)) RETURNING id`,
      [conv, role, content, JSON.stringify(meta), externalId, secondsAgo],
    );
    return r.rows[0]!.id;
  };
  const rows = async (conv: string) =>
    (await q<{ id: string; role: string; content: string; metadata: Record<string, unknown> }>(
      'SELECT id, role, content, metadata FROM messages WHERE conversation_id = $1 ORDER BY created_at, id', [conv],
    )).rows;
  const activeUntil = async (conv: string) =>
    (await q<{ h: Date | null }>('SELECT human_active_until AS h FROM conversations WHERE id = $1', [conv])).rows[0]!.h;
  const storeEcho = async (echoes: Array<Record<string, unknown>>) => {
    const payload = { messaging_product: 'whatsapp', metadata: { phone_number_id: 'x', display_phone_number: BIZ }, message_echoes: echoes };
    const r = await q<{ id: string }>(
      `INSERT INTO coexistence_sync_payloads (organization_id, agent_id, field, payload) VALUES ($1, $2, 'smb_message_echoes', $3::jsonb) RETURNING id`,
      [orgId, coexAgent, JSON.stringify(payload)],
    );
    return r.rows[0]!.id;
  };
  const scheduled: string[] = [];
  const echoDeps = {
    ...echoSvc.defaultEchoDeps,
    isOwnWamid: async () => false,
    scheduleHumanIdle: async (job: { conversationId: string }) => {
      scheduled.push(job.conversationId);
    },
  };
  const sec = () => String(Math.floor(Date.now() / 1000));

  try {
    // ── Ecos ──
    await t.test('edición: cambia el contenido del original, marca editado, avisa y alarga la ventana; no crea mensaje', async () => {
      const phone = '573200000001';
      const conv = await waConversation(coexAgent, phone);
      await addMsg(conv, 'user', 'hola', 120);
      const orig = await addMsg(conv, 'human', 'Cuesta 50', 60, { source: 'business_app' }, 'wamid.ORIG1');
      spy.reset();
      scheduled.length = 0;
      const p = await storeEcho([{ from: BIZ, to: phone, id: 'wamid.EDIT1', timestamp: sec(), type: 'edit',
        edit: { original_message_id: 'wamid.ORIG1', message: { type: 'text', text: { body: 'Cuesta 45' } } } }]);
      assert.deepEqual((await echoSvc.processEchoPayload(p, echoDeps)).outcomes, ['edited']);
      const all = await rows(conv);
      assert.equal(all.length, 2, 'sin mensaje nuevo');
      const edited = all.find((m) => m.id === orig)!;
      assert.equal(edited.content, 'Cuesta 45');
      assert.equal(edited.metadata['edited'], true);
      assert.equal(typeof edited.metadata['edited_at'], 'string');
      assert.equal(edited.metadata['source'], 'business_app');
      const upd = spy.emits.find((e) => e.event === 'message:update');
      assert.ok(upd);
      assert.equal(upd.payload['messageId'], orig);
      assert.equal(upd.payload['content'], 'Cuesta 45');
      assert.ok(!spy.emits.some((e) => e.event === 'message:new'));
      const conversationUpdate = spy.emits.find((e) => e.event === 'conversation:update');
      assert.equal(typeof conversationUpdate?.payload['humanActiveUntil'], 'string');
      assert.ok((await activeUntil(conv))! > new Date(), 'ventana alargada');
      assert.deepEqual(scheduled, [conv]);
      const count = await q<{ message_count: number }>('SELECT message_count FROM conversations WHERE id = $1', [conv]);
      assert.equal(count.rows[0]!.message_count, 0, 'la edición no suma mensajes');
    });

    await t.test('reacción: no crea mensaje, se guarda en metadata.reactions (y se quita), alarga la ventana', async () => {
      const phone = '573200000002';
      const conv = await waConversation(coexAgent, phone);
      const target = await addMsg(conv, 'user', 'gracias!', 60, {}, 'wamid.CUST1');
      scheduled.length = 0;
      const p1 = await storeEcho([{ from: BIZ, to: phone, id: 'wamid.R1', timestamp: sec(), type: 'reaction', reaction: { message_id: 'wamid.CUST1', emoji: '👍' } }]);
      assert.deepEqual((await echoSvc.processEchoPayload(p1, echoDeps)).outcomes, ['reacted']);
      let all = await rows(conv);
      assert.equal(all.length, 1);
      assert.deepEqual(all[0]!.metadata['reactions'], { business_app: '👍' });
      assert.ok(await activeUntil(conv));
      const p2 = await storeEcho([{ from: BIZ, to: phone, id: 'wamid.R2', timestamp: sec(), type: 'reaction', reaction: { message_id: 'wamid.CUST1' } }]);
      assert.deepEqual((await echoSvc.processEchoPayload(p2, echoDeps)).outcomes, ['reacted']);
      all = await rows(conv);
      assert.equal(all[0]!.id, target);
      assert.deepEqual(all[0]!.metadata['reactions'], {});
      assert.deepEqual(scheduled, [conv, conv]);
    });

    await t.test('eliminación: no borra, marca revoked; original desconocido → solo alarga la ventana', async () => {
      const phone = '573200000003';
      const conv = await waConversation(coexAgent, phone);
      const orig = await addMsg(conv, 'human', 'Te mando el link', 60, { source: 'business_app' }, 'wamid.ORIG3');
      const p = await storeEcho([{ from: BIZ, to: phone, id: 'wamid.REV1', timestamp: sec(), type: 'revoke', revoke: { original_message_id: 'wamid.ORIG3' } }]);
      assert.deepEqual((await echoSvc.processEchoPayload(p, echoDeps)).outcomes, ['revoked']);
      const all = await rows(conv);
      assert.equal(all.length, 1);
      assert.equal(all[0]!.id, orig);
      assert.equal(all[0]!.content, 'Te mando el link');
      assert.equal(all[0]!.metadata['revoked'], true);

      // Sin el original: no crea nada, pero el dueño está activo
      await q('UPDATE conversations SET human_active_until = NULL WHERE id = $1', [conv]);
      const p2 = await storeEcho([{ from: BIZ, to: phone, id: 'wamid.EDIT9', timestamp: sec(), type: 'edit',
        edit: { original_message_id: 'wamid.NOEXISTE', message: { type: 'text', text: { body: 'x' } } } }]);
      assert.deepEqual((await echoSvc.processEchoPayload(p2, echoDeps)).outcomes, ['window_only']);
      assert.equal((await rows(conv)).length, 1);
      assert.ok(await activeUntil(conv));
      // Sin conversación para ese teléfono: nada
      const p3 = await storeEcho([{ from: BIZ, to: '573299999999', id: 'wamid.REV9', timestamp: sec(), type: 'revoke', revoke: { original_message_id: 'wamid.NADA' } }]);
      assert.deepEqual((await echoSvc.processEchoPayload(p3, echoDeps)).outcomes, ['no_conversation']);
    });

    await t.test('otros tipos sin texto: igual que antes ([Archivo] / no compatible) y alargan la ventana', async () => {
      const phone = '573200000004';
      const conv = await waConversation(coexAgent, phone);
      const p = await storeEcho([
        { from: BIZ, to: phone, id: 'wamid.ST1', timestamp: sec(), type: 'sticker', sticker: {} },
        { from: BIZ, to: phone, id: 'wamid.LOC1', timestamp: sec(), type: 'location', location: {} },
      ]);
      assert.deepEqual((await echoSvc.processEchoPayload(p, echoDeps)).outcomes, ['saved', 'saved']);
      const all = await rows(conv);
      assert.deepEqual(all.map((m) => m.content).sort(), ['[Archivo]', '[Mensaje no compatible: location]'].sort());
      assert.ok(all.every((m) => m.role === 'human' && m.metadata['source'] === 'business_app'));
      assert.ok(await activeUntil(conv));
    });

    // ── resume-agent ──
    const resume = (token: string, conv: string) => fx.call(token, 'POST', `/conversations/${conv}/resume-agent`);
    const pendingJob = async (conv: string) => (await messageQueue.getJobs(['waiting', 'delayed', 'prioritized'])).filter((j) => j.id?.startsWith(`pending-reply-${conv}-`));

    await t.test('resume-agent: lo último es del cliente → limpia la ventana y el agente responde (misma lógica)', async () => {
      const conv = await waConversation(coexAgent, '573200000010');
      await addMsg(conv, 'user', 'hola', 300);
      await addMsg(conv, 'human', 'te ayudo yo', 200, { source: 'business_app' });
      const pending = await addMsg(conv, 'user', '¿y el envío?', 100);
      await q(`UPDATE conversations SET human_active_until = NOW() + interval '8 minutes' WHERE id = $1`, [conv]);
      await humanIdleQueue.add('human-idle', { conversationId: conv, agentId: coexAgent, organizationId: orgId }, { jobId: `human-idle-${conv}`, delay: 600_000 });
      spy.reset();

      assert.equal((await resume(stranger.token, conv)).status, 404, 'otra organización');
      const r = await resume(member.token, conv); // mismos permisos que tomar/devolver: cualquiera del equipo
      assert.equal(r.status, 200);
      assert.equal(r.json['outcome'], 'reply_enqueued');
      assert.equal(await activeUntil(conv), null);
      const jobs = await pendingJob(conv);
      assert.equal(jobs.length, 1);
      assert.deepEqual((jobs[0]!.data as { pendingReply: { messageIds: string[] } }).pendingReply.messageIds, [pending]);
      assert.equal(await humanIdleQueue.getJob(`human-idle-${conv}`), undefined, 'se quitó el vencimiento programado');
      const upd = spy.emits.find((e) => e.event === 'conversation:update' && e.payload['conversationId'] === conv);
      assert.equal(upd?.payload['humanActiveUntil'], null);
      for (const j of jobs) await j.remove();
      // Otra vez: ya no hay ventana, no hace nada
      const again = await resume(owner.token, conv);
      assert.equal(again.json['outcome'], 'not_active');
      assert.equal((await pendingJob(conv)).length, 0);
    });

    await t.test('resume-agent: lo último es del dueño → limpia la ventana y nada más', async () => {
      const conv = await waConversation(coexAgent, '573200000011');
      await addMsg(conv, 'user', 'hola', 300);
      await addMsg(conv, 'human', 'listo, te lo envío', 100, { source: 'business_app' });
      await q(`UPDATE conversations SET human_active_until = NOW() + interval '8 minutes' WHERE id = $1`, [conv]);
      const r = await resume(owner.token, conv);
      assert.equal(r.status, 200);
      assert.equal(r.json['outcome'], 'nothing_pending');
      assert.equal(await activeUntil(conv), null);
      assert.equal((await pendingJob(conv)).length, 0);
    });

    await t.test('GET /conversations/:id incluye humanActiveUntil', async () => {
      const conv = await waConversation(coexAgent, '573200000012');
      await q(`UPDATE conversations SET human_active_until = NOW() + interval '5 minutes' WHERE id = $1`, [conv]);
      const r = await fx.call(owner.token, 'GET', `/conversations/${conv}`);
      const c = r.json['conversation'] as Record<string, unknown>;
      assert.equal(typeof c['humanActiveUntil'], 'string');
    });

    // ── USE_COEXISTENCE ──
    await redis.set(PLATFORM_KEY, 'platform-token-97', 'EX', 300);
    const WABA = '970000000001';
    const PHONE = `97${Date.now()}`.slice(0, 15);
    const graphRoutes = (onBizApp: boolean | null): Array<[RegExp, Reply]> => [
      [/debug_token/, { body: { data: { is_valid: true, type: 'SYSTEM_USER', expires_at: 0,
        granular_scopes: [{ scope: 'whatsapp_business_management', target_ids: [WABA] }] } } }],
      [/\/phone_numbers\?/, { body: { data: [{ id: PHONE, display_phone_number: '+57 320 0000097', verified_name: 'Tienda', code_verification_status: 'VERIFIED' }] } }],
      [/is_on_biz_app/, onBizApp === null ? { status: 500, body: { error: { message: 'down' } } } : { body: { id: PHONE, is_on_biz_app: onBizApp } }],
      [/fields=health_status/, { body: { health_status: {} } }],
      [/subscribed_apps/, { body: { success: true } }],
      [/\/register/, { body: { success: true } }],
      [new RegExp(`/${PHONE}\\?`), { body: { id: PHONE, display_phone_number: '+57 320 0000097', verified_name: 'Tienda' } }],
    ];
    const signup = async (agentId: string) => {
      const sessionId = await createSignupSession('biz-token-97', { orgId, agentId });
      redisKeys.push(`whatsapp:signup-session:${sessionId}`);
      return fx.call(owner.token, 'POST', '/whatsapp/embedded-signup-complete', { agentId, signupSessionId: sessionId });
    };
    const cfgOf = async (id: string) => (await q<{ c: Record<string, unknown> }>('SELECT whatsapp_config AS c FROM agents WHERE id = $1', [id])).rows[0]!.c;

    const blocked = async (r: Awaited<ReturnType<typeof signup>>, agent: string, before: Record<string, unknown>) => {
      assert.equal(r.status, 409, JSON.stringify(r.json));
      assert.equal(errorCode(r), 'USE_COEXISTENCE');
      assert.ok(!graphCalls.some((c) => c.includes('/register') || c.includes('subscribed_apps')));
      assert.deepEqual(await cfgOf(agent), before, 'no guarda nada');
    };
    const DOWN = { connected: false, connection_mode: 'coexistence', disconnection_event: 'PARTNER_REMOVED', disconnection_reason: 'COMPANION_INACTIVITY',
      initiated_by: 'SYSTEM', coexistence_disconnected_at: '2026-12-20T10:00:00.000Z', coexistence_sync: { history: { status: 'completed' } }, human_idle_minutes: 15 };

    await t.test('regla 1: coexistencia conectada → 409 aunque Meta diga que no está en la app', async () => {
      const agent = await makeWaAgent({ connected: true, connection_mode: 'coexistence', phone_number_id: `OLD1${PHONE}` });
      const before = await cfgOf(agent);
      graph = graphRoutes(false);
      graphCalls.length = 0;
      await blocked(await signup(agent), agent, before);
      await q(`UPDATE agents SET whatsapp_config = '{}'::jsonb WHERE id = $1`, [agent]);
    });

    await t.test('regla 2: coexistencia caída y el mismo número → 409 aunque Meta esté caído', async () => {
      const agent = await makeWaAgent({ ...DOWN, phone_number_id: PHONE });
      const before = await cfgOf(agent);
      graph = graphRoutes(null);
      graphCalls.length = 0;
      await blocked(await signup(agent), agent, before);
      assert.ok(!graphCalls.some((c) => c.includes('is_on_biz_app')), 'ni siquiera pregunta a Meta');
      await q(`UPDATE agents SET whatsapp_config = '{}'::jsonb WHERE id = $1`, [agent]);
    });

    await t.test('regla 3: coexistencia caída y otro número: is_on_biz_app true → 409; Meta caído → se conecta como cloud_api', async () => {
      const agent = await makeWaAgent({ ...DOWN, phone_number_id: `OLD3${PHONE}` });
      const before = await cfgOf(agent);
      graph = graphRoutes(true);
      graphCalls.length = 0;
      await blocked(await signup(agent), agent, before);

      // regla 4: la conexión normal reemplaza la config completa
      graph = graphRoutes(null);
      graphCalls.length = 0;
      const r = await signup(agent);
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.ok(graphCalls.some((c) => c.includes('/register')));
      const cfg = await cfgOf(agent);
      assert.equal(cfg['connected'], true);
      assert.equal(cfg['phone_number_id'], PHONE);
      for (const k of Object.keys(cfg)) {
        assert.ok(!/^(connection_mode|coexistence_|disconnection_|initiated_by|human_idle_minutes)/.test(k), `sin ${k}`);
      }
      const s = (await fx.call(owner.token, 'GET', `/whatsapp/status/${agent}`)).json;
      assert.equal(s['connectionMode'], 'cloud_api');
      assert.equal('coexistenceDisconnection' in s, false);
      assert.equal('humanIdleMinutes' in s, false);
      await q(`UPDATE agents SET whatsapp_config = '{}'::jsonb WHERE id = $1`, [agent]);
    });

    await t.test('regla 5: POST /connect (manual) con los casos 1 y 2 → 409 sin guardar', async () => {
      const connect = (agentId: string) =>
        fx.call(owner.token, 'POST', '/whatsapp/connect', { agentId, phoneNumberId: PHONE, wabaId: WABA, accessToken: 'manual-token-97' });
      graph = graphRoutes(false);
      for (const cfg of [{ connected: true, connection_mode: 'coexistence', phone_number_id: `OLD5${PHONE}` }, { ...DOWN, phone_number_id: PHONE }]) {
        const agent = await makeWaAgent(cfg);
        const before = await cfgOf(agent);
        graphCalls.length = 0;
        const r = await connect(agent);
        assert.equal(r.status, 409, JSON.stringify(r.json));
        assert.equal(errorCode(r), 'USE_COEXISTENCE');
        assert.deepEqual(await cfgOf(agent), before);
        await q(`UPDATE agents SET whatsapp_config = '{}'::jsonb WHERE id = $1`, [agent]);
      }
      // Agente normal con un número de la app → también 409 (consulta de siempre)
      const normal = await makeWaAgent({});
      graph = graphRoutes(true);
      const r = await connect(normal);
      assert.equal(errorCode(r), 'USE_COEXISTENCE');
      assert.deepEqual(await cfgOf(normal), {});
    });

    await t.test('USE_COEXISTENCE: el teléfono reporta is_on_biz_app = true → 409, sin /register', async () => {
      const agent = await makeWaAgent({});
      graph = graphRoutes(true);
      graphCalls.length = 0;
      const r = await signup(agent);
      assert.equal(r.status, 409);
      assert.equal(errorCode(r), 'USE_COEXISTENCE');
      assert.ok(graphCalls.some((c) => c.includes(`/${PHONE}?fields=is_on_biz_app`)));
      assert.ok(!graphCalls.some((c) => c.includes('/register') || c.includes('subscribed_apps')));
      assert.deepEqual(await cfgOf(agent), {});
    });

    await t.test('regresión: número normal (is_on_biz_app false o consulta caída) → la ruta sigue igual, con /register', async () => {
      for (const onBizApp of [false, null]) {
        const agent = await makeWaAgent({});
        graph = graphRoutes(onBizApp);
        graphCalls.length = 0;
        const r = await signup(agent);
        assert.equal(r.status, 200, JSON.stringify(r.json));
        assert.equal(r.json['success'], true);
        assert.equal(r.json['phoneNumberId'], PHONE);
        const order = ['subscribed_apps', '/register'].map((k) => graphCalls.findIndex((c) => c.includes(k)));
        assert.ok(order[0]! >= 0 && order[1]! > order[0]!, 'subscribe y luego /register');
        const cfg = await cfgOf(agent);
        assert.equal(cfg['connected'], true);
        assert.equal(cfg['phone_number_id'], PHONE);
        assert.equal('connection_mode' in cfg, false);
        // Libera el teléfono para la vuelta siguiente
        await q(`UPDATE agents SET whatsapp_config = '{}'::jsonb WHERE id = $1`, [agent]);
      }
    });

    await t.test('/status: motivo de la desconexión solo en coexistencia caída', async () => {
      const agent = await makeWaAgent({ connected: false, connection_mode: 'coexistence', disconnection_reason: 'COMPANION_INACTIVITY',
        initiated_by: 'SYSTEM', disconnection_event: 'PARTNER_REMOVED', coexistence_disconnected_at: '2026-12-20T10:00:00.000Z' });
      const s = (await fx.call(owner.token, 'GET', `/whatsapp/status/${agent}`)).json;
      assert.deepEqual(s['coexistenceDisconnection'], { reason: 'COMPANION_INACTIVITY', initiatedBy: 'SYSTEM', event: 'PARTNER_REMOVED', at: '2026-12-20T10:00:00.000Z' });
      const live = (await fx.call(owner.token, 'GET', `/whatsapp/status/${coexAgent}`)).json;
      assert.equal('coexistenceDisconnection' in live, false);
      const normal = await makeWaAgent({});
      assert.equal('coexistenceDisconnection' in (await fx.call(owner.token, 'GET', `/whatsapp/status/${normal}`)).json, false);
    });
  } finally {
    globalThis.fetch = realFetch;
    if (previousPlatform === null) await redis.del(PLATFORM_KEY);
    else await redis.set(PLATFORM_KEY, previousPlatform);
    for (const conv of convIds) {
      const j = await humanIdleQueue.getJob(`human-idle-${conv}`);
      if (j) await j.remove().catch(() => {});
      for (const pj of await messageQueue.getJobs(['waiting', 'delayed', 'prioritized'])) {
        if (pj.id?.startsWith(`pending-reply-${conv}-`)) await pj.remove().catch(() => {});
      }
    }
    if (redisKeys.length) await redis.del(...redisKeys);
    await q('DELETE FROM coexistence_sync_payloads WHERE organization_id = $1', [orgId]);
    await fx.cleanup();
    await Promise.all([humanIdleQueue.close(), messageQueue.close()]);
    redis.disconnect();
  }
});
