/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-102b: si el cliente ya agendó o compró, el seguimiento proactivo no vuelve a escribir.
 * - Sin variables: orden de la regla dura y prompt de respaldo.
 * - WEB102B_DB_TEST=1: programar, ejecutar, cancelar, simular y métricas con la base local.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDecisionPrompt, hardRuleReason, setFollowupQueueForTests, setProactiveGlobalForTests, type RunDeps } from './proactive-followup.service';
import * as svc from './proactive-followup.service';
import { goalReachedFor } from './proactive-goal.service';

const dbEnabled = process.env['WEB102B_DB_TEST'] === '1';

test('regla dura: objetivo cumplido, sin tapar las reglas de cuenta, persona o baja', () => {
  const ok = {
    conv_status: 'active', snoozed_until: null, human_active_until: null, handoff_active: false, inbox_paused_at: null, opted_out_at: null,
    last_role: 'assistant', agent_status: 'active', planAllows: true, enabled: true, channel: 'whatsapp', attempt: 1, goalReached: true,
  } as Parameters<typeof hardRuleReason>[0];
  const now = new Date();
  assert.equal(hardRuleReason(ok, now), 'goal_reached');
  assert.equal(hardRuleReason({ ...ok, goalReached: false }, now), null);
  assert.equal(hardRuleReason({ ...ok, attempt: 4 }, now), 'goal_reached', 'antes que el tope de intentos');
  assert.equal(hardRuleReason({ ...ok, opted_out_at: '2026-12-01T00:00:00Z' }, now), 'opted_out');
  assert.equal(hardRuleReason({ ...ok, conv_status: 'closed' }, now), 'closed');
});

test('prompt: con una cita confirmada o un pedido creado, no enviar aunque quede una pregunta', () => {
  const { system } = buildDecisionPrompt({
    agentPrompt: 'x', objective: 'scheduling', attempt: 1, channel: 'web', windowOpen: null, localTime: 'now', history: [],
  } as unknown as Parameters<typeof buildDecisionPrompt>[0]);
  assert.match(system, /already has a confirmed appointment or a created order, send nothing \(should_send = false\), even if a question was left pending/);
});

test('web-102b con la base', { skip: !dbEnabled }, async (t) => {
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const { createAppointment, updateAppointment, cancelAppointment } = await import('./appointment.service');
  const { createRealDeps } = await import('./dropi-sales/service');
  const fx = await startInboxFixture('iweb102b');
  const q = fx.query;
  const HOUR = 3_600_000;
  const iso = (ms: number): string => new Date(Date.now() + ms).toISOString();
  const jobs = new Set<string>();
  setProactiveGlobalForTests(true);
  setFollowupQueueForTests({ add: async (id) => void jobs.add(id), remove: async (id) => void jobs.delete(id) });
  let aiCalls = 0;
  const sent: string[] = [];
  const deps: RunDeps = {
    now: () => new Date(),
    decide: async () => {
      aiCalls += 1;
      const content = JSON.stringify({ should_send: true, stage: 'booking', reason: 'r', message: '¿Este mismo número sirve?', customer_said_when: null, opted_out: false });
      return { content, usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, costUsd: 0.0002 }, finishReason: 'stop' } as unknown as Awaited<ReturnType<RunDeps['decide']>>;
    },
    send: async (_conv, _id, _agent, text) => {
      sent.push(text);
      return null;
    },
  };
  let org = '';
  try {
    org = await fx.makeOrg('pro');
    const owner = await fx.makeUser(org, 'Duena', 'owner');
    const makeAgent = async (name: string): Promise<string> => {
      const id = await fx.makeAgent(org, name);
      const config = { enabled: true, objective: 'scheduling', preset: 'scheduling', quiet_hours: { start: '00:00', end: '00:00' }, use_tools: false };
      await q(`UPDATE agents SET status = 'active', proactive_config = $2::jsonb WHERE id = $1`, [id, JSON.stringify(config)]);
      return id;
    };
    const agent = await makeAgent('Mariana');
    const other = await makeAgent('Otro');
    const calendar = (await q<{ id: string }>(`INSERT INTO calendars (organization_id, name, timezone) VALUES ($1, 'Llamadas', 'America/Bogota') RETURNING id`, [org])).rows[0]!.id;
    const say = (c: string, role: string, text: string, minutesAgo = 9) =>
      q(`INSERT INTO messages (conversation_id, role, content, created_at) VALUES ($1, $2, $3, NOW() - make_interval(mins => $4))`, [c, role, text, minutesAgo]);
    /** Conversación quieta: el cliente escribió y el agente respondió. */
    const conv = async (a = agent, contactId?: string): Promise<{ id: string; contact: string }> => {
      const id = await fx.makeConversation(org, a, contactId ? { contactId } : {});
      await say(id, 'assistant', 'Te cuento');
      return { id, contact: (await q<{ contact_id: string }>('SELECT contact_id FROM conversations WHERE id = $1', [id])).rows[0]!.contact_id };
    };
    const replied = (c: string, a = agent) => svc.onAgentReplied({ conversationId: c, agentId: a, organizationId: org, channel: 'web', plan: 'pro', partnerDemoOf: null });
    const rows = async (c: string) =>
      (await q<{ id: string; attempt: number; status: string; reason: string | null; llm_cost_usd: string | null }>(
        'SELECT id, attempt, status, reason, llm_cost_usd FROM agent_followups WHERE conversation_id = $1 ORDER BY created_at, attempt', [c]
      )).rows;
    const states = async (c: string) => (await rows(c)).map((r) => [r.status, r.reason]);
    const run = async (c: string) => {
      const row = (await rows(c)).find((r) => r.status === 'scheduled')!;
      await q(`UPDATE agent_followups SET scheduled_for = NOW() - interval '1 minute' WHERE id = $1`, [row.id]);
      return svc.runFollowup(row.id, deps);
    };
    // Cada cita en su propia hora: el calendario no admite cruces
    let slot = 24;
    const book = (over: Partial<Parameters<typeof createAppointment>[1]>) => {
      slot += 1;
      return createAppointment(org, { calendarId: calendar, title: 'Llamada', startTime: iso(slot * HOUR), endTime: iso(slot * HOUR + HOUR / 2), ...over });
    };
    /** Cita escrita directo en la base: no pasa por la cancelación. */
    const rawAppointment = (c: string | null, startMs: number, status = 'scheduled', contact: string | null = null, a: string | null = null) =>
      q(`INSERT INTO appointments (organization_id, conversation_id, contact_id, agent_id, start_time, end_time, status) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [org, c, contact, a, iso(startMs), iso(startMs + HOUR / 2), status]);
    const order = (c: string, status: string, daysAgo = 0, cached: string | null = null) =>
      q(`INSERT INTO dropi_orders (organization_id, agent_id, conversation_id, status_local, status_cached, total, currency, created_at) VALUES ($1,$2,$3,$4,$5,1000,'COP',NOW() - make_interval(hours => $6))`, [org, agent, c, status, cached, Math.round(daysAgo * 24)]);

    await t.test('cita futura: no programa, y un intento ya programado se omite sin llamar a la IA ni programar otro', async () => {
      const c = await conv();
      await rawAppointment(c.id, 24 * HOUR);
      await replied(c.id);
      assert.deepEqual(await states(c.id), []);

      const late = await conv();
      await replied(late.id);
      await rawAppointment(late.id, 24 * HOUR);
      aiCalls = 0;
      assert.equal(await run(late.id), 'skipped');
      assert.deepEqual(await states(late.id), [['skipped', 'goal_reached']]);
      assert.equal((await rows(late.id))[0]!.llm_cost_usd, null);
      assert.deepEqual([aiCalls, sent.length], [0, 0]);
    });

    await t.test('cita cancelada o pasada: vuelve a ser elegible cuando el agente responde', async () => {
      const c = await conv();
      const a = await book({ conversationId: c.id, contactId: c.contact, agentId: agent });
      await replied(c.id);
      assert.equal((await rows(c.id)).length, 0);
      await cancelAppointment(org, a.id);
      assert.equal((await rows(c.id)).length, 0, 'cancelar no programa nada por su cuenta');
      await replied(c.id);
      assert.deepEqual(await states(c.id), [['scheduled', null]]);

      const past = await conv();
      await rawAppointment(past.id, -2 * HOUR);
      assert.equal(await goalReachedFor(past.id), null);
      await replied(past.id);
      assert.deepEqual(await states(past.id), [['scheduled', null]]);

      const ongoing = await conv();
      await rawAppointment(ongoing.id, -HOUR / 4);
      assert.equal((await goalReachedFor(ongoing.id))?.kind, 'appointment', 'en curso todavía no pasó');
    });

    await t.test('createAppointment y reprogramar cancelan lo programado; el panel, por el contacto', async () => {
      const c = await conv();
      await replied(c.id);
      const before = jobs.size;
      await book({ conversationId: c.id, contactId: c.contact, agentId: agent });
      assert.deepEqual(await states(c.id), [['cancelled', 'goal_reached']]);
      assert.equal(jobs.size, before - 1, 'también quita el job');

      const panel = await conv();
      await replied(panel.id);
      const res = await fx.call(owner.token, 'POST', '/appointments', { calendarId: calendar, contactId: panel.contact, agentId: agent, title: 'Llamada', startTime: iso(500 * HOUR), endTime: iso(501 * HOUR) });
      assert.equal(res.status, 201);
      assert.deepEqual(await states(panel.id), [['cancelled', 'goal_reached']]);

      const moved = await conv();
      const old = await book({ conversationId: moved.id, startTime: iso(-50 * HOUR), endTime: iso(-49 * HOUR) });
      await replied(moved.id);
      assert.deepEqual(await states(moved.id), [['scheduled', null]], 'una cita pasada no cancela');
      await updateAppointment(org, old.id, { startTime: iso(600 * HOUR), endTime: iso(601 * HOUR) });
      assert.deepEqual(await states(moved.id), [['cancelled', 'goal_reached']]);
    });

    await t.test('el mismo contacto: con el mismo agente sí, con otro agente no', async () => {
      const a = await conv();
      const same = await conv(agent, a.contact);
      const elsewhere = await conv(other, a.contact);
      await replied(same.id);
      await replied(elsewhere.id, other);
      await book({ conversationId: a.id, contactId: a.contact, agentId: agent });
      assert.deepEqual(await states(same.id), [['cancelled', 'goal_reached']]);
      assert.deepEqual(await states(elsewhere.id), [['scheduled', null]]);
      assert.equal(await goalReachedFor(elsewhere.id), null);
    });

    await t.test('pedido de Dropi: creado en 7 días cuenta; desconocido, cancelado o viejo, no', async () => {
      const cases: Array<[string, number, string | null, boolean]> = [
        ['creada', 1, 'PENDIENTE', true], ['creada', 6.9, null, true], ['creada', 7.1, null, false],
        ['desconocido', 1, null, false], ['creada', 1, 'CANCELADO', false], ['creada', 1, 'DEVOLUCION', false], ['creada', 1, 'RECHAZADO', false],
      ];
      for (const [status, days, cached, reached] of cases) {
        const c = await conv();
        await order(c.id, status, days, cached);
        await replied(c.id);
        assert.equal((await goalReachedFor(c.id))?.kind ?? null, reached ? 'order' : null, `${status} ${days} ${cached}`);
        assert.equal((await rows(c.id)).length, reached ? 0 : 1, `${status} ${days} ${cached}`);
      }
    });

    await t.test('Dropi confirma el pedido: se cancela lo programado', async () => {
      const c = await conv();
      await replied(c.id);
      await order(c.id, 'desconocido');
      const id = (await q<{ id: string }>('SELECT id FROM dropi_orders WHERE conversation_id = $1', [c.id])).rows[0]!.id;
      await createRealDeps().orders.markCreated({ id, agentId: agent, externalOrderId: '96000001', status: 'PENDIENTE', carrierId: 1 });
      assert.deepEqual(await states(c.id), [['cancelled', 'goal_reached']]);
      const detail = (await fx.call(owner.token, 'GET', `/conversations/${c.id}`)).json['conversation'] as Record<string, unknown>;
      assert.deepEqual([detail['proactiveFollowup'], detail['proactiveGoal']], [null, 'order']);
    });

    await t.test('caso real: agendó, el agente dejó una pregunta y el ciclo nuevo no envía nada', async () => {
      const c = await conv();
      await q('DELETE FROM messages WHERE conversation_id = $1', [c.id]);
      await say(c.id, 'user', 'Quiero agendar una llamada', 60);
      await say(c.id, 'assistant', 'Tengo el miércoles a las 2:00 p. m. ¿Te sirve?', 59);
      await q(
        `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, attempt, status, scheduled_for, sent_at, decided_at, channel, created_at)
         SELECT $1, $2, $3, 1, 'sent', x, x, x, 'web', x FROM (SELECT NOW() - interval '30 minutes' AS x) t`,
        [org, agent, c.id]
      );
      await say(c.id, 'user', 'Sí, el miércoles a las 2', 10);
      await book({ conversationId: c.id, contactId: c.contact, agentId: agent });
      await say(c.id, 'assistant', 'Listo, quedó agendada. ¿Te escribimos a este mismo número o prefieres otro?', 9);
      aiCalls = 0;
      sent.length = 0;
      await replied(c.id);
      assert.deepEqual(await states(c.id), [['sent', null]], 'no empieza un ciclo nuevo');
      const sim = await svc.simulateFollowup(org, c.id, deps);
      assert.equal(sim.rule, 'goal_reached');
      assert.equal(sim.goal?.kind, 'appointment');
      assert.equal(sim.goal?.timezone, 'America/Bogota');
      assert.deepEqual([aiCalls, sent.length], [0, 0]);
    });

    await t.test('métricas y Bandeja: contador propio y aviso mientras la cita siga en pie', async () => {
      const metrics = () => svc.proactiveMetrics(org, agent);
      const before = await metrics();
      // Omitido al ejecutarse
      const skipped = await conv();
      await replied(skipped.id);
      await rawAppointment(skipped.id, 24 * HOUR);
      await run(skipped.id);
      assert.equal((await metrics()).goalReached, before.goalReached + 1);
      // Cancelado al agendar
      const c = await conv();
      await replied(c.id);
      const a = await book({ conversationId: c.id });
      assert.deepEqual(await states(c.id), [['cancelled', 'goal_reached']]);
      assert.equal((await metrics()).goalReached, before.goalReached + 2);
      // Cancelado por otra razón: no suma
      const other = await conv();
      await replied(other.id);
      await svc.cancelConversationFollowups(other.id, 'customer_message');
      const after = await metrics();
      assert.deepEqual([after.goalReached, after.skippedByAi], [before.goalReached + 2, 0]);
      const detail = async () => (await fx.call(owner.token, 'GET', `/conversations/${c.id}`)).json['conversation'] as Record<string, unknown>;
      assert.equal((await detail())['proactiveGoal'], 'appointment');
      await cancelAppointment(org, a.id);
      assert.equal((await detail())['proactiveGoal'], null);
    });

    await t.test('sin cita ni pedido, todo sigue igual: decide la IA y se envía', async () => {
      const c = await conv();
      await replied(c.id);
      aiCalls = 0;
      assert.equal(await run(c.id), 'sent');
      assert.equal(aiCalls, 1);
    });
  } finally {
    setProactiveGlobalForTests(null);
    setFollowupQueueForTests(null);
    if (org) await q('DELETE FROM dropi_orders WHERE organization_id = $1', [org]);
    await fx.cleanup();
  }
});
