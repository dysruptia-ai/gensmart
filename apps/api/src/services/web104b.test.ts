/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-104b: el momento que pidió el cliente fuera de la ventana de 24 h, y la oferta de reagendar en horario silencioso.
 * - Sin variables: prompt, textos y lectura de la hora.
 * - WEB104B_DB_TEST=1: programar, avisar y cancelar con la base local (sin Meta ni IA).
 * - WEB104B_REAL_AI=1: el caso real (anonimizado) con Haiku 5.5.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChatResponse } from './llm.service';
import {
  REQUESTED_TIME_REASON,
  buildDecisionPrompt,
  defaultRunDeps,
  inQuietHours,
  parseDecision,
  parseSmartTime,
  requestedTimeText,
  setFollowupQueueForTests,
  setProactiveGlobalForTests,
  type DecisionInput,
  type RunDeps,
} from './proactive-followup.service';
import type { ReminderDeps } from './appointment-reminder.service';
import type { DeliverTemplateInput } from './whatsapp-templates.service';

const dbEnabled = process.env['WEB104B_DB_TEST'] === '1';
const realAi = process.env['WEB104B_REAL_AI'] === '1';
const TZ = 'America/Bogota';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// ── El caso real, anonimizado: acaba de agendar para el miércoles 23 a las 2:00 p. m. ──
const NOW = new Date('2026-12-22T15:27:00Z'); // martes 22, 10:27 a. m. en Bogotá
const line = (role: 'user' | 'assistant', content: string, minutesAgo: number) => ({ role, content, metadata: null, createdAt: new Date(NOW.getTime() - minutesAgo * 60_000).toISOString() });
const BOOKED = [
  line('user', 'Hola, quisiera una demo para ver cómo funciona', 40),
  line('assistant', '¡Hola! Claro que sí. ¿Prefieres mañana en la mañana o en la tarde?', 39),
  line('user', 'Mañana a las 2 de la tarde', 34),
  line('assistant', 'Listo, tu cita quedó agendada para el miércoles 23 de diciembre a las 2:00 p. m. ¿Hay algo que quieras que preparemos?', 33),
];
const ASKED = [
  line('user', 'Hola, ¿cuánto cuesta el plan para una clínica pequeña?', 40),
  line('assistant', 'Depende de cuántos mensajes manejes al mes. ¿Quieres que lo revisemos ahora?', 39),
  line('user', 'Ahora estoy ocupado, escríbeme el lunes en la mañana', 34),
  line('assistant', 'Claro, quedamos así. ¡Que tengas buen día!', 33),
];
const input = (history: DecisionInput['history']): DecisionInput => ({
  agentPrompt: 'Asistente de ventas de una empresa de software. Agenda demos.', objective: 'scheduling', attempt: 1, channel: 'whatsapp', windowOpen: true,
  localTime: 'Tuesday, December 22, 2026, 10:27 AM (America/Bogota, UTC-05:00)', history, tz: TZ, language: 'es', now: NOW, lastCustomerAt: new Date(NOW.getTime() - 34 * 60_000),
});

test('prompt: customer_said_when solo si pidió que lo contacten, nunca la hora de una cita', () => {
  const { system } = buildDecisionPrompt(input(BOOKED));
  assert.match(system, /customer_said_when: only if the customer explicitly asked to be contacted/);
  assert.match(system, /Never use the time of an appointment, a delivery, a payment or any other event/);
  assert.match(system, /never write before the moment they asked for/);
});

test('la hora pedida: hasta 14 días sin ventana, hasta un año con ventana', () => {
  const at = new Date(NOW.getTime() + 20 * DAY).toISOString();
  assert.equal(parseSmartTime(at, NOW), null);
  assert.equal(parseSmartTime(at, NOW, 365 * DAY)?.toISOString(), at);
});

test('texto del aviso en los dos idiomas', () => {
  const at = new Date('2026-12-28T15:00:00Z');
  assert.equal(
    requestedTimeText('Laura', at, TZ, 'no_template', 'es'),
    'Laura pidió que le escribieran el lunes 28 de diciembre a las 10:00 a. m. Queda fuera de la ventana de 24 h de Meta y no hay plantilla para el seguimiento: escríbele tú o configura una plantilla.'
  );
  assert.equal(
    requestedTimeText('Laura', at, TZ, 'exhausted', 'es'),
    'Laura pidió que le escribieran el lunes 28 de diciembre a las 10:00 a. m. El seguimiento ya no puede escribirle: escríbele tú.'
  );
  assert.match(requestedTimeText('Laura', at, TZ, 'exhausted', 'en'), /at 10:00 AM\. The follow-up can no longer message them: message them yourself\.$/);
  assert.match(requestedTimeText(null, at, TZ, 'channel', 'en'), /^A customer asked to be messaged on Monday, December 28 at 10:00 AM\. That is outside Meta's 24-hour window/);
});

test('modelo real: la cita no es "cuándo escribirle"; "escríbeme el lunes" sí', { skip: !realAi }, async () => {
  const ask = async (history: DecisionInput['history'], label: string) => {
    const r = await defaultRunDeps.decide(buildDecisionPrompt(input(history)));
    const d = parseDecision(r.content);
    console.log(`REAL ${label}: ${JSON.stringify(d)} costo ${r.usage.costUsd}`);
    assert.ok(d, r.content);
    return d;
  };
  const reps = [0, 1, 2];
  await Promise.all([
    ...reps.map(async () => assert.equal((await ask(BOOKED, 'cita')).customer_said_when, null)),
    ...reps.map(async () => {
      const d = await ask(ASKED, 'lunes');
      const at = parseSmartTime(d.customer_said_when, NOW);
      assert.ok(at, 'fecha válida');
      const local = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'long', day: 'numeric', hour: '2-digit', hourCycle: 'h23' }).formatToParts(at);
      const part = (t: string) => local.find((p) => p.type === t)?.value;
      assert.deepEqual([part('weekday'), part('day')], ['Monday', '28']);
      assert.ok(Number(part('hour')) >= 6 && Number(part('hour')) < 12, 'en la mañana');
      assert.equal(d.should_send, false, 'no se le escribe antes');
    }),
  ]);
});

test('web-104b con la base', { skip: !dbEnabled }, async (t) => {
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const { createAppointment, updateAppointment } = await import('./appointment.service');
  const svc = await import('./proactive-followup.service');
  const reminders = await import('./appointment-reminder.service');
  const replies = await import('./appointment-replies.service');
  const { getAdminProactive } = await import('./admin-proactive.service');
  const { buildCreatePayload } = await import('./whatsapp-templates.service');
  const { isWhatsAppFakeSend } = await import('./whatsapp.service');
  assert.ok(isWhatsAppFakeSend(), 'WHATSAPP_FAKE_SEND: nunca se llama a Meta en esta prueba');
  const fx = await startInboxFixture('iweb104b');
  const q = fx.query;
  const jobs = new Map<string, number>();
  const apptJobs = new Map<string, { delay: number; kind?: string }>();
  setProactiveGlobalForTests(true);
  setFollowupQueueForTests({ add: async (id, _f, delay) => void jobs.set(id, delay), remove: async (id) => void jobs.delete(id) });
  reminders.setReminderQueueForTests({ add: async (id, _r, delay, kind) => void apptJobs.set(id, { delay, kind }), remove: async (id) => void apptJobs.delete(id) });
  const sent: Array<{ conv: string; text: string }> = [];
  const templates: DeliverTemplateInput[] = [];
  let decision: Record<string, unknown> = {};
  let paymentMissing = false;
  const deps: RunDeps = {
    now: () => new Date(),
    decide: async () =>
      ({
        content: JSON.stringify({ should_send: false, stage: 'x', reason: 'pidió otro momento', message: '', customer_said_when: null, opted_out: false, ...decision }),
        usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2, costUsd: 0.001 },
      }) as unknown as ChatResponse,
    send: async (_c, id, _a, text) => {
      sent.push({ conv: id, text });
      return null;
    },
    sendTemplate: async (i) => {
      templates.push(i);
      const { deliverTemplate } = await import('./whatsapp-templates.service');
      return deliverTemplate(i);
    },
    paymentMissing: async () => paymentMissing,
    knowledge: async () => [],
    toolset: async () => null,
  };
  const NO_QUIET = { start: '00:00', end: '00:00' };
  /** Un horario silencioso que cubre "ahora" y termina dentro de `h` horas (en la zona dada). */
  const quietAround = (h: number, at = Date.now(), tz = TZ) => {
    const hhmm = (ms: number) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
    return { start: hhmm(at - HOUR), end: hhmm(at + h * HOUR) };
  };

  try {
    const org = await fx.makeOrg('pro');
    await q('UPDATE organizations SET settings = COALESCE(settings, \'{}\'::jsonb) || $2::jsonb WHERE id = $1', [org, JSON.stringify({ timezone: TZ })]);
    const owner = await fx.makeUser(org, 'Duena', 'owner');
    const WABA = `waba-104b-${process.pid}`;
    const body = 'Hola {{nombre}}, soy {{agente}} de {{empresa}}. ¿Seguimos con lo que hablamos?';
    const examples = { nombre: 'Laura', agente: 'Sofía', empresa: 'Acme' };
    const tpl = (
      await q<{ id: string }>(
        `INSERT INTO whatsapp_templates (organization_id, waba_id, meta_template_id, name, language, category, status, parameter_format, components, body_text, params, source)
         VALUES ($1, $2, $3, 'seguimiento', 'es', 'MARKETING', 'APPROVED', 'NAMED', $4::jsonb, $5, $6::jsonb, 'gensmart') RETURNING id`,
        [org, WABA, `m-${WABA}`, JSON.stringify(buildCreatePayload({ name: 'seguimiento', language: 'es', category: 'MARKETING', body, examples })['components']), body, JSON.stringify(Object.entries(examples).map(([name, example]) => ({ name, example })))]
      )
    ).rows[0]!.id;
    const calendar = (
      await q<{ id: string }>(
        `INSERT INTO calendars (organization_id, name, timezone, available_days, available_hours, slot_duration, buffer_minutes, max_advance_days)
         VALUES ($1, 'Consultorio', $2, '{1,2,3,4,5,6,7}', '{"start":"00:00","end":"23:30"}', 30, 0, 60) RETURNING id`,
        [org, TZ]
      )
    ).rows[0]!.id;
    const makeAgent = async (name: string, over: Record<string, unknown> = {}): Promise<string> => {
      const id = await fx.makeAgent(org, name);
      await q(
        `UPDATE agents SET status = 'active', web_config = '{"language":"es"}'::jsonb,
           whatsapp_config = jsonb_build_object('connected', true, 'phone_number_id', $3::text, 'waba_id', $2::text) WHERE id = $1`,
        [id, WABA, `pn-${id}`]
      );
      await setConfig(id, over);
      await q(`INSERT INTO agent_tools (agent_id, type, name, config, is_enabled) VALUES ($1, 'scheduling', 'Agenda', $2::jsonb, true)`, [id, JSON.stringify({ calendar_ids: [calendar] })]);
      return id;
    };
    // El intento 3 apagado, como en el caso real
    const cadence = { attempt1: { afterAgentReplyMin: 60 }, attempt2: { afterCustomerMin: 1200 }, attempt3: null };
    const setConfig = (id: string, over: Record<string, unknown> = {}) =>
      q('UPDATE agents SET proactive_config = $2::jsonb WHERE id = $1', [
        id,
        JSON.stringify({ enabled: true, objective: 'scheduling', preset: 'scheduling', quiet_hours: NO_QUIET, template_id: tpl, cadence_mode: 'custom', custom_cadence: cadence, use_tools: false, ...over }),
      ]);
    const agent = await makeAgent('Mariana');
    const bare = await makeAgent('Sin plantilla', { template_id: null });
    let phones = 0;
    const newContact = async (a: string) =>
      (await q<{ id: string }>('INSERT INTO contacts (organization_id, agent_id, name, phone) VALUES ($1, $2, $3, $4) RETURNING id', [org, a, 'Laura Gómez', `57301${process.pid}${++phones}`])).rows[0]!.id;
    const conv = async (channel = 'whatsapp', a = agent): Promise<{ id: string; contact: string; agent: string }> => {
      const contact = await newContact(a);
      const id = await fx.makeConversation(org, a, { contactId: contact });
      await q('UPDATE conversations SET channel = $2 WHERE id = $1', [id, channel]);
      await q(`UPDATE messages SET created_at = NOW() - interval '2 hours' WHERE conversation_id = $1`, [id]);
      await q(`INSERT INTO messages (conversation_id, role, content, created_at) VALUES ($1, 'user', 'Escríbeme luego', NOW() - interval '70 minutes'), ($1, 'assistant', 'Claro', NOW() - interval '69 minutes')`, [id]);
      return { id, contact, agent: a };
    };
    type Row = { id: string; attempt: number; cycle: number; status: string; reason: string | null; kind: string; scheduled_for: string; requested_for: string | null };
    const rows = async (c: string) => (await q<Row>('SELECT * FROM agent_followups WHERE conversation_id = $1 ORDER BY cycle, attempt, created_at', [c])).rows;
    const states = async (c: string) => (await rows(c)).filter((r) => r.status !== 'cancelled').map((r) => `${r.attempt}:${r.status}${r.reason ? `:${r.reason}` : ''}`);
    const due = async (c: string) => {
      const row = (await rows(c)).find((r) => r.status === 'scheduled')!;
      await q(`UPDATE agent_followups SET scheduled_for = NOW() - interval '1 minute', requested_for = CASE WHEN requested_for IS NOT NULL THEN NOW() - interval '1 minute' END WHERE id = $1`, [row.id]);
      return svc.runFollowup(row.id, deps);
    };
    /** El agente respondió, vence el intento 1 y la IA dice cuándo pidió que le escriban. */
    const ask = async (c: { id: string; agent: string }, channel: string, when: Date | null, over: Record<string, unknown> = {}) => {
      await svc.onAgentReplied({ conversationId: c.id, agentId: c.agent, organizationId: org, channel, plan: 'pro', partnerDemoOf: null });
      decision = { customer_said_when: when?.toISOString() ?? null, ...over };
      const r = await due(c.id);
      decision = {};
      return r;
    };
    const notices = async (c: string) =>
      (await q<{ message: string; data: Record<string, unknown> }>(`SELECT message, data FROM notifications WHERE user_id = $1 AND data->>'conversationId' = $2`, [owner.id, c])).rows;
    const detail = async (c: string) => (await fx.call(owner.token, 'GET', `/conversations/${c}`)).json['conversation'] as Record<string, unknown>;
    const inDays = (d: number) => new Date(Math.floor((Date.now() + d * DAY) / 60_000) * 60_000);

    await t.test('WhatsApp con plantilla: sale por plantilla a esa hora, aunque el intento 3 esté apagado', async () => {
      const c = await conv();
      const at = inDays(3);
      assert.equal(await ask(c, 'whatsapp', at), 'skipped');
      const all = await rows(c.id);
      assert.deepEqual(await states(c.id), ['1:skipped:ai: pidió otro momento', '2:skipped:window_closed', '3:scheduled']);
      const third = all.find((r) => r.attempt === 3)!;
      assert.deepEqual([new Date(third.scheduled_for).getTime(), third.kind], [at.getTime(), 'template']);
      assert.ok(Math.abs(jobs.get(svc.followupJobId(c.id, 3, 1))! - (at.getTime() - Date.now())) < 5000);
      assert.equal((await notices(c.id)).length, 0);
      // Guardar los tiempos del agente no lo mueve ni lo cancela
      await svc.rescheduleFollowups([agent]);
      const kept = (await rows(c.id)).find((r) => r.attempt === 3)!;
      assert.deepEqual([kept.status, new Date(kept.scheduled_for).getTime()], ['scheduled', at.getTime()]);
      // Llega la hora: se envía la plantilla
      await q(`UPDATE messages SET created_at = created_at - interval '3 days' WHERE conversation_id = $1`, [c.id]);
      decision = { should_send: true };
      assert.equal(await due(c.id), 'sent');
      decision = {};
      assert.equal(templates.length, 1);
      assert.equal((await detail(c.id))['proactiveRequestedAt'], null);
    });

    await t.test('en horario silencioso, al terminar; la respuesta del cliente lo cancela', async () => {
      const at = inDays(2);
      const quiet = quietAround(3, at.getTime());
      const a = await makeAgent('Con horario', { quiet_hours: quiet });
      const c = await conv('whatsapp', a);
      await q(`UPDATE agents SET proactive_config = jsonb_set(proactive_config, '{quiet_hours}', $2::jsonb) WHERE id = $1`, [a, JSON.stringify(NO_QUIET)]);
      await svc.onAgentReplied({ conversationId: c.id, agentId: a, organizationId: org, channel: 'whatsapp', plan: 'pro', partnerDemoOf: null });
      await setConfig(a, { quiet_hours: quiet });
      decision = { customer_said_when: at.toISOString() };
      await due(c.id);
      decision = {};
      const third = (await rows(c.id)).find((r) => r.attempt === 3)!;
      const when = new Date(third.scheduled_for);
      assert.ok(when > at && !inQuietHours(when, TZ, quiet));
      assert.ok(Math.abs(when.getTime() - at.getTime() - 3 * HOUR) <= 60_000);
      await svc.cancelConversationFollowups(c.id, 'customer_message');
      assert.equal((await rows(c.id)).find((r) => r.attempt === 3)!.status, 'cancelled');
    });

    await t.test('sin plantilla: queda omitido, un solo aviso y la marca en la Bandeja', async () => {
      const c = await conv('whatsapp', bare);
      const at = inDays(3);
      await ask(c, 'whatsapp', at);
      assert.deepEqual(await states(c.id), ['1:skipped:ai: pidió otro momento', `2:skipped:${REQUESTED_TIME_REASON}`]);
      const n = await notices(c.id);
      assert.equal(n.length, 1);
      assert.match(n[0]!.message, /^Laura Gómez pidió que le escribieran el .+ a las .+ Queda fuera de la ventana de 24 h de Meta y no hay plantilla/);
      assert.equal((await detail(c.id))['proactiveRequestedAt'], at.toISOString());
      // Otro turno del agente en el mismo ciclo: ni otro aviso ni un mensaje antes de lo que pidió
      await svc.onAgentReplied({ conversationId: c.id, agentId: bare, organizationId: org, channel: 'whatsapp', plan: 'pro', partnerDemoOf: null });
      assert.equal((await rows(c.id)).filter((r) => r.status === 'scheduled').length, 0);
      assert.equal((await notices(c.id)).length, 1);
      // Una persona le escribe: la marca se quita
      await q(`INSERT INTO messages (conversation_id, role, content) VALUES ($1, 'human', 'Hola Laura')`, [c.id]);
      assert.equal((await detail(c.id))['proactiveRequestedAt'], null);
    });

    await t.test('Instagram y Messenger, y más de 7 días en WhatsApp: aviso', async () => {
      for (const [channel, at, cause] of [['instagram', inDays(3), 'channel'], ['facebook', inDays(3), 'channel'], ['whatsapp', inDays(8), 'too_far'], ['whatsapp', inDays(30), 'too_far']] as const) {
        const c = await conv(channel);
        await ask(c, channel, at);
        assert.ok((await states(c.id)).includes(`2:skipped:${REQUESTED_TIME_REASON}`), channel);
        const n = await notices(c.id);
        assert.deepEqual([n.length, n[0]!.data['cause']], [1, cause]);
      }
    });

    await t.test('dentro de la ventana, o en Telegram, se respeta la hora', async () => {
      const near = new Date(Date.now() + 5 * HOUR);
      const c = await conv();
      await ask(c, 'whatsapp', near);
      const row = (await rows(c.id)).find((r) => r.status === 'scheduled')!;
      assert.deepEqual([row.attempt, row.kind, new Date(row.scheduled_for).getTime()], [2, 'text', near.getTime()]);
      const tg = await conv('telegram');
      const at = inDays(5);
      await ask(tg, 'telegram', at);
      const far = (await rows(tg.id)).find((r) => r.status === 'scheduled')!;
      assert.deepEqual([far.attempt, far.kind, new Date(far.scheduled_for).getTime()], [2, 'text', at.getTime()]);
      assert.equal((await notices(tg.id)).length, 0);
    });

    let slot = 0;
    const base = Math.ceil(Date.now() / (HOUR / 2)) * (HOUR / 2);
    const book = (c: { id: string; contact: string; agent: string }, inHours = 72) => {
      const start = base + inHours * HOUR + slot++ * (HOUR / 2);
      return createAppointment(org, {
        calendarId: calendar, contactId: c.contact, conversationId: c.id, agentId: c.agent, title: 'Appointment — Laura', service: 'demo',
        startTime: new Date(start).toISOString(), endTime: new Date(start + HOUR / 2).toISOString(),
      });
    };

    await t.test('con una cita vigente no se programa nada; la hora de una cita no cuenta como pedida', async () => {
      const c = await conv();
      await book(c);
      await svc.onAgentReplied({ conversationId: c.id, agentId: agent, organizationId: org, channel: 'whatsapp', plan: 'pro', partnerDemoOf: null });
      assert.deepEqual(await rows(c.id), []);
      // Cita creada entre la programación y el envío
      const d = await conv();
      await svc.onAgentReplied({ conversationId: d.id, agentId: agent, organizationId: org, channel: 'whatsapp', plan: 'pro', partnerDemoOf: null });
      const row = (await rows(d.id))[0]!;
      await q(`INSERT INTO appointments (organization_id, calendar_id, contact_id, conversation_id, agent_id, title, start_time, end_time, status) VALUES ($1, $2, $3, $4, $5, 'x', NOW() + interval '40 days', NOW() + interval '40 days 30 minutes', 'scheduled')`, [org, calendar, d.contact, d.id, agent]);
      await q(`UPDATE agent_followups SET scheduled_for = NOW() - interval '1 minute' WHERE id = $1`, [row.id]);
      assert.equal(await svc.runFollowup(row.id, deps), 'skipped');
      assert.deepEqual(await states(d.id), ['1:skipped:goal_reached']);
      // La IA devuelve la hora de una cita (cancelada: ya no detiene el seguimiento): se ignora
      const e = await conv('whatsapp', bare);
      const a = await book(e);
      await updateAppointment(org, a.id, { status: 'cancelled' });
      await ask(e, 'whatsapp', new Date(a.start_time));
      assert.equal((await notices(e.id)).length, 0);
      assert.ok((await rows(e.id)).every((r) => r.reason !== REQUESTED_TIME_REASON && !r.requested_for));
    });

    await t.test('si a esa hora la plantilla no se puede enviar, se avisa para que alguien le escriba', async () => {
      const c = await conv();
      await ask(c, 'whatsapp', inDays(3));
      await q(`UPDATE messages SET created_at = created_at - interval '3 days' WHERE conversation_id = $1`, [c.id]);
      paymentMissing = true;
      assert.equal(await due(c.id), 'skipped');
      paymentMissing = false;
      const n = await notices(c.id);
      assert.deepEqual([n.length, n[0]!.data['cause']], [1, 'template_failed']);
      assert.ok((await detail(c.id))['proactiveRequestedAt']);
    });

    /** Un intento ya vencido, con lo que se haya enviado antes. */
    const attemptDue = async (c: { id: string; agent: string }, attempt: number, channel: string) =>
      (await q<{ id: string }>(
        `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, attempt, cycle, status, scheduled_for, channel, kind)
         VALUES ($1, $2, $3, $4, 1, 'scheduled', NOW() - interval '1 minute', $5, 'text') RETURNING id`,
        [org, c.agent, c.id, attempt, channel]
      )).rows[0]!.id;
    const exhausted = async (c: string, at: Date) => {
      const n = await notices(c);
      assert.deepEqual([n.length, n[0]?.data['cause']], [1, 'exhausted']);
      assert.match(n[0]!.message, /^Laura Gómez pidió que le escribieran el .+ a las .+ El seguimiento ya no puede escribirle: escríbele tú\.$/);
      assert.equal((await detail(c))['proactiveRequestedAt'], at.toISOString());
      assert.equal((await rows(c)).filter((r) => r.status === 'scheduled').length, 0);
    };

    await t.test('lo pide en el intento 3 (omitido, enviado, plantilla o envío fallido): un aviso y la marca', async () => {
      const at = inDays(2);
      const c = await conv();
      const id = await attemptDue(c, 3, 'whatsapp');
      decision = { customer_said_when: at.toISOString() };
      const both = await Promise.all([svc.runFollowup(id, deps), svc.runFollowup(id, deps)]);
      assert.deepEqual(both.sort(), ['not_found', 'skipped']);
      await exhausted(c.id, at);
      await svc.onAgentReplied({ conversationId: c.id, agentId: agent, organizationId: org, channel: 'whatsapp', plan: 'pro', partnerDemoOf: null });
      await exhausted(c.id, at);
      // El cliente vuelve a escribir: la marca se quita
      await q(`INSERT INTO messages (conversation_id, role, content, created_at) VALUES ($1, 'user', 'Hola', NOW() + interval '1 second')`, [c.id]);
      assert.equal((await detail(c.id))['proactiveRequestedAt'], null);

      decision = { should_send: true, message: 'Te escribo ese día con la propuesta.', customer_said_when: at.toISOString() };
      const tg = await conv('telegram');
      assert.equal(await svc.runFollowup(await attemptDue(tg, 3, 'telegram'), deps), 'sent');
      await exhausted(tg.id, at);
      const bad = await conv('telegram');
      const failing: RunDeps = { ...deps, send: async () => ({ ok: false, error: { code: 1, title: null, details: null, kind: 'temporary' } }) };
      assert.equal(await svc.runFollowup(await attemptDue(bad, 3, 'telegram'), failing), 'failed');
      await exhausted(bad.id, at);
      const cold = await conv();
      await q(`UPDATE messages SET created_at = created_at - interval '3 days' WHERE conversation_id = $1`, [cold.id]);
      assert.equal(await svc.runFollowup(await attemptDue(cold, 3, 'whatsapp'), deps), 'sent');
      await exhausted(cold.id, at);
      decision = {};
    });

    await t.test('tope de 6 en 30 días, o los intentos que quedan apagados: aviso; sin hora pedida, nada', async () => {
      const at = inDays(2);
      const old = (c: { id: string; agent: string }) =>
        q(
          `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, attempt, cycle, status, scheduled_for, decided_at, sent_at, created_at, channel, kind)
           SELECT $1, $2, $3, 1, 100 + g, 'sent', d, d, d, d, 'telegram', 'text' FROM (SELECT g, NOW() - make_interval(days => 20 - g) AS d FROM generate_series(1, 5) g) x`,
          [org, c.agent, c.id]
        );
      const attemptIn = async (c: { id: string; agent: string }, attempt: number) => {
        const id = await attemptDue(c, attempt, 'telegram');
        await q('UPDATE agent_followups SET cycle = 200 WHERE id = $1', [id]);
        return id;
      };
      const c = await conv('telegram');
      await old(c);
      decision = { should_send: true, message: 'Te escribo ese día con la propuesta.', customer_said_when: at.toISOString() };
      assert.equal(await svc.runFollowup(await attemptIn(c, 1), deps), 'sent'); // el sexto
      await exhausted(c.id, at);
      // Telegram, intento 2 con el 3 apagado
      const off = await conv('telegram');
      assert.equal(await svc.runFollowup(await attemptDue(off, 2, 'telegram'), deps), 'sent');
      await exhausted(off.id, at);
      // Mismo tope sin hora pedida
      const plain = await conv('telegram');
      await old(plain);
      decision = { should_send: true, message: 'Te escribo ese día con la propuesta.' };
      assert.equal(await svc.runFollowup(await attemptIn(plain, 1), deps), 'sent');
      assert.equal(await svc.runFollowup(await attemptDue(await conv('telegram'), 3, 'telegram'), deps), 'sent');
      decision = {};
      assert.equal((await notices(plain.id)).length, 0);
      assert.equal((await detail(plain.id))['proactiveRequestedAt'], null);
    });

    await t.test('métricas del agente y de Admin', async () => {
      assert.equal((await svc.proactiveMetrics(org, bare)).requestedOutside, 1);
      assert.equal((await svc.proactiveMetrics(org, agent)).requestedOutside, 4);
      assert.ok((await getAdminProactive()).skipped.byReason.requested >= 5);
    });

    // ── La oferta de reagendar en horario silencioso ──
    const offers: string[] = [];
    let clock: () => Date = () => new Date();
    const apptDeps: ReminderDeps = {
      now: () => clock(),
      send: async (_c, _id, _a, text) => {
        offers.push(text);
        return null;
      },
      sendTemplate: async () => {
        throw new Error('sin plantilla');
      },
      paymentMissing: async () => false,
    };
    const appointments = { remind: true, remind_offsets_h: [24], template_id: null, offer_reschedule: true };
    const quietAgent = await makeAgent('Nocturna', { appointments, quiet_hours: quietAround(3) });
    const cancelled = async (channel = 'telegram', inHours = 72) => {
      const c = await conv(channel, quietAgent);
      const a = await book(c, inHours);
      await updateAppointment(org, a.id, { status: 'cancelled' });
      return { c, a, offer: await replies.offerReschedule(org, a.id, apptDeps) };
    };
    const dueAt = async (id: string) => (await q<{ at: string | null }>('SELECT reschedule_offer_due_at AS at FROM appointments WHERE id = $1', [id])).rows[0]!.at;
    const later = () => {
      clock = () => new Date(Date.now() + 3 * HOUR + 60_000);
    };
    const reset = () => {
      clock = () => new Date();
      offers.length = 0;
    };

    await t.test('cancelar en horario silencioso: sale al terminar, una sola vez', async () => {
      reset();
      const { a, offer } = await cancelled();
      assert.equal(offer.status, 'scheduled');
      assert.equal(offers.length, 0);
      const at = new Date((await dueAt(a.id))!);
      assert.ok(Math.abs(at.getTime() - Date.now() - 3 * HOUR) <= 90_000);
      assert.equal(apptJobs.get(reminders.offerJobId(a.id))?.kind, 'offer');
      assert.deepEqual(await replies.offerReschedule(org, a.id, apptDeps), { status: 'off' }, 'repetir la petición no la duplica');
      assert.deepEqual(await replies.runPendingOffer(a.id, apptDeps), { status: 'off' }, 'antes de tiempo no sale');
      later();
      const both = await Promise.all([replies.runPendingOffer(a.id, apptDeps), replies.runPendingOffer(a.id, apptDeps)]);
      assert.deepEqual(both.map((r) => r.status).sort(), ['off', 'sent']);
      assert.equal(offers.length, 1);
      assert.match(offers[0]!, /^Hola Laura, lo sentimos: tuvimos que cancelar tu cita/);
    });

    await t.test('desde el panel, y el barrido recoge la que perdió su job', async () => {
      reset();
      const c = await conv('telegram', quietAgent);
      const a = await book(c);
      const res = await fx.call(owner.token, 'DELETE', `/appointments/${a.id}`);
      assert.equal((res.json['rescheduleOffer'] as { status: string }).status, 'scheduled');
      await q(`UPDATE appointments SET reschedule_offer_due_at = NOW() - interval '5 minutes' WHERE id = $1`, [a.id]);
      later();
      await replies.sweepDueOffers(async (id) => id !== reminders.offerJobId(a.id), apptDeps);
      assert.equal(await dueAt(a.id), null);
      assert.equal(offers.length, 1);
    });

    const apptNotice = async (id: string) => (await q<{ data: Record<string, unknown> }>(`SELECT data FROM notifications WHERE user_id = $1 AND data->>'appointmentId' = $2`, [owner.id, id])).rows;

    await t.test('si al terminar ya no hay ventana, o la cita es antes, se avisa al dueño', async () => {
      reset();
      const { c, a, offer } = await cancelled('whatsapp');
      assert.equal(offer.status, 'scheduled');
      await q(`UPDATE messages SET created_at = created_at - interval '21 hours' WHERE conversation_id = $1`, [c.id]);
      later();
      assert.deepEqual(await replies.runPendingOffer(a.id, apptDeps), { status: 'not_sent', reason: 'window_closed' });
      assert.equal((await apptNotice(a.id)).length, 1);
      reset();
      const soon = await cancelled('telegram', 1 - slot / 2);
      assert.deepEqual(soon.offer, { status: 'not_sent', reason: 'quiet_hours' });
      assert.equal((await apptNotice(soon.a.id)).length, 1);
      assert.equal(offers.length, 0);
    });

    await t.test('el cliente escribe antes: el agente le cuenta y la oferta se cancela', async () => {
      reset();
      const { c, a } = await cancelled();
      await q(`INSERT INTO messages (conversation_id, role, content) VALUES ($1, 'user', 'Hola, ¿sigue en pie mi cita?')`, [c.id]);
      const turn = await replies.appointmentTurn({ organizationId: org, agentId: quietAgent, conversationId: c.id, calendarIds: [calendar], planAllows: true, reply: null });
      assert.match(turn!.note, /just cancelled this customer's appointment/);
      await q(`INSERT INTO messages (conversation_id, role, content, created_at) VALUES ($1, 'assistant', 'Tuvimos que cancelarla', NOW() + interval '1 second')`, [c.id]);
      later();
      assert.deepEqual(await replies.runPendingOffer(a.id, apptDeps), { status: 'cancelled' });
      assert.equal((await apptNotice(a.id)).length, 0);
      // Escribió y nadie le respondió: no se le ofrece, pero el dueño se entera
      reset();
      const alone = await cancelled();
      await q(`INSERT INTO messages (conversation_id, role, content) VALUES ($1, 'user', 'Hola')`, [alone.c.id]);
      later();
      assert.deepEqual(await replies.runPendingOffer(alone.a.id, apptDeps), { status: 'cancelled' });
      assert.equal((await apptNotice(alone.a.id)).length, 1);
      assert.equal(offers.length, 0);
    });

    await t.test('otra cita creada, o la misma reactivada: no se ofrece', async () => {
      reset();
      const one = await cancelled();
      await book(one.c);
      const two = await cancelled();
      await updateAppointment(org, two.a.id, { status: 'scheduled' });
      assert.equal(await dueAt(two.a.id), null);
      later();
      assert.deepEqual(await replies.runPendingOffer(one.a.id, apptDeps), { status: 'cancelled' });
      assert.deepEqual(await replies.runPendingOffer(two.a.id, apptDeps), { status: 'off' });
      assert.equal(offers.length, 0);
    });
  } finally {
    setProactiveGlobalForTests(null);
    setFollowupQueueForTests(null);
    reminders.setReminderQueueForTests(null);
    await fx.cleanup();
  }
});
