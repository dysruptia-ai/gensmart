/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-59 (Grupo C, decisiones 1, 2 y 4).
 * - Siempre: `byoCoversProvider` (la clave propia solo cubre a su proveedor).
 * - Con WEB59_DB_TEST=1 (solo filas propias, se borran al final):
 *   1. roles en contactos y calendarios;
 *   2. borrar un agente: contactos y citas se quedan (089), calendarios compartidos se quedan y
 *      `delete-impact` dice lo mismo que pasa;
 *   3. el worker revisa el límite según el proveedor del agente, y la Bandeja solo con la clave de OpenAI.
 *   Nunca llama a un modelo: el worker se detiene en el límite o en el agente sin publicar.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Job } from 'bullmq';
import { byoCoversProvider } from './byo-coverage';

test('byoCoversProvider: solo Enterprise y solo el proveedor con su clave', () => {
  const openai = { byo_openai_key_encrypted: 'enc', byo_anthropic_key_encrypted: null };
  const anthropic = { byo_openai_key_encrypted: null, byo_anthropic_key_encrypted: 'enc' };
  const both = { byo_openai_key_encrypted: 'enc', byo_anthropic_key_encrypted: 'enc' };
  assert.equal(byoCoversProvider('enterprise', 'openai', openai), true);
  assert.equal(byoCoversProvider('enterprise', 'anthropic', anthropic), true);
  assert.equal(byoCoversProvider('enterprise', 'anthropic', openai), false, 'clave de OpenAI, agente Anthropic');
  assert.equal(byoCoversProvider('enterprise', 'openai', anthropic), false, 'clave de Anthropic, agente OpenAI');
  assert.equal(byoCoversProvider('enterprise', 'openrouter', both), false, 'OpenRouter siempre cuenta');
  assert.equal(byoCoversProvider('pro', 'openai', both), false, 'no Enterprise');
  assert.equal(byoCoversProvider('enterprise', 'openai', null), false);
  assert.equal(byoCoversProvider('enterprise', undefined, both), false, 'sin agente, cuenta');
});

const dbEnabled = process.env['WEB59_DB_TEST'] === '1';

test('web-59 con la base', { skip: !dbEnabled }, async (t) => {
  const { startInboxFixture, errorCode } = await import('./inbox-test-fixture');
  const fx = await startInboxFixture('iweb59');
  try {
    const org = await fx.makeOrg('pro');
    const owner = await fx.makeUser(org, 'Duena', 'owner');
    const admin = await fx.makeUser(org, 'Admin', 'admin');
    const member = await fx.makeUser(org, 'Miembro', 'member');
    const agent = await fx.makeAgent(org, 'Ventas');

    await t.test('1. roles en contactos y calendarios', async () => {
      const contact = async (name: string) =>
        (await fx.query<{ id: string }>('INSERT INTO contacts (organization_id, agent_id, name) VALUES ($1, $2, $3) RETURNING id', [org, agent, name])).rows[0]!.id;
      const calendar = async (name: string) =>
        (await fx.query<{ id: string }>('INSERT INTO calendars (organization_id, name) VALUES ($1, $2) RETURNING id', [org, name])).rows[0]!.id;
      const c1 = await contact('Uno');
      const cal1 = await calendar('Consultas');

      // ── miembro: 403 en lo restringido, nada cambia
      for (const [method, p, body] of [
        ['DELETE', `/contacts/${c1}`],
        ['POST', '/contacts/export', {}],
        ['DELETE', `/calendars/${cal1}`],
      ] as Array<[string, string, unknown?]>) {
        const r = await fx.call(member.token, method, p, body);
        assert.equal(r.status, 403, `${method} ${p}`);
        assert.equal(errorCode(r), 'FORBIDDEN', `${method} ${p}`);
      }
      assert.equal((await fx.query('SELECT 1 FROM contacts WHERE id = $1', [c1])).rows.length, 1);
      assert.equal((await fx.query('SELECT 1 FROM calendars WHERE id = $1', [cal1])).rows.length, 1);

      // ── miembro: lo que sigue abierto
      assert.equal((await fx.call(member.token, 'GET', '/contacts')).status, 200);
      assert.equal((await fx.call(member.token, 'GET', `/contacts/${c1}`)).status, 200);
      assert.equal((await fx.call(member.token, 'PUT', `/contacts/${c1}`, { name: 'Uno bis' })).status, 200);
      assert.equal((await fx.call(member.token, 'PUT', `/contacts/${c1}/stage`, { stage: 'opportunity' })).status, 200);
      assert.equal((await fx.call(member.token, 'GET', `/contacts/${c1}/timeline`)).status, 200);
      assert.equal((await fx.call(member.token, 'GET', `/contacts/${c1}/conversations`)).status, 200);
      assert.equal((await fx.call(member.token, 'GET', '/calendars')).status, 200);
      // crear y editar calendarios sigue abierto: la Agenda (web-56) se los deja a los miembros hoy
      const created = await fx.call(member.token, 'POST', '/calendars', { name: 'Del miembro' });
      assert.equal(created.status, 201);
      const memberCal = (created.json['calendar'] as { id: string }).id;
      assert.equal((await fx.call(member.token, 'PUT', `/calendars/${memberCal}`, { name: 'Del miembro 2' })).status, 200);
      const start = new Date(Date.now() + 2 * 86400000);
      start.setUTCHours(15, 0, 0, 0);
      const end = new Date(start.getTime() + 30 * 60000);
      const appt = await fx.call(member.token, 'POST', '/appointments', {
        calendarId: cal1,
        contactId: c1,
        title: 'Cita',
        startTime: start.toISOString(),
        endTime: end.toISOString(),
      });
      assert.equal(appt.status, 201, JSON.stringify(appt.json));
      const apptId = (appt.json['appointment'] as { id: string }).id;
      assert.equal((await fx.call(member.token, 'PUT', `/appointments/${apptId}`, { title: 'Cita 2' })).status, 200);
      assert.equal((await fx.call(member.token, 'DELETE', `/appointments/${apptId}`)).status, 200);
      const month = start.toISOString().slice(0, 7);
      const exp = await fetch(`${fx.base}/appointments/export?format=csv&month=${month}`, { headers: { Authorization: `Bearer ${member.token}` } });
      assert.equal(exp.status, 200, 'exportar el mes de la Agenda sigue abierto');
      await exp.text();

      // ── owner y admin: pasan
      const exportRes = await fetch(`${fx.base}/contacts/export`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' },
        body: '{}',
      });
      assert.equal(exportRes.status, 200);
      await exportRes.text();
      const exportOwner = await fetch(`${fx.base}/contacts/export`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
        body: '{}',
      });
      assert.equal(exportOwner.status, 200);
      await exportOwner.text();
      const c2 = await contact('Dos');
      // la ruta responde 204 (como en producción)
      assert.equal((await fx.call(admin.token, 'DELETE', `/contacts/${c2}`)).status, 204);
      assert.equal((await fx.call(owner.token, 'DELETE', `/contacts/${c1}`)).status, 204);
      assert.equal((await fx.call(admin.token, 'DELETE', `/calendars/${memberCal}`)).status, 200);
      assert.equal((await fx.call(owner.token, 'DELETE', `/calendars/${cal1}`)).status, 200);
    });

    await t.test('2. borrar un agente: contactos, citas y calendarios compartidos', async () => {
      const gone = await fx.makeAgent(org, 'Para borrar');
      const other = await fx.makeAgent(org, 'Asistente 2');
      const cal = async (name: string, agentId: string) =>
        (await fx.query<{ id: string }>('INSERT INTO calendars (organization_id, agent_id, name) VALUES ($1, $2, $3) RETURNING id', [org, agentId, name])).rows[0]!.id;
      const own = await cal('Solo mío', gone);
      const shared = await cal('Consultas', gone);
      const legacy = await cal('Heredado', gone);
      // otro agente usa `shared` por calendar_ids y `legacy` por el calendar_id heredado
      await fx.query(`INSERT INTO agent_tools (agent_id, type, name, config) VALUES ($1, 'scheduling', 'Agenda', $2)`, [
        other,
        JSON.stringify({ calendar_ids: [shared] }),
      ]);
      await fx.query(`INSERT INTO agent_tools (agent_id, type, name, config, is_enabled) VALUES ($1, 'scheduling', 'Agenda vieja', $2, false)`, [
        other,
        JSON.stringify({ calendar_id: legacy }),
      ]);
      // y el propio agente también los usa (no cuenta como "otro")
      await fx.query(`INSERT INTO agent_tools (agent_id, type, name, config) VALUES ($1, 'scheduling', 'Agenda', $2)`, [
        gone,
        JSON.stringify({ calendar_ids: [own, shared, legacy] }),
      ]);

      // contacto del agente con una conversación cerrada; citas en los tres calendarios
      const conv = await fx.makeConversation(org, gone, { status: 'closed' });
      const contactId = (await fx.query<{ contact_id: string }>('SELECT contact_id FROM conversations WHERE id = $1', [conv])).rows[0]!.contact_id;
      const appt = async (calendarId: string) =>
        (
          await fx.query<{ id: string }>(
            `INSERT INTO appointments (organization_id, calendar_id, contact_id, conversation_id, title, start_time, end_time)
             VALUES ($1, $2, $3, $4, 'Cita', NOW() + interval '1 day', NOW() + interval '1 day 30 min') RETURNING id`,
            [org, calendarId, contactId, conv]
          )
        ).rows[0]!.id;
      const apptOwn = await appt(own);
      await appt(own);
      const apptShared = await appt(shared);
      const apptLegacy = await appt(legacy);
      // la conversación de otro agente con el mismo contacto: no se toca
      const otherConv = await fx.makeConversation(org, other, { status: 'closed', contactId });

      // ── delete-impact: solo owner y admin; no cambia nada
      assert.equal((await fx.call(member.token, 'GET', `/agents/${gone}/delete-impact`)).status, 403);
      const imp = await fx.call(admin.token, 'GET', `/agents/${gone}/delete-impact`);
      assert.equal(imp.status, 200);
      const impact = imp.json['impact'] as {
        deletedCalendars: Array<{ id: string; name: string; appointments: number }>;
        keptCalendars: Array<{ id: string; name: string; usedBy: Array<{ id: string; name: string }> }>;
        conversations: number;
      };
      assert.deepEqual(impact.deletedCalendars, [{ id: own, name: 'Solo mío', appointments: 2 }]);
      assert.deepEqual(
        impact.keptCalendars.map((c) => [c.name, c.usedBy.map((u) => u.name)]).sort(),
        [
          ['Consultas', ['Asistente 2']],
          ['Heredado', ['Asistente 2']],
        ]
      );
      assert.equal(impact.conversations, 1);
      const before = await fx.query<{ agent_id: string | null }>('SELECT agent_id FROM calendars WHERE id = $1', [shared]);
      assert.equal(before.rows[0]!.agent_id, gone, 'delete-impact no cambia nada');

      // ── con una conversación activa: 409 como hoy, y nada cambia
      const active = await fx.makeConversation(org, gone, { status: 'active', contactId });
      const blocked = await fx.call(owner.token, 'DELETE', `/agents/${gone}`);
      assert.equal(blocked.status, 409);
      assert.equal(errorCode(blocked), 'AGENT_HAS_ACTIVE_CONVERSATIONS');
      assert.equal((await fx.query<{ agent_id: string | null }>('SELECT agent_id FROM calendars WHERE id = $1', [shared])).rows[0]!.agent_id, gone);
      await fx.query('DELETE FROM conversations WHERE id = $1', [active]);

      // ── borrar: ya no falla (089) y pasa lo que dijo delete-impact
      const del = await fx.call(owner.token, 'DELETE', `/agents/${gone}`);
      assert.equal(del.status, 200, JSON.stringify(del.json));
      assert.equal((await fx.query('SELECT 1 FROM agents WHERE id = $1', [gone])).rows.length, 0);
      assert.equal((await fx.query('SELECT 1 FROM calendars WHERE id = $1', [own])).rows.length, 0, 'el calendario solo de este agente se borra');
      assert.equal((await fx.query('SELECT 1 FROM appointments WHERE id = $1', [apptOwn])).rows.length, 0, 'con sus citas');
      const kept = await fx.query<{ id: string; agent_id: string | null }>('SELECT id, agent_id FROM calendars WHERE id = ANY($1::uuid[]) ORDER BY name', [[shared, legacy]]);
      assert.deepEqual(kept.rows.map((r) => r.agent_id), [null, null], 'los compartidos se quedan con agent_id NULL');
      const keptAppts = await fx.query<{ id: string; conversation_id: string | null; contact_id: string | null }>(
        'SELECT id, conversation_id, contact_id FROM appointments WHERE id = ANY($1::uuid[])',
        [[apptShared, apptLegacy]]
      );
      assert.equal(keptAppts.rows.length, 2, 'sus citas intactas');
      for (const r of keptAppts.rows) {
        assert.equal(r.conversation_id, null, 'la conversación borrada queda en NULL');
        assert.equal(r.contact_id, contactId, 'el contacto sigue');
      }
      const c = await fx.query<{ agent_id: string | null }>('SELECT agent_id FROM contacts WHERE id = $1', [contactId]);
      assert.equal(c.rows.length, 1, 'el contacto se queda');
      assert.equal(c.rows[0]!.agent_id, null);
      assert.equal((await fx.query('SELECT 1 FROM conversations WHERE id = $1', [conv])).rows.length, 0, 'sus conversaciones se borran (CASCADE)');
      assert.equal((await fx.query('SELECT 1 FROM conversations WHERE id = $1', [otherConv])).rows.length, 1);
      assert.equal(impact.conversations, 1, 'delete-impact contó la conversación que se borró');
    });

    await t.test('3. clave propia: el worker y la Bandeja', async () => {
      const { redis } = await import('../config/redis');
      const { processMessageForTests } = await import('../workers/message.worker');
      const { getAiAccess } = await import('./inbox-ai.service');
      const { encrypt } = await import('../config/encryption');
      const enc = encrypt('sk-web59-test');
      const spy = await fx.spyEmits();
      const ent = await fx.makeOrg('enterprise');
      const now = new Date();
      const usageKey = `usage:${ent}:${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}:messages`;
      // límite alcanzado: si el worker revisa el límite, avisa usage:limit_reached y no sigue
      await redis.set(usageKey, '999999', 'EX', 600);
      try {
        const setKeys = (openai: string | null, anthropic: string | null) =>
          fx.query('UPDATE organizations SET byo_openai_key_encrypted = $2, byo_anthropic_key_encrypted = $3 WHERE id = $1', [ent, openai, anthropic]);
        const agentWith = async (provider: string, model: string) => {
          const id = await fx.makeAgent(ent, provider);
          await fx.query('UPDATE agents SET llm_provider = $2, llm_model = $3 WHERE id = $1', [id, provider, model]);
          return id; // queda en borrador: si pasa el límite, el worker se detiene en el paso 5 (sin modelo)
        };
        const checksLimit = async (agentId: string): Promise<boolean> => {
          const conv = await fx.makeConversation(ent, agentId);
          spy.reset();
          await redis.rpush(`buffer:${conv}`, JSON.stringify({ type: 'text', content: 'hola', receivedAt: Date.now() }));
          await processMessageForTests({ data: { conversationId: conv, agentId, organizationId: ent } } as unknown as Job<{
            conversationId: string;
            agentId: string;
            organizationId: string;
          }>);
          return spy.emits.some((e) => e.event === 'usage:limit_reached');
        };
        const openaiAgent = await agentWith('openai', 'gpt-4o-mini');
        const anthropicAgent = await agentWith('anthropic', 'claude-haiku-4-5-20251001');
        const openrouterAgent = await agentWith('openrouter', 'openai/gpt-4o-mini');

        await setKeys(enc, null);
        assert.equal(await checksLimit(openaiAgent), false, 'clave de OpenAI + agente OpenAI: no revisa el límite');
        assert.equal(await checksLimit(anthropicAgent), true, 'clave de OpenAI + agente Anthropic: sí');
        assert.equal(await checksLimit(openrouterAgent), true, 'OpenRouter: sí');
        assert.equal((await getAiAccess(ent)).hasByoKey, true, 'Bandeja con clave de OpenAI: no cuenta');

        await setKeys(null, enc);
        assert.equal(await checksLimit(anthropicAgent), false, 'clave de Anthropic + agente Anthropic: no');
        assert.equal(await checksLimit(openaiAgent), true, 'clave de Anthropic + agente OpenAI: sí');
        const inbox = await getAiAccess(ent);
        assert.equal(inbox.hasByoKey, false, 'Bandeja solo con la de Anthropic: cuenta');
        assert.equal(inbox.limitReached, true, 'y respeta el límite');

        await fx.query(`UPDATE organizations SET plan = 'pro' WHERE id = $1`, [ent]);
        await setKeys(enc, enc);
        assert.equal(await checksLimit(openaiAgent), true, 'no Enterprise: sí');
        assert.equal((await getAiAccess(ent)).hasByoKey, false);
      } finally {
        await redis.del(usageKey);
      }
    });
  } finally {
    await fx.cleanup();
  }
});
