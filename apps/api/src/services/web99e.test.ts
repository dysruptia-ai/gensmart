/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-99e: fechas en la decisión del seguimiento y "reason" en el idioma de la organización.
 * - Sin variables: formato de las fechas, tiempo desde el cliente, reglas y el caso de la llamada de hace 12 días.
 * - Con WEB99_DB_TEST=1: la consulta real del motor (fechas en la zona de la organización e idioma).
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDecisionPrompt,
  parseDecision,
  decisionLanguage,
  historyStamp,
  repeatsQuestion,
  repetitionReason,
  retryPromptAddition,
  timeSinceLabel,
  type DecisionInput,
  type RunDeps,
} from './proactive-followup.service';

const TZ = 'America/Bogota';
const NOW = new Date('2026-12-21T15:00:00Z'); // lun 21 dic, 10:00 a. m. en Bogotá
const DAYS_12 = new Date(NOW.getTime() - 12 * 86_400_000); // mié 9 dic

export const CALL_CASE: DecisionInput = {
  agentPrompt: 'Eres Andrés, asesor de Seguros Altamira. Agendas llamadas con un asesor.',
  objective: 'leads',
  attempt: 1,
  channel: 'whatsapp',
  windowOpen: true,
  localTime: 'Monday, Dec 21, 2026, 10:00 GMT-5',
  tz: TZ,
  language: 'es',
  now: NOW,
  lastCustomerAt: new Date(DAYS_12.getTime() - 60_000),
  history: [
    { role: 'user', content: 'Me interesa el seguro de vida, ¿me pueden llamar?', createdAt: new Date(DAYS_12.getTime() - 60_000) },
    { role: 'assistant', content: 'Claro. Te agendo una llamada hoy a las 5 p. m. con un asesor, ¿te parece?', createdAt: DAYS_12 },
  ],
};

test('fechas: "[jue 9 dic, 3:31 p. m.]" en la zona de la organización (es) y en inglés', () => {
  const at = new Date('2026-12-09T20:31:00Z'); // 3:31 p. m. en Bogotá
  assert.equal(historyStamp(at, TZ, 'es'), '[mié 9 dic, 3:31 p. m.]');
  assert.equal(historyStamp(at, TZ, 'en'), '[Wed Dec 9, 3:31 PM]');
  assert.equal(historyStamp('2026-12-09T04:00:00Z', TZ, 'es'), '[mar 8 dic, 11:00 p. m.]', 'la zona cambia el día');
  assert.equal(historyStamp('no-es-fecha', TZ, 'es'), '');
});

test('tiempo desde el último mensaje del cliente', () => {
  assert.equal(timeSinceLabel(new Date(NOW.getTime() - 45 * 60_000), NOW), '45 minutes');
  assert.equal(timeSinceLabel(new Date(NOW.getTime() - 60 * 60_000), NOW), '1 hour');
  assert.equal(timeSinceLabel(new Date(NOW.getTime() - 30 * 3_600_000), NOW), '30 hours');
  assert.equal(timeSinceLabel(DAYS_12, NOW), '12 days');
});

test('idioma de "reason": español si el agente o la organización lo usan', () => {
  assert.equal(decisionLanguage('es', 'en'), 'es');
  assert.equal(decisionLanguage(null, 'es'), 'es');
  assert.equal(decisionLanguage(undefined, 'en'), 'en');
  assert.equal(decisionLanguage(null, null), 'en');
  assert.match(buildDecisionPrompt(CALL_CASE).system, /"reason": max 140 characters, written in Spanish \(it is shown to the business\), no names/);
  assert.match(buildDecisionPrompt({ ...CALL_CASE, language: 'en' }).system, /written in English/);
});

test('llamada "hoy a las 5 pm" de hace 12 días: fechas en cada línea, tiempo transcurrido y reglas de fechas', () => {
  const p = buildDecisionPrompt(CALL_CASE);
  assert.match(p.user, /\[mié 9 dic, \d{1,2}:\d{2} [ap]\. m\.\] Customer: Me interesa el seguro de vida/);
  assert.match(p.user, /\[mié 9 dic, \d{1,2}:\d{2} [ap]\. m\.\] Assistant: Claro\. Te agendo una llamada hoy a las 5 p\. m\./);
  assert.match(p.user, /Current local date and time: Monday, Dec 21, 2026, 10:00 GMT-5\./);
  assert.match(p.user, /Time since the customer's last message: 12 days\./);
  assert.match(p.system, /Never say "today", "tomorrow", "this afternoon" \(or "hoy", "mañana", "esta tarde"\) about something said on another day: use the concrete date \(e\.g\. "el jueves 9"\) or rephrase/);
  assert.match(p.system, /If what was pending already passed \(an appointment, call or delivery with a date before now\), do not confirm it: offer to reschedule/);
  // sin fecha ni zona (datos viejos): como antes
  const plain = buildDecisionPrompt({ ...CALL_CASE, tz: undefined, lastCustomerAt: null });
  assert.match(plain.user, /\nCustomer: Me interesa/);
  assert.ok(!plain.user.includes('Time since'));
});

const dbEnabled = process.env['WEB99_DB_TEST'] === '1';

/** Un solo fixture para las pruebas con la base de este archivo (comparten el pool): se cierra una vez. */
type Fixture = Awaited<ReturnType<typeof import('./inbox-test-fixture').startInboxFixture>>;
let fixtureP: Promise<Fixture> | null = null;
const fixture = (): Promise<Fixture> => (fixtureP ??= import('./inbox-test-fixture').then((m) => m.startInboxFixture('iweb99e')));
after(async () => {
  if (!fixtureP) return;
  const fx = await fixtureP;
  await fx.cleanup();
  (await import('../config/redis')).redis.disconnect();
});

test('web-99e con la base: fechas en la zona de la organización e idioma de la organización', { skip: !dbEnabled }, async () => {
  const svc = await import('./proactive-followup.service');
  const fx = await fixture();
  const q = fx.query;
  svc.setProactiveGlobalForTests(true);
  const prompts: Array<{ system: string; user: string }> = [];
  const deps: RunDeps = {
    now: () => new Date(),
    decide: async (p) => {
      prompts.push(p);
      return {
        content: JSON.stringify({ should_send: true, stage: 'llamada', reason: 'La llamada ya pasó; propongo reagendar', message: '¿Reagendamos la llamada del miércoles 9?', customer_said_when: null, opted_out: false }),
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, costUsd: 0 },
        finishReason: 'stop',
      } as unknown as Awaited<ReturnType<RunDeps['decide']>>;
    },
    send: async () => null,
    knowledge: async () => [],
  };
  try {
    const org = await fx.makeOrg('pro');
    await q(`UPDATE organizations SET settings = COALESCE(settings, '{}'::jsonb) || '{"language":"es","timezone":"America/Bogota"}'::jsonb WHERE id = $1`, [org]);
    const agent = await fx.makeAgent(org, 'Andrés');
    await q(`UPDATE agents SET status = 'active', proactive_config = '{"enabled":true,"objective":"leads","preset":"leads","quiet_hours":{"start":"00:00","end":"00:00"}}'::jsonb WHERE id = $1`, [agent]);
    const conv = await fx.makeConversation(org, agent);
    await q(`UPDATE conversations SET channel = 'web' WHERE id = $1`, [conv]);
    await q(`DELETE FROM messages WHERE conversation_id = $1`, [conv]);
    await q(`INSERT INTO messages (conversation_id, role, content, created_at) VALUES ($1, 'user', 'Me interesa el seguro', NOW() - interval '12 days 1 minute'), ($1, 'assistant', 'Te llamo hoy a las 5 p. m.', NOW() - interval '12 days')`, [conv]);
    const sim = await svc.simulateFollowup(org, conv, deps);
    assert.equal(sim.decision?.reason, 'La llamada ya pasó; propongo reagendar');
    const p = prompts.at(-1)!;
    assert.match(p.user, /\[[a-zé]{3} \d{1,2} [a-z]{3}, \d{1,2}:\d{2} [ap]\. m\.\] Customer: Me interesa el seguro/);
    assert.match(p.user, /Time since the customer's last message: 12 days\./);
    assert.match(p.system, /written in Spanish/);
  } finally {
    svc.setProactiveGlobalForTests(null);
  }
});

test('el intento 2 no puede volver a ofrecer los mismos horarios aunque la pregunta sea otra (caso real del modelo)', () => {
  const lastAgent = 'Esta semana tengo libre el jueves a las 10:00 a. m. o el viernes a las 4:00 p. m. ¿Cuál te queda mejor?';
  const m1 = 'Laura, ¿te queda mejor en la mañana o en la tarde? Con eso te busco el horario que más te sirva esta semana.';
  const m2 = 'Laura, el blanqueamiento aclara entre 2 y 4 tonos. ¿Te cuadra el jueves a las 10:00 a. m. o el viernes a las 4:00 p. m.?';
  assert.equal(repeatsQuestion(m2, [m1, lastAgent]), true);
  assert.equal(repeatsQuestion('¿Te sirve el sábado a las 9 a. m. o el lunes a las 3 p. m.?', [m1, lastAgent]), false, 'otras opciones sí');
  assert.equal(repeatsQuestion('¿Te sirve el jueves o prefieres otro día?', [lastAgent]), false, 'una sola opción no basta');
});

// ── Segunda redacción cuando el control bloquea ──

const CLINIC_AGENT = 'Esta semana tengo libre el jueves a las 10:00 a. m. o el viernes a las 4:00 p. m. ¿Cuál te queda mejor?';
const CLINIC_F1 = 'Laura, ¿te queda mejor en la mañana o en la tarde? Con eso te busco el horario que más te sirva esta semana.';
const CLINIC_REPEAT = 'Laura, el blanqueamiento aclara de 2 a 4 tonos. ¿Te cuadra el jueves a las 10:00 a. m. o el viernes a las 4:00 p. m.?';
const CLINIC_NEW_ANGLE = 'Laura, el blanqueamiento aclara de 2 a 4 tonos en una sesión. ¿Hay algo que te haga dudar, el precio o el procedimiento?';

test('motivo concreto del bloqueo y lo que se agrega a la segunda redacción', () => {
  assert.equal(
    repetitionReason(CLINIC_REPEAT, 2, [CLINIC_F1], CLINIC_AGENT),
    'it repeats the same time slots already offered: jueves 10:00 a. m. / viernes 4:00 p. m.'
  );
  assert.equal(repetitionReason(CLINIC_F1, 2, [CLINIC_F1], CLINIC_AGENT), 'it is almost the same as an earlier follow-up');
  assert.equal(repetitionReason(CLINIC_NEW_ANGLE, 2, [CLINIC_F1], CLINIC_AGENT), null);
  assert.equal(repetitionReason(CLINIC_REPEAT, 1, [], CLINIC_AGENT), null, 'el intento 1 puede retomar los horarios');
  const add = retryPromptAddition(CLINIC_REPEAT, 'it repeats the same time slots already offered: jueves 10:00 a. m. / viernes 4:00 p. m.', 2);
  assert.ok(add.includes(`"${CLINIC_REPEAT}"`));
  assert.match(add, /Why: it repeats the same time slots already offered: jueves 10:00 a\. m\. \/ viernes 4:00 p\. m\.\./);
  assert.match(add, /change the angle: ask what is keeping them from deciding, add a fact from the business information, or offer another day or part of the day only if it appears/);
  assert.match(retryPromptAddition('x', 'y', 3), /brief, friendly close/);
});

test('web-99e con la base: segunda redacción (se envía) y doble bloqueo (skipped too_similar)', { skip: !dbEnabled }, async (t) => {
  const svc = await import('./proactive-followup.service');
  const fx = await fixture();
  const q = fx.query;
  svc.setProactiveGlobalForTests(true);
  svc.setFollowupQueueForTests({ add: async () => undefined, remove: async () => undefined });
  let answers: string[] = [];
  const calls: Array<{ system: string; user: string }> = [];
  const sent: string[] = [];
  const dec = (message: string, reason = 'pendiente') =>
    JSON.stringify({ should_send: true, stage: 'booking', reason, message, customer_said_when: null, opted_out: false });
  const deps: RunDeps = {
    now: () => new Date(),
    decide: async (p) => {
      calls.push(p);
      return { content: answers.shift() ?? '', usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, costUsd: 0.0003 }, finishReason: 'stop' } as unknown as Awaited<
        ReturnType<RunDeps['decide']>
      >;
    },
    send: async (_c, _i, _a, text) => {
      sent.push(text);
      return null;
    },
    knowledge: async () => [],
  };
  try {
    const org = await fx.makeOrg('pro');
    const agent = await fx.makeAgent(org, 'Sofía');
    await q(`UPDATE agents SET status = 'active', proactive_config = '{"enabled":true,"objective":"scheduling","preset":"scheduling","quiet_hours":{"start":"00:00","end":"00:00"}}'::jsonb WHERE id = $1`, [agent]);
    const makeConv = async () => {
      const conv = await fx.makeConversation(org, agent);
      await q(`UPDATE conversations SET channel = 'web' WHERE id = $1`, [conv]);
      await q(`DELETE FROM messages WHERE conversation_id = $1`, [conv]);
      await q(
        `INSERT INTO messages (conversation_id, role, content, metadata, created_at) VALUES
           ($1, 'user', '¿Cuánto vale el blanqueamiento?', NULL, NOW() - interval '5 hours'),
           ($1, 'assistant', $2, NULL, NOW() - interval '299 minutes'),
           ($1, 'assistant', $3, '{"proactive":{"attempt":1,"followupId":"x"}}'::jsonb, NOW() - interval '2 hours')`,
        [conv, CLINIC_AGENT, CLINIC_F1]
      );
      await q(
        `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, attempt, status, scheduled_for, decided_at, sent_at, channel)
         VALUES ($1, $2, $3, 1, 'sent', NOW() - interval '2 hours', NOW() - interval '2 hours', NOW() - interval '2 hours', 'web')`,
        [org, agent, conv]
      );
      const due = await q<{ id: string }>(
        `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, attempt, status, scheduled_for, channel)
         VALUES ($1, $2, $3, 2, 'scheduled', NOW() - interval '1 minute', 'web') RETURNING id`,
        [org, agent, conv]
      );
      return { conv, id: due.rows[0]!.id };
    };
    const row = async (id: string) =>
      (await q<{ status: string; reason: string; llm_cost_usd: string }>('SELECT status, reason, llm_cost_usd FROM agent_followups WHERE id = $1', [id])).rows[0]!;

    await t.test('clínica: el intento 2 repite horarios → segunda redacción con otro ángulo → se envía', async () => {
      const { id, conv } = await makeConv();
      answers = [dec(CLINIC_REPEAT), dec(CLINIC_NEW_ANGLE, 'otro ángulo')];
      calls.length = 0;
      assert.equal(await svc.runFollowup(id, deps), 'sent');
      assert.equal(calls.length, 2, 'dos llamadas');
      assert.ok(calls[1]!.user.includes(`"${CLINIC_REPEAT}"`));
      assert.match(calls[1]!.user, /Why: it repeats the same time slots already offered: jueves 10:00 a\. m\. \/ viernes 4:00 p\. m\./);
      assert.equal(calls[1]!.system, calls[0]!.system, 'la misma decisión');
      assert.deepEqual(sent.slice(-1), [CLINIC_NEW_ANGLE]);
      const r = await row(id);
      assert.equal(r.status, 'sent');
      assert.equal(r.reason, 'retry: otro ángulo');
      assert.equal(Number(r.llm_cost_usd), 0.0006, 'costo sumado');
      // el simulador muestra el primero bloqueado y el segundo
      await q(`UPDATE agent_followups SET status = 'cancelled' WHERE conversation_id = $1 AND attempt > 1`, [conv]);
      await q(`DELETE FROM messages WHERE conversation_id = $1 AND content = $2`, [conv, CLINIC_NEW_ANGLE]);
      await q(`UPDATE agent_followups SET status = 'cancelled' WHERE conversation_id = $1`, [conv]);
      await q(
        `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, attempt, status, scheduled_for, decided_at, sent_at, channel)
         VALUES ($1, $2, $3, 1, 'sent', NOW() - interval '2 hours', NOW() - interval '2 hours', NOW() - interval '2 hours', 'web')`,
        [org, agent, conv]
      );
      answers = [dec(CLINIC_REPEAT), dec(CLINIC_NEW_ANGLE, 'otro ángulo')];
      const sim = await svc.simulateFollowup(org, conv, deps);
      assert.equal(sim.attempt, 2);
      assert.equal(sim.retry?.blockedMessage, CLINIC_REPEAT);
      assert.match(sim.retry?.blockedReason ?? '', /jueves 10:00 a\. m\. \/ viernes 4:00 p\. m\./);
      assert.equal(sim.decision?.message, CLINIC_NEW_ANGLE);
    });

    await t.test('doble bloqueo → skipped too_similar, nunca más de 2 llamadas; las métricas cuentan los reintentos', async () => {
      const { id, conv } = await makeConv();
      answers = [dec(CLINIC_REPEAT), dec('Laura, ¿te sirve el jueves a las 10:00 a. m. o el viernes a las 4:00 p. m.?'), dec(CLINIC_NEW_ANGLE)];
      calls.length = 0;
      const before = sent.length;
      assert.equal(await svc.runFollowup(id, deps), 'skipped');
      assert.equal(calls.length, 2, 'la tercera respuesta nunca se pide');
      assert.equal(sent.length, before);
      const r = await row(id);
      assert.equal(r.reason, 'too_similar');
      assert.equal(Number(r.llm_cost_usd), 0.0006);
      // el simulador: los dos mensajes
      await q(`UPDATE agent_followups SET status = 'cancelled' WHERE conversation_id = $1 AND attempt > 1`, [conv]);
      answers = [dec(CLINIC_REPEAT), dec('Laura, ¿te sirve el jueves a las 10:00 a. m. o el viernes a las 4:00 p. m.?')];
      const sim = await svc.simulateFollowup(org, conv, deps);
      assert.equal(sim.rule, 'too_similar');
      assert.equal(sim.retry?.secondMessage, 'Laura, ¿te sirve el jueves a las 10:00 a. m. o el viernes a las 4:00 p. m.?');
      // segunda respuesta inválida → too_similar también
      const again = await makeConv();
      answers = [dec(CLINIC_REPEAT), 'no es json'];
      assert.equal(await svc.runFollowup(again.id, deps), 'skipped');
      assert.equal((await row(again.id)).reason, 'too_similar');
      const m = await svc.proactiveMetrics(org, agent);
      assert.equal(m.retried, 3, 'un envío tras reintentar y dos omitidos');
    });
  } finally {
    svc.setFollowupQueueForTests(null);
    svc.setProactiveGlobalForTests(null);
  }
});

test('un "reason" largo (caso real en español) se recorta a 140 en lugar de invalidar la decisión', () => {
  const reason = 'Paciente interesada en blanqueamiento sin responder a dos propuestas de horario; se aporta un dato útil sobre el resultado y las recomendaciones posteriores.';
  assert.ok(reason.length > 140);
  const d = parseDecision(JSON.stringify({ should_send: true, stage: 'x'.repeat(80), reason, message: 'Hola', customer_said_when: null, opted_out: false }));
  assert.ok(d, 'la decisión es válida');
  assert.equal(d!.reason.length, 140);
  assert.ok(d!.reason.endsWith('…'));
  assert.equal(d!.stage.length, 60);
});
