/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-111: contexto de organización por consulta y RLS.
 * - Sin variables: reglas del contexto y del aviso de consultas sin contexto.
 * - WEB111_DB_TEST=1: con la base local (migración 122) y `app.rls_mode = strict`. Si el usuario de la base es
 *   superusuario (se salta RLS), crea un rol temporal sin privilegios, prueba con él y lo borra al final.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { Client } from 'pg';
import type { Job } from 'bullmq';
import {
  MissingRlsContextError, bindContext, currentOrigin, currentScope, missingContextMode, missingContextStats, reportMissingContext,
  resetMissingContextStats, withOrgContext, withOrigin, withSystemContext,
} from '../config/rls-context';

const dbEnabled = process.env['WEB111_DB_TEST'] === '1';
const ORG = '11111111-1111-4111-8111-111111111111';

function withEnv(name: string, value: string | undefined, fn: () => void): void {
  const previous = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  try {
    fn();
  } finally {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  }
}

test('contexto: explícito, anidado y sin sistema por defecto', async () => {
  assert.equal(currentScope(), null);
  assert.throws(() => withOrgContext('', () => 1), /not a UUID/);
  assert.throws(() => withSystemContext('', () => 1), /reason/);
  await withOrgContext(ORG, async () => {
    await new Promise((r) => setTimeout(r, 1));
    assert.deepEqual(currentScope(), { kind: 'org', orgId: ORG });
    await withSystemContext('x', async () => assert.equal(currentScope()?.kind, 'system'));
    assert.equal(currentScope()?.kind, 'org');
  });
  withOrigin('GET /x', () => {
    assert.equal(currentScope(), null, 'el origen no da contexto');
    withOrgContext(ORG, () => assert.equal(currentOrigin(), 'GET /x'));
  });
  const bound = withOrgContext(ORG, () => bindContext(() => currentScope()?.kind));
  assert.equal(bound(), 'org');
  assert.equal(currentScope(), null);
});

test('consulta sin contexto: error en desarrollo; en producción un aviso por origen y un contador', () => {
  withEnv('RLS_MISSING_CONTEXT', undefined, () => {
    withEnv('NODE_ENV', 'production', () => assert.equal(missingContextMode(), 'warn'));
    withEnv('NODE_ENV', 'development', () => assert.equal(missingContextMode(), 'error'));
  });
  resetMissingContextStats();
  withEnv('RLS_MISSING_CONTEXT', 'error', () => {
    withOrigin('worker:x', () => assert.throws(() => reportMissingContext(), MissingRlsContextError));
  });
  const lines: string[] = [];
  const warn = console.warn;
  console.warn = (line: string) => void lines.push(line);
  try {
    withEnv('RLS_MISSING_CONTEXT', 'warn', () => {
      const from = (origin: string): void => withOrigin(origin, () => reportMissingContext());
      resetMissingContextStats();
      for (let i = 0; i < 5; i++) from('GET /a');
      for (let i = 0; i < 2; i++) from('GET /b');
    });
  } finally {
    console.warn = warn;
  }
  assert.equal(lines.length, 2, 'uno por origen');
  assert.match(lines[0]!, /^\[rls\] consulta sin contexto origen="GET \/a" veces=1 .*pila="at /);
  assert.equal(missingContextStats().total, 7);
  resetMissingContextStats();
});

/** URL de un rol al que RLS sí se le aplica, y cómo borrarlo. */
async function unprivilegedUrl(): Promise<{ url: string; drop: () => Promise<void> }> {
  const { env } = await import('../config/env');
  const admin = new Client({ connectionString: env.DATABASE_URL });
  await admin.connect();
  const me = (await admin.query<{ su: boolean; by: boolean; db: string }>(
    'SELECT rolsuper AS su, rolbypassrls AS by, current_database() AS db FROM pg_roles WHERE rolname = current_user'
  )).rows[0]!;
  if (!me.su && !me.by) {
    await admin.end();
    return { url: env.DATABASE_URL, drop: async () => undefined };
  }
  const role = `web111_${randomBytes(5).toString('hex')}`;
  const password = randomBytes(16).toString('hex');
  await admin.query(`CREATE ROLE ${role} LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${password}'`);
  await admin.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
  await admin.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${role}`);
  await admin.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${role}`);
  const url = new URL(env.DATABASE_URL);
  url.username = role;
  url.password = password;
  return {
    url: url.toString(),
    drop: async () => {
      await admin.query(`DROP OWNED BY ${role}`);
      await admin.query(`DROP ROLE ${role}`);
      await admin.end();
    },
  };
}

test('web-111 con la base, en modo estricto', { skip: !dbEnabled }, async (t) => {
  const { env } = await import('../config/env');
  const target = await unprivilegedUrl();
  env.DATABASE_URL = target.url;
  env.RLS_MODE = 'strict';

  // Todo lo que abre el pool se importa después de cambiar la conexión
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const { ContextClient, ContextPool, getClient, pool, query } = await import('../config/database');
  const { redis } = await import('../config/redis');
  const { encryptAccessToken } = await import('./whatsapp.service');
  const { dispatchWhatsAppWebhook } = await import('../routes/whatsapp');
  const { processMessageForTests } = await import('../workers/message.worker');
  const { messageQueue } = await import('../config/queues');
  const { runFollowup, defaultRunDeps, setFollowupQueueForTests, setProactiveGlobalForTests } = await import('./proactive-followup.service');
  const { runAppointmentReminder, defaultReminderDeps, setReminderQueueForTests } = await import('./appointment-reminder.service');
  const { processCoexistencePayload } = await import('./coexistence-import.service');
  const { withOrgOf } = await import('./org-lookup.service');
  const { markTiendanubeCustomer } = await import('./tiendanube-provisioning.service');

  // Fuera de cualquier contexto: las peticiones del servidor heredan el de quien lo levanta
  const fx = await startInboxFixture('web111');
  await fx.spyEmits();
  const sys = <T>(fn: () => Promise<T>): Promise<T> => withSystemContext('test', fn);
  const q = <T>(sql: string, params?: unknown[]) => sys(() => query<T>(sql, params));
  const one = async (sql: string, params?: unknown[]): Promise<string> => (await q<{ id: string }>(sql, params)).rows[0]!.id;

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('http://127.0.0.1')) return realFetch(input, init);
    if (!url.includes('api.openai.com')) return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    return new Response(
      JSON.stringify({
        id: 'x', object: 'chat.completion', created: 0, model: 'gpt-4o-mini',
        choices: [{ index: 0, message: { role: 'assistant', content: 'Sí, hacemos envíos a todo el país.' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }) as typeof fetch;

  const convs: string[] = [];
  /** Una organización con al menos una fila en cada tabla de la prueba. */
  const seed = async (label: string) => {
    const org = await sys(() => fx.makeOrg('enterprise'));
    const user = await sys(() => fx.makeUser(org, label, 'owner'));
    const agent = await sys(() => fx.makeAgent(org, `Agente ${label}`));
    const phoneId = `111${Date.now()}${Math.floor(Math.random() * 1e6)}`;
    await q(`UPDATE agents SET status = 'active', channels = '["whatsapp","web"]'::jsonb, whatsapp_config = $2::jsonb WHERE id = $1`, [
      agent,
      JSON.stringify({ connected: true, phone_number_id: phoneId, waba_id: `w${phoneId}`, connection_mode: 'coexistence', access_token_encrypted: encryptAccessToken('t') }),
    ]);
    const conv = await sys(() => fx.makeConversation(org, agent));
    convs.push(conv);
    const contact = (await q<{ contact_id: string }>('SELECT contact_id FROM conversations WHERE id = $1', [conv])).rows[0]!.contact_id;
    const calendar = await one(`INSERT INTO calendars (organization_id, agent_id, name) VALUES ($1, $2, 'C') RETURNING id`, [org, agent]);
    const appointment = await one(
      `INSERT INTO appointments (organization_id, agent_id, calendar_id, contact_id, conversation_id, title, status, start_time, end_time)
       VALUES ($1, $2, $3, $4, $5, 'Cita', 'scheduled', date_trunc('minute', NOW()) + interval '24 hours', date_trunc('minute', NOW()) + interval '25 hours') RETURNING id`,
      [org, agent, calendar, contact, conv]
    );
    await q(`INSERT INTO dropi_orders (organization_id, agent_id, contact_id, conversation_id, total, currency) VALUES ($1, $2, $3, $4, 10, 'COP')`, [org, agent, contact, conv]);
    await q(`INSERT INTO store_orders (organization_id, platform, store_id, external_order_id) VALUES ($1, 'tiendanube', $2, 'p1')`, [org, `s-${org}`]);
    await q(`INSERT INTO agent_followups (organization_id, agent_id, conversation_id, attempt, status, scheduled_for, channel) VALUES ($1, $2, $3, 1, 'scheduled', NOW() - interval '1 minute', 'web')`, [org, agent, conv]);
    await q(`INSERT INTO appointment_reminders (organization_id, agent_id, appointment_id, offset_h, appointment_start, scheduled_for)
             SELECT organization_id, agent_id, id, 24, start_time, NOW() - interval '1 minute' FROM appointments WHERE id = $1`, [appointment]);
    await q(`INSERT INTO whatsapp_templates (organization_id, waba_id, name, language, status) VALUES ($1, $2, 'saludo', 'es', 'APPROVED')`, [org, `w${phoneId}`]);
    const file = await one(`INSERT INTO knowledge_files (agent_id, filename, file_type) VALUES ($1, 'a.txt', 'txt') RETURNING id`, [agent]);
    await q(`INSERT INTO knowledge_chunks (agent_id, file_id, content) VALUES ($1, $2, 'texto')`, [agent, file]);
    await q(`INSERT INTO agent_tools (agent_id, type, name, config) VALUES ($1, 'custom_function', 'f', '{}')`, [agent]);
    await q(`INSERT INTO agent_versions (agent_id, version, system_prompt, llm_provider, llm_model, published_by) VALUES ($1, 1, 'x', 'openai', 'gpt-4o-mini', $2)`, [agent, user.id]);
    await q(`INSERT INTO notifications (organization_id, user_id, type, title, message) VALUES ($1, $2, 'x', 't', 'm')`, [org, user.id]);
    await q(`INSERT INTO contact_stage_history (organization_id, contact_id, to_stage) VALUES ($1, $2, 'opportunity')`, [org, contact]);
    return { org, user, agent, conv, contact, appointment, phoneId };
  };

  /** Tabla → la condición que dice de qué organización es cada fila. */
  const viaAgent = '(SELECT a.organization_id FROM agents a WHERE a.id = agent_id)';
  const TABLES: Record<string, string> = {
    organizations: 'id', users: 'organization_id', user_organizations: 'organization_id', agents: 'organization_id',
    contacts: 'organization_id', conversations: 'organization_id', calendars: 'organization_id', appointments: 'organization_id',
    appointment_reminders: 'organization_id', agent_followups: 'organization_id', dropi_orders: 'organization_id',
    store_orders: 'organization_id', whatsapp_templates: 'organization_id', notifications: 'organization_id',
    contact_stage_history: 'organization_id',
    messages: '(SELECT c.organization_id FROM conversations c WHERE c.id = conversation_id)',
    knowledge_files: viaAgent, knowledge_chunks: viaAgent, agent_tools: viaAgent, agent_versions: viaAgent,
  };

  try {
    const a = await seed('Ana');
    const b = await seed('Beto');
    const asA = <T>(fn: () => Promise<T>): Promise<T> => withOrgContext(a.org, fn);

    await t.test('el rol de la prueba no se salta RLS y las políticas están en todas las tablas', async () => {
      const r = await q<{ su: boolean; by: boolean }>('SELECT rolsuper AS su, rolbypassrls AS by FROM pg_roles WHERE rolname = current_user');
      assert.deepEqual(r.rows[0], { su: false, by: false });
      // Una tabla nueva con organization_id tiene que nacer con RLS (o decir aquí por qué no)
      const GLOBAL_WITH_ORG = ['partner_commissions', 'partner_refund_alerts'];
      const open = await q<{ relname: string }>(
        `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_attribute at ON at.attrelid = c.oid AND at.attname = 'organization_id' AND NOT at.attisdropped
         WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT (c.relrowsecurity AND c.relforcerowsecurity) ORDER BY 1`
      );
      assert.deepEqual(open.rows.map((x) => x.relname), GLOBAL_WITH_ORG);
    });

    for (const [table, owner] of Object.entries(TABLES)) {
      await t.test(`${table}: A no ve ni cambia lo de B`, async () => {
        const owners = async (): Promise<Set<string>> =>
          new Set((await query<{ o: string }>(`SELECT DISTINCT ${owner} AS o FROM ${table}`)).rows.map((r) => r.o));
        assert.deepEqual([...(await asA(owners))], [a.org], 'sin filtrar, solo lo suyo');
        assert.equal((await owners()).size, 0, 'sin contexto, nada');
        const all = await sys(owners);
        assert.ok(all.has(a.org) && all.has(b.org), 'sistema: todas');

        const column = (await q<{ c: string }>(
          `SELECT column_name AS c FROM information_schema.columns WHERE table_name = $1 AND table_schema = 'public' ORDER BY (column_name = 'created_at') DESC, ordinal_position LIMIT 1`,
          [table]
        )).rows[0]!.c;
        const mine = Number((await q<{ n: string }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${owner} = $1`, [a.org])).rows[0]!.n);
        const theirs = Number((await q<{ n: string }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${owner} = $1`, [b.org])).rows[0]!.n);
        assert.ok(mine > 0 && theirs > 0);
        const client = await getClient();
        try {
          await client.query('BEGIN');
          const updated = await asA(async () => client.query(`UPDATE ${table} SET ${column} = ${column}`));
          assert.equal(updated.rowCount, mine, 'UPDATE sin WHERE: solo lo suyo');
          await client.query('ROLLBACK');
        } finally {
          client.release();
        }
      });
    }

    await t.test('A no puede crear, pasar ni borrar filas de B', async () => {
      const denied = /row-level security/;
      await assert.rejects(asA(() => query(`INSERT INTO contacts (organization_id, name) VALUES ($1, 'x')`, [b.org])), denied);
      await assert.rejects(asA(() => query(`INSERT INTO messages (conversation_id, role, content) VALUES ($1, 'user', 'x')`, [b.conv])), denied);
      await assert.rejects(asA(() => query(`INSERT INTO agent_tools (agent_id, type, name, config) VALUES ($1, 'mcp', 'x', '{}')`, [b.agent])), denied);
      await assert.rejects(asA(() => query('UPDATE contacts SET organization_id = $1', [b.org])), denied);
      await assert.rejects(query(`INSERT INTO contacts (organization_id, name) VALUES ($1, 'x')`, [a.org]), denied, 'sin contexto');
      for (const [table, id] of [['contacts', b.contact], ['conversations', b.conv], ['appointments', b.appointment], ['agents', b.agent]]) {
        assert.equal((await asA(() => query(`DELETE FROM ${table} WHERE id = $1`, [id]))).rowCount, 0, table);
      }
    });

    await t.test('subcuenta: ve su relación y a quien administra desde la cuenta principal; no puede cambiarlo', async () => {
      const child = await sys(() => fx.makeOrg('enterprise'));
      const link = await one(`INSERT INTO sub_accounts (parent_organization_id, child_organization_id, label) VALUES ($1, $2, 'S') RETURNING id`, [a.org, child]);
      const asChild = <T>(fn: () => Promise<T>): Promise<T> => withOrgContext(child, fn);
      try {
        assert.equal((await asChild(() => query('SELECT id FROM sub_accounts'))).rows.length, 1);
        assert.deepEqual((await asChild(() => query<{ id: string }>('SELECT id FROM users'))).rows, [{ id: a.user.id }]);
        assert.equal((await asChild(() => query(`UPDATE users SET name = 'x'`))).rowCount, 0);
        assert.equal((await asChild(() => query('DELETE FROM user_organizations'))).rowCount, 0);
        assert.equal((await asChild(() => query('SELECT id FROM contacts'))).rows.length, 0);
        assert.equal((await withOrgContext(b.org, () => query('SELECT id FROM sub_accounts'))).rows.length, 0);
      } finally {
        await q('DELETE FROM sub_accounts WHERE id = $1', [link]);
      }
    });

    await t.test('nombre de quien hizo algo aunque ya no esté; lo demás de esa persona no', async () => {
      const r = await asA(() => query<{ name: string; email: string | null }>('SELECT app_user_name($1) AS name, (SELECT email FROM users WHERE id = $1) AS email', [b.user.id]));
      assert.deepEqual(r.rows[0], { name: 'Beto', email: null });
      // Después de usarla, el contexto sigue siendo el de A
      const c = await asA(() => query<{ n: string; after: string }>(`SELECT app_user_name($1) AS n, (SELECT COUNT(*) FROM contacts WHERE organization_id = $2) AS after`, [b.user.id, b.org]));
      assert.equal(Number(c.rows[0]!.after), 0);
    });

    await t.test('el ajuste no pasa a la siguiente consulta de la misma conexión', async () => {
      const single = new ContextPool({ connectionString: target.url, max: 1, options: '-c app.rls_mode=strict', Client: ContextClient as unknown as new () => Client });
      const orgs = async (): Promise<string[]> =>
        (await single.query('SELECT DISTINCT organization_id AS o FROM contacts')).rows.map((r) => (r as { o: string }).o);
      try {
        assert.deepEqual(await asA(orgs), [a.org]);
        assert.deepEqual(await orgs(), [], 'después, sin contexto: nada');
        assert.deepEqual(await withOrgContext(b.org, orgs), [b.org]);
        assert.ok((await sys(orgs)).length >= 2);
        assert.deepEqual(await asA(orgs), [a.org], 'después de sistema, solo A');
        await assert.rejects(sys(() => single.query('SELECT 1 / 0')), /division by zero/);
        assert.deepEqual(await orgs(), [], 'después de un error');
        await assert.rejects(asA(() => single.query('esto no es sql')), /syntax error/);
        assert.deepEqual(await withOrgContext(b.org, orgs), [b.org]);

        // Transacción: cada consulta con el contexto de quien la pide, también al deshacer
        const client = await single.connect();
        const inTx = async (): Promise<number> => (await client.query('SELECT id FROM contacts WHERE organization_id = ANY($1)', [[a.org, b.org]])).rows.length;
        await client.query('BEGIN');
        const [nA, nB] = [await asA(inTx), await withOrgContext(b.org, inTx)];
        assert.ok(nA > 0 && nB > 0);
        assert.equal(await sys(inTx), nA + nB);
        assert.equal(await inTx(), 0, 'sin contexto en medio de la transacción');
        await assert.rejects(asA(() => client.query('SELECT 1 / 0')), /division by zero/);
        await client.query('ROLLBACK');
        assert.equal(await inTx(), 0);
        client.release();
        assert.deepEqual(await orgs(), []);
      } finally {
        await single.end();
      }
    });

    await t.test('muchas a la vez por el pool: cada una ve solo su organización', async () => {
      const wrong: string[] = [];
      await Promise.all(
        Array.from({ length: 300 }, async (_, i) => {
          const expected = i % 3 === 0 ? a.org : i % 3 === 1 ? b.org : null;
          const read = async (): Promise<string[]> => (await query<{ o: string }>('SELECT DISTINCT organization_id AS o FROM contacts')).rows.map((r) => r.o);
          const got = expected ? await withOrgContext(expected, read) : await read();
          if (got.join() !== (expected ?? '')) wrong.push(`${i}: ${got.join()}`);
        })
      );
      assert.deepEqual(wrong, []);
      assert.equal(pool.waitingCount, 0);
    });

    resetMissingContextStats();

    await t.test('WhatsApp entrante: el webhook guarda y el worker responde, solo en su organización', async () => {
      const from = `57311${Math.floor(1e6 + Math.random() * 8e6)}`;
      await dispatchWhatsAppWebhook({
        object: 'whatsapp_business_account',
        entry: [{ id: 'w', changes: [{ field: 'messages', value: {
          messaging_product: 'whatsapp', metadata: { phone_number_id: a.phoneId, display_phone_number: '1' },
          contacts: [{ profile: { name: 'Clienta' }, wa_id: from }],
          messages: [{ from, id: `wamid.${randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: '¿Hacen envíos?' } }],
        } }] }],
      } as never);
      const conv = (await q<{ id: string; organization_id: string }>(
        `SELECT c.id, c.organization_id FROM conversations c JOIN contacts ct ON ct.id = c.contact_id WHERE ct.phone LIKE '%' || $1`, [from]
      )).rows;
      assert.equal(conv.length, 1);
      assert.equal(conv[0]!.organization_id, a.org);
      convs.push(conv[0]!.id);
      await processMessageForTests({ data: { conversationId: conv[0]!.id, agentId: a.agent, organizationId: a.org } } as unknown as Job);
      const roles = (await q<{ role: string }>('SELECT role FROM messages WHERE conversation_id = $1 ORDER BY created_at, role DESC', [conv[0]!.id])).rows.map((m) => m.role);
      assert.deepEqual(roles.sort(), ['assistant', 'user']);
    });

    await t.test('seguimiento y recordatorio de cita: el barrido llega con un id y escribe en su organización', async () => {
      setProactiveGlobalForTests(true);
      setFollowupQueueForTests({ add: async () => undefined, remove: async () => undefined });
      setReminderQueueForTests({ add: async () => undefined, remove: async () => undefined });
      await q(`UPDATE agents SET proactive_config = $2::jsonb WHERE id = $1`, [a.agent, JSON.stringify({
        enabled: true, objective: 'custom', custom_objective: 'x', quiet_hours: { start: '00:00', end: '00:00' },
        appointments: { remind: true, remind_offsets_h: [24], template_id: null, offer_reschedule: false },
      })]);
      await q(`INSERT INTO agent_tools (agent_id, type, name, config, is_enabled)
               SELECT agent_id, 'scheduling', 'Agenda', jsonb_build_object('calendar_ids', jsonb_build_array(calendar_id)), true FROM appointments WHERE id = $1`, [a.appointment]);

      await q(`UPDATE conversations SET channel = 'whatsapp' WHERE id = $1`, [a.conv]);
      const r = await one('SELECT id FROM appointment_reminders WHERE organization_id = $1', [a.org]);
      const send = async () => ({ ok: true as const, externalId: `wamid.${randomUUID()}` });
      assert.equal(await runAppointmentReminder(r, { ...defaultReminderDeps, send }), 'sent');
      assert.equal((await q<{ status: string }>('SELECT status FROM appointment_reminders WHERE id = $1', [r])).rows[0]!.status, 'sent');

      // Otra persona, sin cita: preguntó, el agente respondió y no volvió a escribir
      const conv = await sys(() => fx.makeConversation(a.org, a.agent));
      convs.push(conv);
      await q(`UPDATE messages SET created_at = NOW() - interval '200 minutes' WHERE conversation_id = $1`, [conv]);
      await q(`INSERT INTO messages (conversation_id, role, content, created_at) VALUES ($1, 'assistant', '¿Te interesa el curso?', NOW() - interval '199 minutes')`, [conv]);
      const f = await one(
        `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, attempt, status, scheduled_for, channel) VALUES ($1, $2, $3, 1, 'scheduled', NOW() - interval '1 minute', 'web') RETURNING id`,
        [a.org, a.agent, conv]
      );
      const decision = JSON.stringify({ should_send: true, stage: 'interested', reason: 'r', message: '¿Seguimos con el curso?', customer_said_when: null, opted_out: false });
      const outcome = await runFollowup(f, {
        ...defaultRunDeps,
        decide: async () => ({ content: decision, usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2, costUsd: 0 }, finishReason: 'stop' }),
        send: async () => null,
      });
      const saved = (await q<{ status: string; reason: string | null }>('SELECT status, reason FROM agent_followups WHERE id = $1', [f])).rows[0]!;
      assert.deepEqual([outcome, saved.status], ['sent', 'sent'], saved.reason ?? '');
      assert.equal((await q<{ status: string }>('SELECT status FROM agent_followups WHERE organization_id = $1', [b.org])).rows[0]!.status, 'scheduled', 'el de B sigue igual');
    });

    await t.test('importación de coexistencia', async () => {
      const phone = `57322${Math.floor(1e6 + Math.random() * 8e6)}`;
      const p = await one(`INSERT INTO coexistence_sync_payloads (organization_id, agent_id, field, payload) VALUES ($1, $2, 'smb_app_state_sync', $3::jsonb) RETURNING id`, [
        a.org, a.agent, JSON.stringify({ state_sync: [{ type: 'contact', action: 'add', contact: { full_name: 'Importada', phone_number: phone } }] }),
      ]);
      // Como el worker: con la organización del aviso guardado
      assert.equal(await withOrgOf('coexistencePayload', p, () => processCoexistencePayload(p)), 'processed');
      const saved = await q<{ organization_id: string }>(`SELECT organization_id FROM contacts WHERE phone LIKE '%' || $1`, [phone]);
      assert.deepEqual(saved.rows, [{ organization_id: a.org }]);
    });

    await t.test('pedido pagado de Tiendanube: encuentra la tienda y toca solo a esa organización', async () => {
      const store = `t-${randomBytes(4).toString('hex')}`;
      await q(`UPDATE organizations SET billing_source = 'tiendanube', external_subscription_id = $2 WHERE id = $1`, [a.org, store]);
      await q(`UPDATE contacts SET email = 'compra@example.com' WHERE id = ANY($1::uuid[])`, [[a.contact, b.contact]]);
      const r = await markTiendanubeCustomer({ storeId: store, email: 'compra@example.com', orderId: 'o1', total: 5, currency: 'ARS' });
      assert.deepEqual([r.organizationId, r.contactIds, r.orderRecorded], [a.org, [a.contact], true]);
      const stages = await q<{ id: string; s: string }>('SELECT id, funnel_stage AS s FROM contacts WHERE id = ANY($1::uuid[])', [[a.contact, b.contact]]);
      assert.equal(stages.rows.find((x) => x.id === a.contact)!.s, 'customer');
      assert.notEqual(stages.rows.find((x) => x.id === b.contact)!.s, 'customer');
    });

    await t.test('API: cada quien ve lo suyo; Admin ve todas', async () => {
      const list = await fx.call(b.user.token, 'GET', '/conversations?range=all');
      assert.equal(list.status, 200);
      assert.deepEqual((list.json['conversations'] as Array<{ id: string }>).map((c) => c.id), [b.conv]);
      assert.equal((await fx.call(b.user.token, 'GET', `/conversations/${a.conv}`)).status, 404);
      const found = await fx.call(b.user.token, 'GET', '/conversations?search=hola');
      assert.deepEqual((found.json['conversations'] as Array<{ id: string }>).map((c) => c.id), [b.conv]);

      const express = (await import('express')).default;
      const adminRouter = (await import('../routes/admin')).default;
      const { generateAccessToken } = await import('../config/jwt');
      await q('UPDATE users SET is_super_admin = true WHERE id = $1', [a.user.id]);
      const app = express();
      app.use('/admin', adminRouter);
      const server = app.listen(0);
      try {
        const token = generateAccessToken({ userId: a.user.id, orgId: a.org, role: 'owner', email: 'x@example.com', isSuperAdmin: true });
        const port = (server.address() as { port: number }).port;
        const res = await fetch(`http://127.0.0.1:${port}/admin/organizations?limit=100&search=web111`, { headers: { Authorization: `Bearer ${token}` } });
        assert.equal(res.status, 200);
        const text = await res.text();
        assert.ok(text.includes(a.org) && text.includes(b.org));
      } finally {
        server.close();
      }
    });

    await t.test('ninguno de esos caminos consultó sin contexto', () => {
      assert.deepEqual(missingContextStats().byOrigin, {});
    });
  } finally {
    globalThis.fetch = realFetch;
    setProactiveGlobalForTests(null);
    setFollowupQueueForTests(null);
    setReminderQueueForTests(null);
    for (const conv of convs) {
      const jobId = await redis.get(`job_id:${conv}`);
      if (jobId) await (await messageQueue.getJob(jobId))?.remove().catch(() => undefined);
      await redis.del(`buffer:${conv}`, `job_id:${conv}`);
    }
    await sys(() => fx.cleanup());
    await target.drop();
  }
});
