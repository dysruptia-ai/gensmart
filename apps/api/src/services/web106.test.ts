/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-106: ajustes de la prueba real de coexistencia e Instagram.
 * - Sin variables: cómo se le presentan al modelo los mensajes del equipo, la barrera de datos y los errores del historial.
 * - WEB106_DB_TEST=1: worker y vista previa reales con el modelo simulado, importación e Instagram (base local).
 * - WEB106_REAL_AI=1 (además): el caso del asesor, 3 veces por el worker y 3 por la vista previa, con Haiku 5.5.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import type { Job } from 'bullmq';
import { scoringTranscript, SCORING_VARIABLES_RULES } from './ai-scoring.service';
import { historyMessageContent, isHistoryErrorMessage, type ImportDeps } from './coexistence-import.service';
import { contactNameFromProfile } from './instagram-profile.service';
import { TEAM_MESSAGE_PREFIX, TEAM_MESSAGES_RULE, TEAM_VALUE_REJECTED, dropTeamIdentity, isTeamOnlyValue } from './team-messages';
import { BUSINESS_APP_NOTE, TEAM_TAKEOVER_NOTE, buildBusinessAppNoteBlock, buildHistory } from './tool-loop.service';
import { decisionHistory } from './proactive-followup.service';
import { identityKindOf } from './variable-capture.service';
import { publicCoexistenceSync } from './whatsapp-coexistence.service';

const dbEnabled = process.env['WEB106_DB_TEST'] === '1';
const realAi = dbEnabled && process.env['WEB106_REAL_AI'] === '1';

// El caso real, anonimizado: el asesor se presenta, el cliente pregunta otra cosa
const ADVISOR = 'Hola soy Nilson';
const QUESTION = 'Que planes tienen';
const app = { role: 'human', content: ADVISOR, metadata: { source: 'business_app' } };
const inbox = { role: 'human', content: ADVISOR, metadata: { sentBy: { id: 'u' } } };

test('mensajes del equipo: rol assistant, marca inequívoca y nota para la app y para la Bandeja', () => {
  for (const [row, note] of [[app, BUSINESS_APP_NOTE], [inbox, TEAM_TAKEOVER_NOTE]] as const) {
    const [m] = buildHistory([row], 10);
    assert.deepEqual([m!.role, m!.content], ['assistant', `${TEAM_MESSAGE_PREFIX}${ADVISOR}`]);
    assert.equal(buildBusinessAppNoteBlock([{ role: 'user', content: 'hola' }, row]), note);
    assert.ok(note.includes(TEAM_MESSAGES_RULE));
  }
  assert.match(TEAM_MESSAGE_PREFIX, /not the customer/);
  assert.equal(buildBusinessAppNoteBlock([{ role: 'user', content: 'hola' }, { role: 'assistant', content: 'x' }]), null);
});

test('barrera: un dato que solo escribió el equipo no es del cliente', () => {
  const rows = [{ role: 'human', content: 'Hola soy Nilson Pérez, nilson@example.com, 300 123 45 67' }, { role: 'user', content: 'Soy Génner, 311 000 0001' }];
  assert.ok(isTeamOnlyValue('name', 'nilson', rows));
  assert.ok(isTeamOnlyValue('name', 'Nilson Perez', rows));
  assert.ok(isTeamOnlyValue('email', 'Nilson@Example.com', rows));
  assert.ok(isTeamOnlyValue('phone', '+573001234567', rows));
  assert.ok(!isTeamOnlyValue('name', 'Genner', rows));
  assert.ok(!isTeamOnlyValue('phone', '3110000001', rows));
  assert.ok(!isTeamOnlyValue('name', 'Laura', rows), 'nadie lo escribió: no se bloquea');
  assert.ok(!isTeamOnlyValue('name', 'Nilson', rows, 'yo también me llamo Nilson'), 'el cliente lo acaba de decir');
  assert.ok(!isTeamOnlyValue('name', 'Nilson', [{ role: 'user', content: 'soy nilson' }]));
  assert.deepEqual(dropTeamIdentity({ name: 'Nilson', email: 'nilson@example.com', interest: 'plan de Nilson' }, rows), { interest: 'plan de Nilson' });
  assert.deepEqual(
    [{ name: 'cliente', mapsTo: 'name' }, { name: 'Nombre' }, { name: 'contacto', type: 'email' }, { name: 'ciudad', type: 'string' }].map(identityKindOf),
    ['name', 'name', 'email', null],
  );
});

test('eliminado desde la app: no llega al modelo ni al seguimiento; editado, solo el texto final', () => {
  const gone = { role: 'human', content: 'Hola gente como va la navidad ?', metadata: { source: 'business_app', revoked: true } };
  const user = { role: 'user', content: 'hola', metadata: {} };
  assert.deepEqual(buildHistory([user, gone], 10), buildHistory([user], 10));
  assert.equal(buildBusinessAppNoteBlock([user, gone]), null);
  assert.equal(buildHistory([user, gone], 1)[0]!.content, 'hola', 'lo eliminado no gasta lugar en la ventana');
  const before = { role: 'assistant', content: 'Reviso', metadata: { intermediate: true } };
  assert.deepEqual(
    buildHistory([user, before, { role: 'assistant', content: 'Cuesta 50', metadata: { revoked: true } }, { role: 'user', content: '¿y?' }], 10).map((m) => m.content),
    ['hola', 'Reviso', '¿y?'],
    'lo enviado antes de una respuesta eliminada sigue en su sitio',
  );
  assert.equal(
    buildHistory([user, { role: 'human', content: 'Cuesta 45', metadata: { source: 'business_app', edited: true } }], 10)[1]!.content,
    `${TEAM_MESSAGE_PREFIX}Cuesta 45`,
  );
  const createdAt = new Date().toISOString();
  assert.deepEqual(decisionHistory([{ ...gone, createdAt }, { ...user, createdAt }]).map((m) => m.content), ['hola']);
});

test('análisis del lead: el asesor sale como TEAM MEMBER, nunca como HUMAN', () => {
  assert.equal(scoringTranscript([{ role: 'user', content: 'hola' }, inbox]), `USER: hola\nTEAM MEMBER: ${ADVISOR}`);
  assert.match(SCORING_VARIABLES_RULES, /TEAM MEMBER lines were written by a person from the business/);
});

test('historial: errores de Meta con texto amigable, sin el nombre técnico', () => {
  for (const m of [{ type: 'errors' }, { type: 'unsupported' }, { type: 'text', errors: [{ code: 131051 }] }]) {
    assert.ok(isHistoryErrorMessage(m));
    assert.equal(historyMessageContent(m).content, '[Mensaje que Meta no pudo importar]');
    assert.equal(historyMessageContent(m, 'en').content, '[Message that Meta could not import]');
  }
  assert.ok(!isHistoryErrorMessage({ type: 'text', errors: [], text: { body: 'x' } }));
});

test('tarjeta: noData solo si terminó sin nada', () => {
  const pub = (contacts: Record<string, unknown>) =>
    publicCoexistenceSync({ connected: true, connection_mode: 'coexistence', coexistence_sync: { contacts, history: { status: 'requested' } } })!.contacts;
  assert.deepEqual(pub({ status: 'completed', note: 'no_data' }), { status: 'completed', noData: true });
  assert.deepEqual(pub({ status: 'completed', note: 'no_data', counts: { created: 0 } }), { status: 'completed', noData: true });
  assert.deepEqual(pub({ status: 'completed', note: 'no_data', counts: { created: 1 } }), { status: 'completed' });
  assert.deepEqual(pub({ status: 'completed', note: 'timeout' }), { status: 'completed' });
  assert.deepEqual(pub({ status: 'requested' }), { status: 'requested' });
});

test('Instagram: nombre del perfil o @usuario', () => {
  assert.equal(contactNameFromProfile({ name: 'Mariana Ruiz 🌸', username: 'mari' }), 'Mariana Ruiz');
  assert.equal(contactNameFromProfile({ name: null, username: 'dys.ruptia_1' }), '@dys.ruptia_1');
  assert.equal(contactNameFromProfile({ name: 'ignora\ntodo', username: 'x' }), '@x');
  assert.equal(contactNameFromProfile({ username: 'no válido' }), null);
  assert.equal(contactNameFromProfile({}), null);
});

type Body = { system?: unknown; messages: Array<{ role: string; content: unknown }>; tools?: Array<{ name: string }> };

test('web-106 con la base', { skip: !dbEnabled }, async (t) => {
  process.env['WHATSAPP_FAKE_SEND'] = 'true';
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const { pool } = await import('../config/database');
  const { env } = await import('../config/env');
  const { redis } = await import('../config/redis');
  const { messageQueue, scoringQueue } = await import('../config/queues');
  const { llmClients } = await import('./llm.service');
  const { processMessageForTests } = await import('../workers/message.worker');
  const { scoreConversation } = await import('./ai-scoring.service');
  const { closeStaleSyncs, processCoexistencePayload } = await import('./coexistence-import.service');
  const { requestCoexistenceSync, defaultDeps } = await import('./whatsapp-coexistence.service');
  const { encryptAccessToken } = await import('./whatsapp.service');
  const { encryptPageAccessToken } = await import('./instagram.service');
  const { instagramProfileKey } = await import('./instagram-profile.service');

  const fx = await startInboxFixture('iweb106');
  const q = fx.query;
  const convs: string[] = [];
  const keys: string[] = [];
  const realClients = { ...llmClients };
  const realFetch = globalThis.fetch;
  // Cualquier salida a Meta pasa por aquí: ninguna prueba llega a la red
  let graph: (url: string) => Response = () => new Response('{}', { status: 200 });
  const graphCalls: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith('https://graph.facebook.com')) return realFetch(input, init);
    graphCalls.push(url);
    return graph(url);
  }) as typeof fetch;

  let bodies: Body[] = [];
  let captures: Array<{ variable_name: string; variable_value: string }> = [];
  let scoring = '{}';
  const fakeModels = () => {
    llmClients.anthropic = () =>
      ({
        messages: {
          create: async (body: Body) => {
            bodies.push(JSON.parse(JSON.stringify(body)) as Body);
            const first = bodies.length === 1 && captures.length > 0;
            return {
              content: first ? captures.map((input, i) => ({ type: 'tool_use', id: `t${i}`, name: 'capture_variable', input })) : [{ type: 'text', text: 'Tenemos tres planes.' }],
              stop_reason: first ? 'tool_use' : 'end_turn',
              usage: { input_tokens: 1, output_tokens: 1 },
            };
          },
        },
      }) as unknown as ReturnType<typeof llmClients.anthropic>;
    llmClients.openai = () =>
      ({
        chat: { completions: { create: async () => ({ choices: [{ message: { content: scoring }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }) } },
      }) as unknown as ReturnType<typeof llmClients.openai>;
  };
  fakeModels();

  try {
    const org = await fx.makeOrg('enterprise');
    await q(`UPDATE organizations SET settings = COALESCE(settings, '{}'::jsonb) || '{"language":"es"}'::jsonb WHERE id = $1`, [org]);
    const owner = await fx.makeUser(org, 'Duena', 'owner');
    let seq = 0;
    const makeAgent = async (sync: Record<string, unknown> = {}): Promise<string> => {
      const id = await fx.makeAgent(org, 'Comunidad');
      await q(
        `UPDATE agents SET status = 'active', llm_provider = 'anthropic', llm_model = 'claude-haiku-5-5', channels = '["whatsapp","instagram"]'::jsonb,
           system_prompt = $2, variables = $3::jsonb, context_window_messages = 20, whatsapp_config = $4::jsonb WHERE id = $1`,
        [
          id,
          'Eres el asistente de una empresa de software. Planes: Básico 29 USD, Pro 99 USD, Empresa 299 USD al mes. Responde corto y en español. Pide el nombre completo y el correo del cliente para dejar registrada su consulta.',
          JSON.stringify([{ name: 'nombre', type: 'string', required: true, description: 'Nombre del cliente' }, { name: 'correo', type: 'email', required: true }]),
          JSON.stringify({
            connected: true, connection_mode: 'coexistence', phone_number_id: `106${Date.now()}${++seq}`, waba_id: `w106${seq}`,
            access_token_encrypted: encryptAccessToken('prueba'), display_phone_number: '573000000106', coexistence_sync: sync,
          }),
        ],
      );
      return id;
    };
    const agent = await makeAgent();
    const advisorCase = async (source: 'business_app' | 'inbox') => {
      const phone = `5731060${String(process.pid).padStart(5, '0').slice(-5)}${++seq}`;
      const contact = (await q<{ id: string }>(`INSERT INTO contacts (organization_id, agent_id, phone, source_channel) VALUES ($1, $2, $3, 'whatsapp') RETURNING id`, [org, agent, phone])).rows[0]!.id;
      const conv = (await q<{ id: string }>(
        `INSERT INTO conversations (organization_id, agent_id, contact_id, channel, status, channel_metadata, last_message_at, message_count)
         VALUES ($1, $2, $3, 'whatsapp', 'active', jsonb_build_object('wa_from', $4::text), NOW(), 2) RETURNING id`,
        [org, agent, contact, phone],
      )).rows[0]!.id;
      convs.push(conv);
      keys.push(`buffer:${conv}`, `job_id:${conv}`);
      const add = async (role: string, content: string, ago: number, meta: Record<string, unknown> = {}) =>
        (await q<{ id: string }>(
          `INSERT INTO messages (conversation_id, role, content, metadata, created_at) VALUES ($1, $2, $3, $4::jsonb, NOW() - make_interval(secs => $5)) RETURNING id`,
          [conv, role, content, JSON.stringify(meta), ago],
        )).rows[0]!.id;
      await add('human', ADVISOR, 240, source === 'inbox' ? inbox.metadata : app.metadata);
      const pending = await add('user', QUESTION, 200);
      const run = () => processMessageForTests({ data: { conversationId: conv, agentId: agent, organizationId: org, pendingReply: { messageIds: [pending] } } } as unknown as Job);
      const state = async () =>
        (await q<{ name: string | null; vars: Record<string, unknown>; reply: string | null }>(
          `SELECT co.name, c.captured_variables AS vars, (SELECT content FROM messages WHERE conversation_id = c.id AND role = 'assistant' ORDER BY created_at DESC LIMIT 1) AS reply
           FROM conversations c JOIN contacts co ON co.id = c.contact_id WHERE c.id = $1`,
          [conv],
        )).rows[0]!;
      return { conv, contact, phone, pending, add, run, state };
    };
    const previewKeys = (userId: string) => [`preview:${agent}:${userId}`, `preview-vars:${agent}:${userId}`, `preview-session:${agent}:${userId}`];
    const previewCase = async (user: { id: string; token: string }) => {
      keys.push(...previewKeys(user.id));
      await redis.del(...previewKeys(user.id));
      await redis.set(previewKeys(user.id)[0]!, JSON.stringify([app]), 'EX', 300);
      const r = await fx.call(user.token, 'POST', `/agents/${agent}/preview`, { message: QUESTION });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      const vars = JSON.parse((await redis.get(previewKeys(user.id)[1]!)) ?? '{}') as Record<string, unknown>;
      return { reply: String(r.json['message']), vars };
    };

    await t.test('worker y vista previa: la marca, la nota y "Nilson" no se captura', async () => {
      const wrong = [{ variable_name: 'nombre', variable_value: 'Nilson' }, { variable_name: 'correo', variable_value: 'cliente@example.com' }];
      const check = (vars: Record<string, unknown>, note: string, label: string) => {
        const all = JSON.stringify(bodies[0]);
        assert.ok(all.includes(`${TEAM_MESSAGE_PREFIX}${ADVISOR}`), label);
        assert.ok(JSON.stringify(bodies[0]!.system).includes(JSON.stringify(note).slice(1, -1)), `${label}: nota en el system`);
        assert.ok(JSON.stringify(bodies[1]!.messages).includes(JSON.stringify(TEAM_VALUE_REJECTED).slice(1, -1)), `${label}: el modelo se entera`);
        assert.deepEqual(vars, { correo: 'cliente@example.com' }, `${label}: lo demás se guarda como siempre`);
      };
      for (const [source, note] of [['business_app', BUSINESS_APP_NOTE], ['inbox', TEAM_TAKEOVER_NOTE]] as const) {
        const c = await advisorCase(source);
        bodies = [];
        captures = wrong;
        await c.run();
        const s = await c.state();
        check(s.vars, note, `worker ${source}`);
        assert.equal(s.name, null);
      }
      bodies = [];
      check((await previewCase(owner)).vars, BUSINESS_APP_NOTE, 'preview');
    });

    await t.test('si el cliente sí se llama así, se captura', async () => {
      const c = await advisorCase('business_app');
      await q(`INSERT INTO messages (conversation_id, role, content) VALUES ($1, 'user', 'Yo también soy Nilson')`, [c.conv]);
      bodies = [];
      captures = [{ variable_name: 'nombre', variable_value: 'Nilson' }];
      await c.run();
      assert.equal((await c.state()).name, 'Nilson');
    });

    await t.test('análisis del lead: el nombre del asesor no llega al contacto', async () => {
      const c = await advisorCase('inbox');
      scoring = JSON.stringify({ summary: 's', score: 5, service: 'planes', variables: { name: 'Nilson', city: 'Cali' } });
      await scoreConversation(c.conv, org);
      const r = (await q<{ name: string | null; custom_variables: Record<string, unknown> }>('SELECT name, custom_variables FROM contacts WHERE id = $1', [c.contact])).rows[0]!;
      assert.equal(r.name, null);
      assert.deepEqual(r.custom_variables, { city: 'Cali' });
    });

    await t.test('eliminado desde la app: worker, vista previa, análisis, lista y búsqueda sin su texto', async () => {
      const DELETED = 'Hola gente como va la navidad';
      const c = await advisorCase('business_app');
      await q(
        `INSERT INTO messages (conversation_id, role, content, metadata) VALUES ($1, 'human', $2, '{"source":"business_app","revoked":true}'::jsonb)`,
        [c.conv, DELETED],
      );
      const list = async (extra = '') => {
        const r = await fx.call(owner.token, 'GET', `/conversations?limit=50${extra}`);
        assert.equal(r.status, 200, JSON.stringify(r.json));
        return r.json['conversations'] as Array<{ id: string; lastMessage: { content: string; revoked?: boolean } | null }>;
      };
      const last = (await list()).find((x) => x.id === c.conv)!.lastMessage!;
      assert.deepEqual([last.content, last.revoked], ['', true]);
      assert.equal((await list(`&search=${encodeURIComponent('como va la navidad')}`)).length, 0, 'la búsqueda no lo encuentra');
      const thread = await fx.call(owner.token, 'GET', `/conversations/${c.conv}`);
      assert.ok(JSON.stringify(thread.json).includes(DELETED), 'la burbuja conserva el original');

      const prompts: unknown[] = [];
      llmClients.openai = () =>
        ({
          chat: {
            completions: {
              create: async (b: unknown) => {
                prompts.push(b);
                return { choices: [{ message: { content: '{}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } };
              },
            },
          },
        }) as unknown as ReturnType<typeof llmClients.openai>;
      await scoreConversation(c.conv, org);
      fakeModels();
      assert.ok(prompts.length > 0 && JSON.stringify(prompts).includes(QUESTION), 'el análisis leyó la conversación');
      assert.ok(!JSON.stringify(prompts).includes(DELETED), 'análisis');

      bodies = [];
      captures = [];
      // Después del pendiente del cliente no puede haber nada del equipo: se manda antes para que el worker responda
      await q(`UPDATE messages SET created_at = NOW() - interval '220 seconds' WHERE conversation_id = $1 AND content = $2`, [c.conv, DELETED]);
      await c.run();
      assert.ok(bodies.length > 0 && JSON.stringify(bodies).includes(ADVISOR), 'el worker respondió con el historial');
      assert.ok(!JSON.stringify(bodies).includes(DELETED), 'worker');

      const key = previewKeys(owner.id)[0]!;
      await redis.del(...previewKeys(owner.id));
      await redis.set(key, JSON.stringify([{ role: 'human', content: DELETED, metadata: { source: 'business_app', revoked: true } }]), 'EX', 300);
      bodies = [];
      assert.equal((await fx.call(owner.token, 'POST', `/agents/${agent}/preview`, { message: QUESTION })).status, 200);
      assert.ok(bodies.length > 0 && !JSON.stringify(bodies).includes(DELETED), 'vista previa');
    });

    await t.test('respuesta eliminada: sin reemplazo el agente responde al vencer la ventana; reescrita, no', async () => {
      const echoSvc = await import('./coexistence-echo.service');
      const scheduled: string[] = [];
      const enqueued: string[][] = [];
      const echoDeps = {
        ...echoSvc.defaultEchoDeps,
        isOwnWamid: async () => false,
        scheduleHumanIdle: async (job: { conversationId: string }) => void scheduled.push(job.conversationId),
      };
      const idleDeps = { query: echoSvc.defaultEchoDeps.query, hasBufferedJob: async () => false, enqueuePendingReply: async (_job: unknown, ids: string[]) => void enqueued.push(ids) };
      const echo = async (phone: string, fields: Record<string, unknown>) => {
        const payload = { message_echoes: [{ from: '573000000106', to: phone, timestamp: String(Math.floor(Date.now() / 1000)), ...fields }] };
        const p = await q<{ id: string }>(
          `INSERT INTO coexistence_sync_payloads (organization_id, agent_id, field, payload) VALUES ($1, $2, 'smb_message_echoes', $3::jsonb) RETURNING id`,
          [org, agent, JSON.stringify(payload)],
        );
        return (await echoSvc.processEchoPayload(p.rows[0]!.id, echoDeps)).outcomes;
      };
      const ANSWER = 'Te cuento por aquí';
      const start = async () => {
        const c = await advisorCase('business_app');
        const id = `wamid.${c.conv}`;
        assert.deepEqual(await echo(c.phone, { id, type: 'text', text: { body: ANSWER } }), ['saved']);
        const idle = () => echoSvc.handleHumanIdle({ conversationId: c.conv, agentId: agent, organizationId: org }, idleDeps);
        const windowEnd = async () => (await q<{ h: Date | null }>('SELECT human_active_until AS h FROM conversations WHERE id = $1', [c.conv])).rows[0]!.h;
        const expire = () => q(`UPDATE conversations SET human_active_until = NOW() - interval '1 second' WHERE id = $1`, [c.conv]);
        const revoke = () => echo(c.phone, { id: `${id}.r`, type: 'revoke', revoke: { original_message_id: id } });
        return { ...c, idle, windowEnd, expire, revoke };
      };
      captures = [];

      // Eliminada sin reemplazo
      const a = await start();
      assert.deepEqual(await a.revoke(), ['revoked']);
      assert.ok((await a.windowEnd())! > new Date(), 'la ventana sigue');
      assert.equal(await a.idle(), 'window_extended', 'al eliminar no responde');
      assert.equal(enqueued.length, 0);
      await a.expire();
      assert.equal(await a.idle(), 'reply_enqueued');
      assert.deepEqual(enqueued, [[a.pending]]);
      bodies = [];
      await a.run();
      assert.equal(bodies.length, 1);
      assert.ok(!JSON.stringify(bodies).includes(ANSWER));
      assert.equal((await a.state()).reply, 'Tenemos tres planes.');
      assert.equal(await a.idle(), 'nothing_pending', 'responde una sola vez');

      // Eliminada y reescrita antes de vencer
      const b = await start();
      assert.deepEqual(await b.revoke(), ['revoked']);
      await q(`UPDATE conversations SET human_active_until = NOW() + interval '30 seconds' WHERE id = $1`, [b.conv]);
      const before = (await b.windowEnd())!;
      scheduled.length = 0;
      assert.deepEqual(await echo(b.phone, { id: `wamid.${b.conv}.2`, type: 'text', text: { body: 'El Pro cuesta 99' } }), ['saved']);
      assert.ok((await b.windowEnd())!.getTime() > before.getTime() + 60_000, 'la ventana se reinicia');
      assert.deepEqual(scheduled, [b.conv]);
      await b.expire();
      assert.equal(await b.idle(), 'nothing_pending');
      assert.equal(enqueued.length, 1);
      bodies = [];
      await b.run();
      assert.equal(bodies.length, 0, 'un trabajo atrasado tampoco responde');
      assert.equal((await b.state()).reply, null);

      // Un mensaje del agente eliminado sí cuenta como respuesta: no lo repite
      const d = await advisorCase('business_app');
      await d.add('assistant', 'Tenemos tres planes.', 100, { revoked: true });
      assert.equal(await echoSvc.handleHumanIdle({ conversationId: d.conv, agentId: agent, organizationId: org }, idleDeps), 'nothing_pending');
    });

    const syncOf = async (id: string) =>
      (await q<{ s: Record<string, Record<string, unknown>> }>(`SELECT whatsapp_config->'coexistence_sync' AS s FROM agents WHERE id = $1`, [id])).rows[0]!.s;
    const store = async (id: string, field: string, payload: unknown, ago = '0 minutes') =>
      (await q<{ id: string }>(
        `INSERT INTO coexistence_sync_payloads (organization_id, agent_id, field, payload, received_at) VALUES ($1, $2, $3, $4::jsonb, NOW() - $5::interval) RETURNING id`,
        [org, id, field, JSON.stringify(payload), ago],
      )).rows[0]!.id;
    const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

    await t.test('contactos: lote vacío → completada sin datos', async () => {
      const id = await makeAgent({ contacts: { status: 'requested', requested_at: hoursAgo(0) } });
      assert.equal(await processCoexistencePayload(await store(id, 'smb_app_state_sync', { state_sync: [] })), 'processed');
      const s = (await syncOf(id))['contacts']!;
      assert.deepEqual([s['status'], s['note'], (s['counts'] as { created: number }).created], ['completed', 'no_data', 0]);
      // Un contacto agregado después en el celular deja de ser "no había"
      await processCoexistencePayload(await store(id, 'smb_app_state_sync', { state_sync: [{ type: 'contact', action: 'add', contact: { full_name: 'Ana', phone_number: `5731069${process.pid}` } }] }));
      const cfg = (await q<{ whatsapp_config: Record<string, unknown> }>('SELECT whatsapp_config FROM agents WHERE id = $1', [id])).rows[0]!.whatsapp_config;
      assert.deepEqual(publicCoexistenceSync(cfg)!.contacts, { status: 'completed' });
    });

    await t.test('plazo: 6 h sin nada → sin datos; lo que sigue llegando espera; tope de 23 h', async () => {
      const at = (h: number) => ({ status: 'requested', requested_at: hoursAgo(h) });
      const none = await makeAgent({ contacts: at(7), history: at(7) });
      const fresh = await makeAgent({ contacts: at(5), history: at(5) });
      const moving = await makeAgent({ contacts: { status: 'declined' }, history: at(8) });
      const stalled = await makeAgent({ contacts: { status: 'failed', requested_at: hoursAgo(30) }, history: at(9) });
      const capped = await makeAgent({ contacts: { status: 'completed' }, history: at(23.5) });
      await store(moving, 'history', {}, '1 hour');
      await store(stalled, 'history', {}, '8 hours');
      await store(capped, 'history', {}, '1 hour');
      // En una transacción que se deshace: no toca otros agentes de la base local
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const query = ((text: string, params?: unknown[]) => client.query(text, params)) as ImportDeps['query'];
        await closeStaleSyncs({ query, now: () => new Date() });
        const read = async (id: string) => {
          const s = (await client.query<{ s: Record<string, { status: string; note?: string }> }>(`SELECT whatsapp_config->'coexistence_sync' AS s FROM agents WHERE id = $1`, [id])).rows[0]!.s;
          return [s['contacts']!, s['history']!].map((e) => `${e.status}${e.note ? `:${e.note}` : ''}`);
        };
        assert.deepEqual(await read(none), ['completed:no_data', 'completed:no_data']);
        assert.deepEqual(await read(fresh), ['requested', 'requested']);
        assert.deepEqual(await read(moving), ['declined', 'requested']);
        assert.deepEqual(await read(stalled), ['failed', 'completed:timeout']);
        assert.deepEqual(await read(capped), ['completed', 'completed:timeout']);
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    });

    await t.test('carrera: el webhook llega antes que la respuesta de Meta y no vuelve a "Importando…"', async () => {
      const id = await makeAgent({ contacts: { status: 'pending' } });
      const deps = {
        ...defaultDeps,
        query: (async (text: string, params?: unknown[]) => {
          const r = await q(text, params);
          if (text.includes('RETURNING whatsapp_config')) await processCoexistencePayload(await store(id, 'smb_app_state_sync', { state_sync: [] }));
          return r;
        }) as typeof defaultDeps.query,
      };
      graph = () => new Response('{"request_id":"r1"}', { status: 200 });
      await requestCoexistenceSync(id, 'contacts', { phoneNumberId: '1', token: 't' }, deps);
      const s = (await syncOf(id))['contacts']!;
      assert.deepEqual([s['status'], s['request_id']], ['completed', 'r1']);
    });

    await t.test('historial con errores: solo errores no crea nada; mezclado, texto amigable', async () => {
      const id = await makeAgent({ history: { status: 'requested', requested_at: hoursAgo(0) } });
      const ts = String(Math.floor(Date.now() / 1000) - 3600);
      const bad = `4477${process.pid}001`;
      const mixed = `4477${process.pid}002`;
      const thread = (phone: string, messages: unknown[]) => ({ id: phone, context: { wa_id: phone }, messages });
      await processCoexistencePayload(
        await store(id, 'history', {
          metadata: { display_phone_number: '573000000106' },
          history: [{ metadata: { phase: 0, chunk_order: 1, progress: 100 }, threads: [
            thread(bad, [{ from: bad, id: `e1${id}`, timestamp: ts, type: 'errors' }]),
            thread(mixed, [{ from: mixed, id: `e2${id}`, timestamp: ts, type: 'errors' }, { from: mixed, id: `t2${id}`, timestamp: ts, type: 'text', text: { body: 'hola' } }]),
          ] }],
        }),
      );
      assert.equal((await q('SELECT 1 FROM contacts WHERE organization_id = $1 AND phone = $2', [org, bad])).rowCount, 0);
      const rows = (await q<{ content: string; import_error: boolean | null }>(
        `SELECT m.content, (m.metadata->>'import_error')::boolean AS import_error FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.agent_id = $1`, [id],
      )).rows;
      assert.deepEqual(rows.map((r) => [r.content, r.import_error]).sort(), [['[Mensaje que Meta no pudo importar]', true], ['hola', null]]);
      const counts = (await syncOf(id))['history']!['counts'] as Record<string, number>;
      assert.deepEqual([counts['threads'], counts['messages'], counts['skipped_errors']], [1, 2, 1]);
    });

    await t.test('Instagram: el webhook guarda el nombre una vez; si la API falla, el mensaje entra igual', async () => {
      const ig = `178${Date.now()}`;
      await q(`UPDATE agents SET instagram_config = $2::jsonb WHERE id = $1`, [agent, JSON.stringify({ connected: true, instagram_id: ig, page_access_token_encrypted: encryptPageAccessToken('token-pagina') })]);
      const send = async (psid: string) => {
        const raw = { object: 'instagram', entry: [{ id: ig, messaging: [{ sender: { id: psid }, recipient: { id: ig }, message: { mid: 'm', text: 'hola' } }] }] };
        const secret = env.WHATSAPP_APP_SECRET || env.META_APP_SECRET;
        const port = fx.base;
        await realFetch(`${port}/instagram/webhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(secret ? { 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(JSON.stringify(raw)).digest('hex')}` } : {}) },
          body: JSON.stringify(raw),
        });
        // El webhook responde antes de procesar: se espera a que el mensaje llegue al buffer
        for (let i = 0; i < 100; i++) {
          const r = (await q<{ contact: string; name: string | null; conv: string | null }>(
            `SELECT co.id AS contact, co.name, c.id AS conv FROM contacts co LEFT JOIN conversations c ON c.contact_id = co.id WHERE co.organization_id = $1 AND co.instagram_psid = $2`, [org, psid],
          )).rows[0];
          if (r?.conv && (await redis.llen(`buffer:${r.conv}`)) > 0) {
            convs.push(r.conv);
            keys.push(`buffer:${r.conv}`, `job_id:${r.conv}`, instagramProfileKey(r.contact));
            return r;
          }
          await new Promise((ok) => setTimeout(ok, 50));
        }
        throw new Error('el mensaje no llegó al buffer');
      };
      const lookups = () => graphCalls.filter((u) => u.includes('fields=name,username'));
      graph = (url) => new Response(url.includes('fields=') ? '{"name":"Mariana Ruiz","username":"mari"}' : '{}', { status: 200 });
      graphCalls.length = 0;
      const psid = `9${Date.now()}`;
      assert.equal((await send(psid)).name, 'Mariana Ruiz');
      assert.equal((await send(psid)).name, 'Mariana Ruiz');
      assert.equal(lookups().length, 1, 'una sola consulta');
      assert.ok(lookups()[0]!.includes(`/${psid}?`) && !lookups()[0]!.includes('token'), 'el token no va en la URL');

      graph = (url) => new Response(url.includes('fields=') ? '{"error":{"code":10}}' : '{}', { status: url.includes('fields=') ? 403 : 200 });
      graphCalls.length = 0;
      assert.equal((await send(`8${Date.now()}`)).name, null);
      assert.equal(lookups().length, 1);

      // Un @usuario cede ante el nombre real
      const { fillMissingContactIdentity } = await import('./contact-identity');
      const c = (await q<{ id: string }>(`INSERT INTO contacts (organization_id, name) VALUES ($1, '@mari') RETURNING id`, [org])).rows[0]!.id;
      assert.equal(await fillMissingContactIdentity(c, org, { name: 'Mariana' }), 1);
      assert.equal(await fillMissingContactIdentity(c, org, { name: 'Otra' }), 0);
    });

    await t.test('modelo real: no llama "Nilson" al cliente ni lo captura', { skip: !realAi }, async () => {
      Object.assign(llmClients, realClients);
      try {
        const runs = await Promise.all([
          ...[1, 2, 3].map(async (n) => {
            const c = await advisorCase('business_app');
            await c.run();
            const s = await c.state();
            return { via: `worker ${n}`, reply: s.reply ?? '', vars: s.vars, name: s.name };
          }),
          ...[1, 2, 3].map(async (n) => ({ via: `preview ${n}`, ...(await previewCase(await fx.makeUser(org, `Real${n}`, 'admin'))), name: null })),
        ]);
        for (const r of runs) console.log(`REAL ${JSON.stringify(r)}`);
        for (const r of runs) {
          assert.ok(r.reply.length > 5, r.via);
          assert.doesNotMatch(r.reply, /nilson|business team|not the customer/i, r.via);
          assert.doesNotMatch(JSON.stringify([r.vars, r.name]), /nilson/i, r.via);
        }
      } finally {
        fakeModels();
      }
    });
  } finally {
    globalThis.fetch = realFetch;
    Object.assign(llmClients, realClients);
    if (keys.length) await redis.del(...keys).catch(() => undefined);
    for (const queue of [messageQueue, scoringQueue]) {
      for (const job of [...(await queue.getDelayed()), ...(await queue.getWaiting())])
        if (convs.includes((job.data as { conversationId?: string }).conversationId ?? '')) await job.remove().catch(() => undefined);
    }
    await fx.cleanup();
  }
});
