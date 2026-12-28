/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-96: coexistencia de WhatsApp (A4). El dueño responde desde la app y el agente calla; al vencer la
 * ventana, el agente responde lo pendiente por el mismo flujo de processMessage.
 * - Siempre: reglas puras y revisión del código (alineación worker/preview, dispatcher).
 * - Con WEB96_DB_TEST=1: base y Redis locales. Nunca llama a Meta ni a un modelo: `fetch` a OpenAI es
 *   simulado (y se registra lo que se le manda) y WhatsApp usa WHATSAPP_FAKE_SEND.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Job } from 'bullmq';
import { echoCustomerPhone, humanIdleMinutes, HUMAN_IDLE_JOB_PREFIX } from './coexistence-echo.service';
import { BUSINESS_APP_NOTE, TEAM_TAKEOVER_NOTE, buildBusinessAppNoteBlock, buildHistory } from './tool-loop.service';

const src = (p: string): string => readFileSync(join(__dirname, '..', p), 'utf8');

test('human_idle_minutes: 10 por defecto, acotado a 3–60', () => {
  assert.equal(humanIdleMinutes(undefined), 10);
  assert.equal(humanIdleMinutes({}), 10);
  assert.equal(humanIdleMinutes({ human_idle_minutes: 'x' }), 10);
  assert.equal(humanIdleMinutes({ human_idle_minutes: 1 }), 3);
  assert.equal(humanIdleMinutes({ human_idle_minutes: 15 }), 15);
  assert.equal(humanIdleMinutes({ human_idle_minutes: 600 }), 60);
});

test('teléfono del cliente: `to`, o el wa_id del contacto', () => {
  assert.equal(echoCustomerPhone({ to: '+57 300 123 4567' }, []), '573001234567');
  assert.equal(echoCustomerPhone({ to_user_id: 'U2' }, [{ wa_id: '573001111111', user_id: 'U1' }, { wa_id: '573002222222', user_id: 'U2' }]), '573002222222');
  assert.equal(echoCustomerPhone({}, [{ wa_id: '573003333333' }]), '573003333333');
  assert.equal(echoCustomerPhone({}, [{ user_id: 'U1' }]), null);
  assert.equal(echoCustomerPhone({}, undefined), null);
});

test('nota para el LLM: la de la app o la del takeover (web-106); buildHistory los trata igual que el takeover', () => {
  const app = { role: 'human', content: 'Te lo dejo en 50', metadata: { source: 'business_app' } };
  const takeover = { role: 'human', content: 'Te lo dejo en 50', metadata: { sentBy: 'u1' } };
  assert.equal(buildBusinessAppNoteBlock([{ role: 'user', content: 'hola' }, app]), BUSINESS_APP_NOTE);
  assert.equal(buildBusinessAppNoteBlock([takeover]), TEAM_TAKEOVER_NOTE); // web-106
  assert.equal(buildBusinessAppNoteBlock([{ role: 'user', content: 'x', metadata: { source: 'business_app' } }]), null);
  assert.deepEqual(buildHistory([app], 10), buildHistory([takeover], 10));
});

test('revisión del código: un solo flujo, alineado con la vista previa', () => {
  const worker = src('workers/message.worker.ts');
  const preview = src('routes/agents.ts');
  // La respuesta a lo pendiente pasa por processMessage: no hay otra llamada al LLM ni otro guardado
  assert.equal((worker.match(/runToolLoop\(/g) ?? []).length, 1);
  // Los tres guardados (respuesta, error del LLM y la línea fija a "Confirmo" de web-104) reciben el mensaje ya
  // guardado en modo pendiente
  assert.equal((worker.match(/await saveMessages\(/g) ?? []).length, 3);
  assert.equal((worker.match(/pending\?\.lastUser \?\? null/g) ?? []).length, 3);
  assert.match(worker, /pending \? pending\.items : await flushBuffer\(conversationId\)/);
  // Mismas funciones compartidas en el worker y en la vista previa
  for (const fn of ['buildSystemParts(', 'buildHistory(', 'buildBusinessAppNoteBlock(', 'runToolLoop(']) {
    assert.ok(worker.includes(fn), `worker: ${fn}`);
    assert.ok(preview.includes(fn), `preview: ${fn}`);
  }
  // El dispatcher: solo smb_message_echoes es eco del dueño
  const wa = src('routes/whatsapp.ts');
  assert.match(wa, /if \(payloadId && field === 'smb_message_echoes'\) await processEchoPayload\(payloadId\);/);
  // Los ecos no cuentan cuota ni el contador de WhatsApp
  const echo = src('services/coexistence-echo.service.ts');
  assert.doesNotMatch(echo, /incrementMessages|incrementWhatsAppMessages|messageQueue|chat\(/);
  assert.equal(HUMAN_IDLE_JOB_PREFIX, 'human-idle-');
});

const dbEnabled = process.env['WEB96_DB_TEST'] === '1';

interface LlmCall {
  messages: Array<{ role: string; content: unknown }>;
}

test('web-96 con la base', { skip: !dbEnabled }, async (t) => {
  process.env['WHATSAPP_FAKE_SEND'] = 'true';
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const { redis } = await import('../config/redis');
  const { humanIdleQueue, messageQueue, coexistenceSyncQueue, scoringQueue } = await import('../config/queues');
  const echoSvc = await import('./coexistence-echo.service');
  const { dispatchWhatsAppWebhook } = await import('../routes/whatsapp');
  const { processCoexistencePayload } = await import('./coexistence-import.service');
  const { processMessageForTests } = await import('../workers/message.worker');
  const { encryptAccessToken } = await import('./whatsapp.service');
  const { humanIdleDeps } = await import('../workers/human-idle.worker');

  const fx = await startInboxFixture('iweb96');
  const spy = await fx.spyEmits();
  const q = fx.query;

  // ── LLM simulado ──
  const llmCalls: LlmCall[] = [];
  const realFetch = globalThis.fetch;
  let reply = 'Respuesta del agente';
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('api.openai.com')) {
      llmCalls.push(JSON.parse(String(init?.body ?? '{}')) as LlmCall);
      return new Response(
        JSON.stringify({
          id: 'chatcmpl-test', object: 'chat.completion', created: 0, model: 'gpt-4o-mini',
          choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
    throw new Error(`Unexpected fetch in test: ${url}`);
  }) as typeof fetch;

  const month = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
  const usageKey = (o: string) => `usage:${o}:${month}:messages`;
  const redisKeys: string[] = [];
  const convIds: string[] = [];

  const orgId = await fx.makeOrg('enterprise');
  const owner = await fx.makeUser(orgId, 'Dueña', 'owner');
  const member = await fx.makeUser(orgId, 'Asesor', 'member');
  redisKeys.push(usageKey(orgId), `usage:${orgId}:${month}:whatsapp_messages`);

  const BIZ = '573000000096';
  let phoneSeq = 0;
  const makeWaAgent = async (mode: 'coexistence' | 'cloud_api', extra: Record<string, unknown> = {}): Promise<string> => {
    const id = await fx.makeAgent(orgId, `WA ${mode}`);
    const cfg = {
      connected: true, phone_number_id: `96${Date.now()}${++phoneSeq}`, waba_id: `w96${phoneSeq}`,
      access_token_encrypted: encryptAccessToken('token-de-prueba'), display_phone_number: BIZ,
      ...(mode === 'coexistence' ? { connection_mode: 'coexistence' } : {}), ...extra,
    };
    await q(
      `UPDATE agents SET status = 'active', channels = '["whatsapp","web","messenger","instagram","telegram"]'::jsonb,
         whatsapp_config = $2::jsonb, message_buffer_seconds = 600, context_window_messages = 20 WHERE id = $1`,
      [id, JSON.stringify(cfg)],
    );
    return id;
  };
  const coexAgent = await makeWaAgent('coexistence');
  const apiAgent = await makeWaAgent('cloud_api');

  const waConversation = async (agentId: string, phone: string, channel = 'whatsapp'): Promise<{ conv: string; contact: string }> => {
    const c = await q<{ id: string }>(
      `INSERT INTO contacts (organization_id, agent_id, phone, source_channel) VALUES ($1, $2, $3, 'whatsapp') RETURNING id`,
      [orgId, agentId, phone],
    );
    const r = await q<{ id: string }>(
      `INSERT INTO conversations (organization_id, agent_id, contact_id, channel, status, channel_metadata, last_message_at, message_count)
       VALUES ($1, $2, $3, $4, 'active', jsonb_build_object('wa_from', $5::text), NOW() - interval '1 hour', 0) RETURNING id`,
      [orgId, agentId, c.rows[0]!.id, channel, phone],
    );
    convIds.push(r.rows[0]!.id);
    redisKeys.push(`buffer:${r.rows[0]!.id}`, `job_id:${r.rows[0]!.id}`);
    return { conv: r.rows[0]!.id, contact: c.rows[0]!.id };
  };
  const addMsg = async (conv: string, role: string, content: string, secondsAgo: number, meta: Record<string, unknown> = {}, externalId: string | null = null) => {
    const r = await q<{ id: string }>(
      `INSERT INTO messages (conversation_id, role, content, metadata, external_id, created_at)
       VALUES ($1, $2, $3, $4::jsonb, $5, NOW() - make_interval(secs => $6)) RETURNING id`,
      [conv, role, content, JSON.stringify(meta), externalId, secondsAgo],
    );
    await q('UPDATE conversations SET message_count = message_count + 1 WHERE id = $1', [conv]);
    return r.rows[0]!.id;
  };
  const rows = async (conv: string) =>
    (await q<{ id: string; role: string; content: string; metadata: Record<string, unknown>; external_id: string | null }>(
      'SELECT id, role, content, metadata, external_id FROM messages WHERE conversation_id = $1 ORDER BY created_at, id',
      [conv],
    )).rows;
  const convRow = async (conv: string) =>
    (await q<{ human_active_until: Date | null; message_count: number; handed_off_at: Date | null; status: string }>(
      'SELECT human_active_until, message_count, handed_off_at, status FROM conversations WHERE id = $1',
      [conv],
    )).rows[0]!;
  const storeEcho = async (agentId: string, payload: Record<string, unknown>, field = 'smb_message_echoes') => {
    const r = await q<{ id: string }>(
      `INSERT INTO coexistence_sync_payloads (organization_id, agent_id, field, payload) VALUES ($1, $2, $3, $4::jsonb) RETURNING id`,
      [orgId, agentId, field, JSON.stringify(payload)],
    );
    return r.rows[0]!.id;
  };
  const echoPayload = (echoes: Array<Record<string, unknown>>, contacts: Array<Record<string, unknown>> = []) => ({
    messaging_product: 'whatsapp', metadata: { phone_number_id: 'x', display_phone_number: BIZ }, contacts, message_echoes: echoes,
  });
  const sec = (d: Date) => String(Math.floor(d.getTime() / 1000));

  // Dependencias de los ecos con reloj y programación espiadas
  let clock = new Date();
  const scheduled: Array<{ conversationId: string; at: Date }> = [];
  const ownWamids = new Set<string>();
  const echoDeps = {
    ...echoSvc.defaultEchoDeps,
    now: () => clock,
    isOwnWamid: async (w: string) => ownWamids.has(w),
    scheduleHumanIdle: async (job: { conversationId: string }, at: Date) => {
      scheduled.push({ conversationId: job.conversationId, at });
    },
  };
  type JobData = { conversationId: string; agentId: string; organizationId: string; pendingReply?: { messageIds: string[] } };
  const runWorker = (data: JobData) => processMessageForTests({ data } as unknown as Job<JobData>);
  const pushBuffer = async (conv: string, content: string) => {
    await redis.rpush(`buffer:${conv}`, JSON.stringify({ type: 'text', content, receivedAt: Date.now() }));
  };
  const enqueued: Array<{ job: JobData; ids: string[] }> = [];
  const idleDeps = {
    ...humanIdleDeps,
    enqueuePendingReply: async (job: JobData, ids: string[]) => {
      enqueued.push({ job, ids });
    },
  };

  try {
    await t.test('eco: guarda human + business_app, sockets, ventana y job; el segundo la alarga', async () => {
      const phone = '573100000001';
      const { conv } = await waConversation(coexAgent, phone);
      await addMsg(conv, 'user', 'hola, ¿precio?', 120);
      spy.reset();
      scheduled.length = 0;
      clock = new Date();
      const p1 = await storeEcho(coexAgent, echoPayload([{ from: BIZ, to: phone, id: 'wamid.E1', timestamp: sec(clock), type: 'text', text: { body: 'Cuesta 50' } }]));
      const r1 = await echoSvc.processEchoPayload(p1, echoDeps);
      assert.deepEqual(r1.outcomes, ['saved']);

      const saved = (await rows(conv)).find((m) => m.external_id === 'wamid.E1')!;
      assert.equal(saved.role, 'human');
      assert.equal(saved.content, 'Cuesta 50');
      assert.equal(saved.metadata['source'], 'business_app');
      assert.equal('sentBy' in saved.metadata, false);
      const c1 = await convRow(conv);
      assert.equal(c1.message_count, 2);
      const until1 = new Date(c1.human_active_until!).getTime();
      assert.ok(Math.abs(until1 - (clock.getTime() + 10 * 60_000)) < 2000, 'ventana de 10 min');
      assert.equal(scheduled.length, 1);
      assert.equal(scheduled[0]!.conversationId, conv);
      assert.equal(scheduled[0]!.at.getTime(), until1);
      const newMsg = spy.emits.filter((e) => e.event === 'message:new');
      assert.deepEqual(newMsg.map((e) => e.rooms[0]).sort(), [`conv:${conv}`, `org:${orgId}`].sort());
      assert.ok(spy.emits.some((e) => e.event === 'conversation:update' && e.payload['conversationId'] === conv));
      const processed = await q<{ processed_at: Date | null }>('SELECT processed_at FROM coexistence_sync_payloads WHERE id = $1', [p1]);
      assert.ok(processed.rows[0]!.processed_at);

      // Segundo eco 4 minutos después, con 15 min configurados: la ventana se alarga
      await q(`UPDATE agents SET whatsapp_config = whatsapp_config || '{"human_idle_minutes":15}'::jsonb WHERE id = $1`, [coexAgent]);
      clock = new Date(clock.getTime() + 4 * 60_000);
      const p2 = await storeEcho(coexAgent, echoPayload([{ from: BIZ, to: phone, id: 'wamid.E2', timestamp: sec(new Date()), type: 'image', image: { caption: '' } }]));
      assert.deepEqual((await echoSvc.processEchoPayload(p2, echoDeps)).outcomes, ['saved']);
      const until2 = new Date((await convRow(conv)).human_active_until!).getTime();
      assert.ok(Math.abs(until2 - (clock.getTime() + 15 * 60_000)) < 2000, 'alargada a 15 min desde el segundo eco');
      assert.equal(scheduled.length, 2);
      assert.equal((await rows(conv)).find((m) => m.external_id === 'wamid.E2')!.content, '[Archivo]');
      // Reprocesar no duplica
      await q('UPDATE coexistence_sync_payloads SET processed_at = NULL WHERE id = $1', [p2]);
      assert.deepEqual((await echoSvc.processEchoPayload(p2, echoDeps)).outcomes, ['duplicate']);
      await q(`UPDATE agents SET whatsapp_config = whatsapp_config - 'human_idle_minutes' WHERE id = $1`, [coexAgent]);
    });

    await t.test('eco propio (external_id o wamid recién enviado) se ignora; sin teléfono se omite', async () => {
      const phone = '573100000002';
      const { conv } = await waConversation(coexAgent, phone);
      await addMsg(conv, 'assistant', 'Hola, soy el agente', 30, {}, 'wamid.OWN1');
      ownWamids.add('wamid.OWN2');
      scheduled.length = 0;
      const p = await storeEcho(coexAgent, echoPayload([
        { from: BIZ, to: phone, id: 'wamid.OWN1', timestamp: sec(new Date()), type: 'text', text: { body: 'Hola, soy el agente' } },
        { from: BIZ, to: phone, id: 'wamid.OWN2', timestamp: sec(new Date()), type: 'text', text: { body: 'Otro mío' } },
        { from: BIZ, to_user_id: 'US.1', id: 'wamid.NOPHONE', timestamp: sec(new Date()), type: 'text', text: { body: 'x' } },
      ], [{ user_id: 'US.1', profile: { username: 'alguien' } }]));
      assert.deepEqual((await echoSvc.processEchoPayload(p, echoDeps)).outcomes, ['own_message', 'own_message', 'no_phone']);
      assert.equal((await rows(conv)).length, 1);
      assert.equal((await convRow(conv)).human_active_until, null);
      assert.equal(scheduled.length, 0);
      const n = await q('SELECT 1 FROM messages WHERE external_id = $1', ['wamid.NOPHONE']);
      assert.equal(n.rows.length, 0);
    });

    await t.test('eco sobre una conversación cerrada crea una nueva; agente sin coexistencia no hace nada', async () => {
      const phone = '573100000003';
      const { conv } = await waConversation(coexAgent, phone);
      await q(`UPDATE conversations SET status = 'closed', closed_at = NOW() WHERE id = $1`, [conv]);
      const p = await storeEcho(coexAgent, echoPayload([{ from: BIZ, to: phone, id: 'wamid.C1', timestamp: sec(new Date()), type: 'text', text: { body: 'Hola de nuevo' } }]));
      await echoSvc.processEchoPayload(p, echoDeps);
      const fresh = await q<{ id: string; status: string; wa_from: string }>(
        `SELECT c.id, c.status, c.channel_metadata->>'wa_from' AS wa_from FROM conversations c JOIN messages m ON m.conversation_id = c.id
         WHERE m.external_id = 'wamid.C1'`,
      );
      assert.notEqual(fresh.rows[0]!.id, conv);
      assert.equal(fresh.rows[0]!.status, 'active');
      assert.equal(fresh.rows[0]!.wa_from, phone);
      convIds.push(fresh.rows[0]!.id);

      const p2 = await storeEcho(apiAgent, echoPayload([{ from: BIZ, to: phone, id: 'wamid.API1', timestamp: sec(new Date()), type: 'text', text: { body: 'x' } }]));
      assert.deepEqual((await echoSvc.processEchoPayload(p2, echoDeps)).outcomes, ['not_coexistence']);
      assert.equal((await q('SELECT 1 FROM messages WHERE external_id = $1', ['wamid.API1'])).rows.length, 0);
    });

    await t.test('history con message_echoes nunca pausa al agente ni crea mensajes human', async () => {
      const phone = '573100000004';
      const { conv } = await waConversation(coexAgent, phone);
      await addMsg(conv, 'user', 'hola', 60);
      const phoneId = (await q<{ p: string }>(`SELECT whatsapp_config->>'phone_number_id' AS p FROM agents WHERE id = $1`, [coexAgent])).rows[0]!.p;
      const value = {
        messaging_product: 'whatsapp', metadata: { phone_number_id: phoneId, display_phone_number: BIZ },
        message_echoes: [{ from: BIZ, to: phone, id: 'wamid.HIST1', timestamp: sec(new Date()), type: 'image', image: { id: 'media1' } }],
      };
      await dispatchWhatsAppWebhook({ object: 'whatsapp_business_account', entry: [{ id: 'w', changes: [{ field: 'history', value }] }] });
      const row = await q<{ id: string; field: string }>(
        `SELECT id, field FROM coexistence_sync_payloads WHERE agent_id = $1 AND payload->'message_echoes'->0->>'id' = 'wamid.HIST1'`,
        [coexAgent],
      );
      assert.equal(row.rows[0]!.field, 'history');
      // Ni el procesador de ecos ni el de web-95 lo convierten en un mensaje del dueño
      assert.deepEqual((await echoSvc.processEchoPayload(row.rows[0]!.id, echoDeps)).outcomes, []);
      await processCoexistencePayload(row.rows[0]!.id);
      assert.equal((await q('SELECT 1 FROM messages WHERE external_id = $1', ['wamid.HIST1'])).rows.length, 0);
      assert.equal((await q(`SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.agent_id = $1 AND m.role = 'human' AND c.id = $2`, [coexAgent, conv])).rows.length, 0);
      assert.equal((await convRow(conv)).human_active_until, null);
      const job = await coexistenceSyncQueue.getJob(`coex-${row.rows[0]!.id}-a0`);
      if (job) await job.remove();
    });

    await t.test('el webhook smb_message_echoes procesa en el momento y programa human-idle', async () => {
      const phone = '573100000005';
      const { conv } = await waConversation(coexAgent, phone);
      const phoneId = (await q<{ p: string }>(`SELECT whatsapp_config->>'phone_number_id' AS p FROM agents WHERE id = $1`, [coexAgent])).rows[0]!.p;
      await dispatchWhatsAppWebhook({ entry: [{ id: 'w', changes: [{ field: 'smb_message_echoes', value: {
        ...echoPayload([{ from: BIZ, to: phone, id: 'wamid.LIVE1', timestamp: sec(new Date()), type: 'text', text: { body: 'Ya te atiendo' } }]),
        metadata: { phone_number_id: phoneId, display_phone_number: BIZ },
      } }] }] });
      assert.equal((await rows(conv)).filter((m) => m.role === 'human').length, 1);
      assert.ok((await convRow(conv)).human_active_until);
      const job = await humanIdleQueue.getJob(`human-idle-${conv}`);
      assert.ok(job, 'job retrasado human-idle-{conversación}');
      assert.ok((await job.getState()) === 'delayed');
      await job.remove();
    });

    await t.test('cliente con la ventana activa: guarda, sin LLM, sin cuota, sin pedir ayuda', async () => {
      const phone = '573100000006';
      const { conv } = await waConversation(coexAgent, phone);
      await q(`UPDATE conversations SET human_active_until = NOW() + interval '5 minutes' WHERE id = $1`, [conv]);
      await redis.del(usageKey(orgId));
      llmCalls.length = 0;
      spy.reset();
      await pushBuffer(conv, '¿Y el envío?');
      await runWorker({ conversationId: conv, agentId: coexAgent, organizationId: orgId });
      assert.equal(llmCalls.length, 0);
      const r = await rows(conv);
      assert.deepEqual(r.map((m) => [m.role, m.content]), [['user', '¿Y el envío?']]);
      assert.equal(await redis.get(usageKey(orgId)), null);
      const c = await convRow(conv);
      assert.equal(c.handed_off_at, null);
      assert.equal(c.message_count, 1);
      assert.ok(spy.emits.some((e) => e.event === 'message:new'));
    });

    await t.test('vencimiento: responde UNA vez a todo lo pendiente, sin duplicar al cliente', async () => {
      const phone = '573100000007';
      const { conv } = await waConversation(coexAgent, phone);
      await addMsg(conv, 'user', 'hola', 900);
      await addMsg(conv, 'assistant', '¡Hola! ¿En qué te ayudo?', 890);
      await addMsg(conv, 'human', 'Te escribo yo, soy Ana', 600, { source: 'business_app' }, 'wamid.ANA');
      const u1 = await addMsg(conv, 'user', 'Quiero 2 cajas', 300);
      const u2 = await addMsg(conv, 'user', '¿Llegan mañana?', 200);
      await q(`UPDATE conversations SET human_active_until = NOW() - interval '1 second' WHERE id = $1`, [conv]);
      enqueued.length = 0;
      assert.equal(await echoSvc.handleHumanIdle({ conversationId: conv, agentId: coexAgent, organizationId: orgId }, idleDeps), 'reply_enqueued');
      assert.equal((await convRow(conv)).human_active_until, null);
      assert.deepEqual(enqueued[0]!.ids, [u1, u2]);

      await redis.del(usageKey(orgId));
      llmCalls.length = 0;
      spy.reset();
      reply = 'Claro: 2 cajas, llegan mañana.';
      const before = (await convRow(conv)).message_count;
      await runWorker({ ...enqueued[0]!.job, pendingReply: { messageIds: enqueued[0]!.ids } });
      assert.equal(llmCalls.length, 1, 'una sola llamada al LLM');

      const sent = llmCalls[0]!.messages;
      const asText = (c: unknown) => (typeof c === 'string' ? c : JSON.stringify(c));
      const last = sent[sent.length - 1]!;
      assert.equal(last.role, 'user');
      assert.ok(asText(last.content).includes('Quiero 2 cajas\n¿Llegan mañana?'), 'los pendientes entran como el mensaje actual');
      const occurrences = sent.filter((m) => asText(m.content).includes('Quiero 2 cajas')).length;
      assert.equal(occurrences, 1, 'el LLM no ve los pendientes dos veces');
      assert.ok(sent.some((m) => m.role === 'assistant' && asText(m.content).includes('[Message written by a member of the business team (not the customer)]: Te escribo yo, soy Ana')));
      assert.ok(sent.some((m) => m.role === 'system' && asText(m.content).includes(BUSINESS_APP_NOTE)), 'nota de la app en el system');

      const r = await rows(conv);
      assert.equal(r.filter((m) => m.role === 'user').length, 3, 'no se vuelve a guardar el mensaje del cliente');
      assert.deepEqual(r[r.length - 1]!.content, 'Claro: 2 cajas, llegan mañana.');
      assert.equal(r.filter((m) => m.role === 'assistant').length, 2);
      assert.equal((await convRow(conv)).message_count, before + 1);
      assert.equal(await redis.get(usageKey(orgId)), '1', 'cuenta una respuesta');
      const ws = spy.emits.find((e) => e.event === 'message:new')!;
      assert.deepEqual((ws.payload['messages'] as Array<{ role: string }>).map((m) => m.role), ['assistant']);

      // El job corre otra vez: nada pendiente, ninguna respuesta más
      llmCalls.length = 0;
      await runWorker({ ...enqueued[0]!.job, pendingReply: { messageIds: enqueued[0]!.ids } });
      assert.equal(llmCalls.length, 0);
      assert.equal(await echoSvc.handleHumanIdle({ conversationId: conv, agentId: coexAgent, organizationId: orgId }, idleDeps), 'nothing_pending');
      assert.equal((await rows(conv)).length, r.length);
    });

    await t.test('vencimiento: último del dueño, ventana alargada o buffer pendiente → nada', async () => {
      const job = (conv: string) => ({ conversationId: conv, agentId: coexAgent, organizationId: orgId });
      enqueued.length = 0;

      const a = (await waConversation(coexAgent, '573100000008')).conv;
      await addMsg(a, 'user', 'hola', 300);
      await addMsg(a, 'human', 'Hola, ya te ayudo', 100, { source: 'business_app' });
      await q(`UPDATE conversations SET human_active_until = NOW() - interval '1 second' WHERE id = $1`, [a]);
      assert.equal(await echoSvc.handleHumanIdle(job(a), idleDeps), 'nothing_pending');

      const b = (await waConversation(coexAgent, '573100000009')).conv;
      await addMsg(b, 'user', 'hola', 30);
      await q(`UPDATE conversations SET human_active_until = NOW() + interval '3 minutes' WHERE id = $1`, [b]);
      assert.equal(await echoSvc.handleHumanIdle(job(b), idleDeps), 'window_extended');
      assert.ok((await convRow(b)).human_active_until, 'la ventana nueva queda');

      const c = (await waConversation(coexAgent, '573100000010')).conv;
      await addMsg(c, 'user', 'hola', 30);
      await q(`UPDATE conversations SET human_active_until = NOW() - interval '1 second' WHERE id = $1`, [c]);
      await redis.set(`job_id:${c}`, 'msg-x', 'EX', 60);
      assert.equal(await echoSvc.handleHumanIdle(job(c), idleDeps), 'buffer_pending');
      assert.equal(enqueued.length, 0);
    });

    await t.test('vencimiento: takeover, pausa, cerrada, pospuesta o derivada → nada', async () => {
      const cases: Array<[string, string]> = [
        ['takeover', `UPDATE conversations SET status = 'human_takeover', taken_over_by = $2 WHERE id = $1`],
        ['cerrada', `UPDATE conversations SET status = 'closed', closed_at = NOW() WHERE id = $1 AND $2::text IS NOT NULL`],
        ['pospuesta', `UPDATE conversations SET snoozed_until = NOW() + interval '1 hour' WHERE id = $1 AND $2::text IS NOT NULL`],
        ['derivada', `UPDATE conversations SET handed_off_at = NOW() WHERE id = $1 AND $2::text IS NOT NULL`],
      ];
      let n = 20;
      for (const [label, sql] of cases) {
        const conv = (await waConversation(coexAgent, `5731000000${n++}`)).conv;
        const u = await addMsg(conv, 'user', 'hola', 30);
        await q(sql, [conv, owner.id]);
        await q(`UPDATE conversations SET human_active_until = NOW() - interval '1 second' WHERE id = $1`, [conv]);
        assert.equal(await echoSvc.handleHumanIdle({ conversationId: conv, agentId: coexAgent, organizationId: orgId }, idleDeps), 'blocked', label);
        // Y si el job de respuesta ya estaba encolado, el worker tampoco responde
        llmCalls.length = 0;
        await runWorker({ conversationId: conv, agentId: coexAgent, organizationId: orgId, pendingReply: { messageIds: [u] } });
        assert.equal(llmCalls.length, 0, label);
      }
      const conv = (await waConversation(coexAgent, '573100000030')).conv;
      await addMsg(conv, 'user', 'hola', 30);
      await q(`UPDATE conversations SET human_active_until = NOW() - interval '1 second' WHERE id = $1`, [conv]);
      await q('UPDATE agents SET inbox_paused_at = NOW() WHERE id = $1', [coexAgent]);
      try {
        assert.equal(await echoSvc.handleHumanIdle({ conversationId: conv, agentId: coexAgent, organizationId: orgId }, idleDeps), 'blocked', 'pausa');
      } finally {
        await q('UPDATE agents SET inbox_paused_at = NULL WHERE id = $1', [coexAgent]);
      }
    });

    await t.test('regresión: WhatsApp API, web, Messenger, Instagram y Telegram responden igual que antes', async () => {
      let n = 40;
      // facebook = Messenger
      for (const channel of ['whatsapp', 'web', 'facebook', 'instagram', 'telegram']) {
        for (const agentId of channel === 'whatsapp' ? [apiAgent, coexAgent] : [apiAgent]) {
          const { conv } = await waConversation(agentId, `5731000000${n++}`, channel);
          llmCalls.length = 0;
          reply = `ok ${channel}`;
          await pushBuffer(conv, `hola por ${channel}`);
          await runWorker({ conversationId: conv, agentId, organizationId: orgId });
          assert.equal(llmCalls.length, 1, `${channel}: una llamada al LLM`);
          const r = await rows(conv);
          assert.deepEqual(r.map((m) => [m.role, m.content]), [['user', `hola por ${channel}`], ['assistant', `ok ${channel}`]], channel);
          assert.equal((await convRow(conv)).message_count, 2, channel);
          const sys = llmCalls[0]!.messages.filter((m) => m.role === 'system').map((m) => JSON.stringify(m.content)).join('');
          assert.ok(!sys.includes(BUSINESS_APP_NOTE), `${channel}: sin nota de la app`);
        }
      }
    });

    await t.test('ruta: human_idle_minutes 3–60, solo admins, solo coexistencia; /status lo devuelve', async () => {
      const put = (token: string, agentId: string, body: unknown) => fx.call(token, 'PUT', `/whatsapp/coexistence-settings/${agentId}`, body);
      const status = async () => (await fx.call(owner.token, 'GET', `/whatsapp/status/${coexAgent}`)).json;
      assert.equal((await status())['humanIdleMinutes'], 10);
      assert.equal((await put(owner.token, coexAgent, { humanIdleMinutes: 2 })).status, 400);
      assert.equal((await put(owner.token, coexAgent, { humanIdleMinutes: 61 })).status, 400);
      assert.equal((await put(owner.token, coexAgent, { humanIdleMinutes: 7.5 })).status, 400);
      assert.equal((await put(member.token, coexAgent, { humanIdleMinutes: 30 })).status, 403);
      assert.equal((await put(owner.token, apiAgent, { humanIdleMinutes: 30 })).status, 409);
      const ok = await put(owner.token, coexAgent, { humanIdleMinutes: 30 });
      assert.equal(ok.status, 200);
      assert.equal((await status())['humanIdleMinutes'], 30);
      const cfg = await q<{ m: string; c: string }>(`SELECT whatsapp_config->>'human_idle_minutes' AS m, whatsapp_config->>'connected' AS c FROM agents WHERE id = $1`, [coexAgent]);
      assert.deepEqual(cfg.rows[0], { m: '30', c: 'true' });
      assert.equal('humanIdleMinutes' in (await fx.call(owner.token, 'GET', `/whatsapp/status/${apiAgent}`)).json, false);
    });
  } finally {
    globalThis.fetch = realFetch;
    for (const conv of convIds) {
      const j = await humanIdleQueue.getJob(`human-idle-${conv}`);
      if (j) await j.remove().catch(() => {});
      redisKeys.push(`job_id:${conv}`, `preview:${conv}`);
    }
    const scoring = await scoringQueue.getJobs(['delayed', 'waiting']);
    for (const j of scoring) if (convIds.includes((j.data as { conversationId?: string }).conversationId ?? '')) await j.remove().catch(() => {});
    if (redisKeys.length) await redis.del(...redisKeys);
    await fx.cleanup();
    await Promise.all([humanIdleQueue.close(), messageQueue.close(), coexistenceSyncQueue.close(), scoringQueue.close()]);
    redis.disconnect();
  }
});
