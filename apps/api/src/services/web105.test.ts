/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-105: citas con el servicio y en el idioma del negocio.
 * - Sin variables: título, servicio, textos, plantilla, correos y que la reserva viva en un solo lugar.
 * - WEB105_DB_TEST=1: worker y vista previa reales con el modelo simulado, oferta y migración 120 (base local, sin correos).
 * - WEB105_REAL_AI=1 (además): una conversación de clínica con Haiku 5.5.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Job } from 'bullmq';
import { appointmentConfirmedEmail, appointmentNewEmail } from '../emails';
import { appointmentPlace } from '../utils/appointment-place';
import { fillReminderTemplate } from './appointment-reminder.service';
import { appointmentServiceLabel, appointmentTitle, cleanAppointmentService, relativeDayLabel, reminderText, rescheduleOfferText } from './appointment-reminder-text';

const dbEnabled = process.env['WEB105_DB_TEST'] === '1';
const realAi = dbEnabled && process.env['WEB105_REAL_AI'] === '1';
const TZ = 'America/Bogota';
const src = (file: string): string => readFileSync(join(__dirname, '..', file), 'utf8');

test('appointmentTitle: servicio, service_label, ninguno, sin nombre, mayúscula y recorte', () => {
  const es = { language: 'es' as const, personName: 'Laura' };
  assert.equal(appointmentTitle({ ...es, service: 'valoración' }), 'Valoración — Laura');
  assert.equal(appointmentTitle({ ...es, service: 'asesoría de marketing', serviceLabel: 'otra', personName: 'Genner' }), 'Asesoría de marketing — Genner');
  assert.equal(appointmentTitle({ ...es, serviceLabel: 'ácido hialurónico' }), 'Ácido hialurónico — Laura');
  assert.equal(appointmentTitle({ ...es, service: '  ', serviceLabel: 'limpieza dental' }), 'Limpieza dental — Laura');
  assert.equal(appointmentTitle(es), 'Cita — Laura');
  assert.equal(appointmentTitle({ language: 'en', personName: 'Laura' }), 'Appointment — Laura');
  assert.equal(appointmentTitle({ language: 'es', service: 'valoración', personName: ' ' }), 'Valoración');
  assert.equal(appointmentTitle({ language: 'es' }), 'Cita');
  assert.equal(appointmentTitle({ language: 'en', personName: null }), 'Appointment');
  const long = appointmentTitle({ language: 'es', service: 'x'.repeat(400), personName: 'y'.repeat(400) });
  assert.ok(long.length <= 255 && /^Xx+… — y+…$/.test(long), 'cabe en la columna y conserva las dos partes');
});

test('cleanAppointmentService: limpio, recortado y sin "cita de"', () => {
  const cases: Array<[unknown, string | null]> = [
    [' valoración\n facial. ', 'valoración facial'],
    ['Cita de valoración', 'valoración'],
    ['una cita para una valoración', 'valoración'],
    ['an appointment for dental cleaning', 'dental cleaning'],
    ['consultation appointment', 'consultation'],
    ['cita', null],
    ['Appointment', null],
    ['null', null],
    ['', null],
    [undefined, null],
    [42, null],
  ];
  for (const [input, want] of cases) assert.equal(cleanAppointmentService(input), want, String(input));
  assert.equal(cleanAppointmentService('x'.repeat(500))!.length, 200);
});

test('de qué es la cita: servicio del agente → título no genérico → calendario → null', () => {
  const all = { service: 'ortodoncia', service_label: 'valoración', title: 'Control anual' };
  assert.equal(appointmentServiceLabel(all), 'ortodoncia');
  assert.equal(appointmentServiceLabel({ ...all, service: null }), 'control anual');
  assert.equal(appointmentServiceLabel({ title: 'PRP facial' }), 'PRP facial');
  for (const title of ['Cita — Laura', 'Appointment — Laura', 'Valoración — Lau', null]) {
    assert.equal(appointmentServiceLabel({ title, service_label: 'valoración', contact_name: 'Pedro' }), 'valoración', String(title));
  }
  for (const title of ['Cita — Laura', 'Appointment — Laura', 'Cita', 'Appointment', '', null]) assert.equal(appointmentServiceLabel({ title }), null, String(title));
  assert.equal(appointmentServiceLabel({ title: 'Valoración — Laura', contact_name: 'Laura Gómez' }), 'valoración');
  assert.equal(appointmentServiceLabel({ title: 'Ortodoncia — control', contact_name: 'Laura Gómez' }), 'ortodoncia — control');
});

const start = new Date('2026-12-28T15:00:00Z');
test('recordatorio y oferta: con y sin servicio, ES y EN', () => {
  const es = { firstName: 'Laura', service: 'valoración', start, tz: TZ, language: 'es' as const, now: new Date('2026-12-20T15:00:00Z') };
  const o = { confirmed: false, buttons: true };
  assert.match(reminderText(es, o), /^Hola Laura, te recordamos tu cita de valoración el lunes 28/);
  assert.match(reminderText({ ...es, service: null }, o), /^Hola Laura, te recordamos tu cita el lunes 28/);
  assert.match(rescheduleOfferText(es, []), /^Hola Laura, lo sentimos: tuvimos que cancelar tu cita de valoración del lunes 28/);
  assert.match(rescheduleOfferText({ ...es, service: null }, []), /cancelar tu cita del lunes 28/);
  assert.match(rescheduleOfferText({ ...es, service: 'consultation', language: 'en' }, []), /^Hi Laura, we're sorry: we had to cancel your consultation appointment on Monday/);
});

test('fechas relativas: hoy, mañana con su día y, si no, la fecha; en la zona del calendario', () => {
  const at = (iso: string) => new Date(iso);
  const jueves8 = at('2026-12-24T13:00:00Z'); // jueves 24, 8:00 a. m. en Bogotá
  const label = (now: string, lang: 'es' | 'en' = 'es', tz = TZ, when = jueves8) => relativeDayLabel(when, at(now), tz, lang);
  // Medianoche en Bogotá = 05:00 UTC
  assert.equal(label('2026-12-23T04:59:59Z'), 'el jueves 24 de diciembre'); // martes 11:59 p. m.
  assert.equal(label('2026-12-23T05:00:00Z'), 'mañana jueves'); // miércoles 12:00 a. m.
  assert.equal(label('2026-12-24T04:59:59Z'), 'mañana jueves'); // miércoles 11:59 p. m.
  assert.equal(label('2026-12-24T05:00:00Z'), 'hoy');
  assert.deepEqual([label('2026-12-24T12:00:00Z', 'en'), label('2026-12-24T04:00:00Z', 'en'), label('2026-12-20T12:00:00Z', 'en')], ['today', 'tomorrow (Thursday)', 'on Thursday, December 24']);
  // El mismo instante es otro día en otra zona: cita 11:30 p. m. del 23 en Bogotá, 05:30 del 24 en Madrid
  const noche = at('2026-12-24T04:30:00Z');
  assert.equal(label('2026-12-23T20:00:00Z', 'es', TZ, noche), 'hoy');
  assert.equal(label('2026-12-23T20:00:00Z', 'es', 'Europe/Madrid', noche), 'mañana jueves');
  // Fin de año y el día de 23 horas del cambio de hora
  assert.equal(label('2027-01-01T04:00:00Z', 'es', TZ, at('2027-01-01T15:00:00Z')), 'mañana viernes');
  assert.equal(label('2026-03-08T04:59:00Z', 'en', 'America/New_York', at('2026-03-09T03:30:00Z')), 'tomorrow (Sunday)');

  const i = { firstName: 'Laura', service: 'valoración', start: jueves8, tz: TZ, language: 'es' as const, now: at('2026-12-24T04:00:00Z') };
  const o = { confirmed: true, buttons: false };
  assert.equal(reminderText(i, o), 'Hola Laura, te recordamos tu cita de valoración mañana jueves a las 8:00 a. m. (hora de Colombia). ¡Te esperamos!');
  assert.match(reminderText({ ...i, now: at('2026-12-24T11:00:00Z') }, o), /tu cita de valoración hoy a las 8:00 a\. m\./);
  assert.match(reminderText({ ...i, language: 'en', service: null }, o), /your appointment tomorrow \(Thursday\) at 8:00 AM/);
  const slots = [at('2026-12-24T16:00:00Z'), at('2026-12-26T16:00:00Z')];
  assert.equal(
    rescheduleOfferText({ ...i, now: at('2026-12-24T12:00:00Z') }, slots),
    'Hola Laura, lo sentimos: tuvimos que cancelar tu cita de valoración de hoy a las 8:00 a. m. ¿Te sirve hoy a las 11:00 a. m. o el sábado 26 de diciembre a las 11:00 a. m.?'
  );
  assert.match(rescheduleOfferText(i, slots), /tu cita de valoración de mañana jueves a las 8:00 a\. m\. ¿Te sirve mañana jueves a las 11:00/);
  assert.equal(
    rescheduleOfferText({ ...i, service: null, language: 'en' }, slots),
    "Hi Laura, we're sorry: we had to cancel your appointment tomorrow (Thursday) at 8:00 AM. Would tomorrow (Thursday) at 11:00 AM or Saturday, December 26 at 11:00 AM work for you?"
  );
  // La plantilla de Meta lleva siempre la fecha completa, aunque la cita sea hoy
  const today = new Date();
  const r = fillReminderTemplate(['fecha', 'hora'], { contact_name: 'Laura', agent_name: 'M', org_name: 'C', calendar_name: 'U', service: null, title: null, start_time: today, calendar_timezone: TZ }, 'es');
  assert.ok(r.ok && /^\S+ \d{1,2} de \S+$/.test(r.values['fecha']!));
});

test('plantilla con {{servicio}}: nunca vacía', () => {
  const cita = { contact_name: 'Laura Gómez', agent_name: 'Mariana', org_name: 'Clínica', calendar_name: 'Consultorio 1', service: null, title: 'Cita — Laura', start_time: start, calendar_timezone: TZ };
  const value = (over: object, lang: 'es' | 'en' = 'es') => {
    const r = fillReminderTemplate(['nombre', 'servicio'], { ...cita, ...over }, lang);
    return r.ok ? r.values['servicio'] : r;
  };
  assert.equal(value({ service: 'valoración' }), 'valoración');
  assert.equal(value({ service_label: 'asesoría' }), 'asesoría');
  assert.equal(value({ title: 'Control posoperatorio', service_label: 'valoración' }), 'control posoperatorio');
  assert.equal(value({}), 'Consultorio 1');
  for (const calendar_name of [null, '', '  ']) {
    assert.equal(value({ calendar_name }), 'tu cita');
    assert.equal(value({ calendar_name }, 'en'), 'your appointment');
  }
});

test('correos: el servicio en el asunto, los datos y Google Calendar; sin servicio, como antes', () => {
  const base = { date: '2026-12-28', time: '10:00', calendarName: 'Consultorio 1' };
  const owner = (service: string | null, lang: 'es' | 'en') => appointmentNewEmail({ ...base, personName: 'Laura', service }, lang);
  const client = (service: string | null, lang: 'es' | 'en') =>
    appointmentConfirmedEmail({ ...base, contactName: 'Laura', businessName: 'Clínica', startTime: '2026-12-28T15:00:00Z', endTime: '2026-12-28T15:30:00Z', service }, lang);
  assert.match(owner('valoración', 'es').subject, /^Cita nueva de valoración: Laura, /);
  assert.match(owner(null, 'es').subject, /^Cita nueva: Laura, /);
  assert.match(owner('valoración', 'es').text, /Servicio/);
  assert.ok(!owner(null, 'es').text.includes('Servicio'));
  assert.match(client('valoración', 'es').subject, /^Tu cita de valoración está confirmada: /);
  assert.match(client(null, 'es').subject, /^Tu cita está confirmada: /);
  assert.match(client('valoración', 'es').html, /text=Valoraci%C3%B3n\+con\+Cl%C3%ADnica/);
  assert.match(client('consultation', 'en').subject, /^Your consultation appointment is confirmed: /);
  assert.ok(!owner('<b>x</b>', 'es').html.includes('<b>x</b>'), 'escapado');
});

test('un solo lugar para agendar: ni el worker ni la vista previa arman la cita', () => {
  for (const f of ['workers/message.worker.ts', 'routes/agents.ts']) {
    assert.doesNotMatch(src(f), /createAppointment|Appointment —|'book_appointment'/, f);
  }
  assert.equal(src('services/appointment-booking.service.ts').match(/title: appointmentTitle\(/g)?.length, 1);
  assert.match(src('services/agent-tools.service.ts'), /return bookAppointment\(\{/);
});

const ADDRESS = 'Calle 80 #12-34, consultorio 201';
const LINK = 'https://meet.google.com/abc-defg-hij';

test('dónde es la cita: dirección, enlace (también sin https) o nada', () => {
  assert.deepEqual(appointmentPlace(` ${ADDRESS}. `), { kind: 'address', text: ADDRESS });
  assert.deepEqual(appointmentPlace(LINK), { kind: 'link', url: LINK });
  assert.deepEqual(appointmentPlace('meet.google.com/abc-defg-hij'), { kind: 'link', url: LINK });
  for (const v of [null, undefined, '', '  ']) assert.equal(appointmentPlace(v), null);
  for (const v of ['javascript:alert(1)', 'Consultorio', `Sede norte ${LINK}`, 'Cra.7/45']) assert.equal(appointmentPlace(v)?.kind, 'address', v);
});

test('recordatorio y oferta con dirección, con enlace y sin nada', () => {
  const i = { firstName: 'Laura', service: 'valoración', start, tz: TZ, language: 'es' as const, now: new Date('2026-12-20T15:00:00Z') };
  const o = { confirmed: false, buttons: true };
  const lead = 'Hola Laura, te recordamos tu cita de valoración el lunes 28 de diciembre a las 10:00 a. m. (hora de Colombia)';
  assert.equal(reminderText({ ...i, location: ADDRESS }, o), `${lead} en ${ADDRESS}. ¿Nos confirmas tu asistencia?`);
  assert.equal(reminderText({ ...i, location: LINK }, o), `${lead}. Enlace: ${LINK} ¿Nos confirmas tu asistencia?`);
  assert.equal(reminderText({ ...i, location: null }, o), `${lead}. ¿Nos confirmas tu asistencia?`);
  assert.match(reminderText({ ...i, language: 'en', location: LINK }, o), /\(Colombia Time\)\. Link: https:\/\/meet\.google\.com\/abc-defg-hij Can you confirm/);
  const slots = [new Date('2026-12-29T14:00:00Z')];
  const offer = 'Hola Laura, lo sentimos: tuvimos que cancelar tu cita de valoración del lunes 28 de diciembre a las 10:00 a. m.';
  const ask = '¿Te sirve el martes 29 de diciembre a las 9:00 a. m.?';
  assert.equal(rescheduleOfferText({ ...i, location: ADDRESS }, slots), `${offer} en ${ADDRESS}. ${ask}`);
  assert.equal(rescheduleOfferText({ ...i, location: LINK }, slots), `${offer} ${ask} Enlace: ${LINK}`);
  assert.equal(rescheduleOfferText({ ...i, location: null }, slots), `${offer} ${ask}`);
  assert.ok(!rescheduleOfferText({ ...i, location: LINK }, []).includes(LINK), 'sin horarios que ofrecer, el enlace no sirve');
});

test('correos: fila "Dónde" con la dirección, con el enlace o sin fila', () => {
  const base = { date: '2026-12-28', time: '10:00', calendarName: 'Uno' };
  const mails = (location: string | null, lang: 'es' | 'en') => [
    appointmentNewEmail({ ...base, personName: 'Laura', location }, lang),
    appointmentConfirmedEmail({ ...base, contactName: 'Laura', businessName: 'Clínica', startTime: '2026-12-28T15:00:00Z', endTime: '2026-12-28T15:30:00Z', location }, lang),
  ];
  for (const m of mails(ADDRESS, 'es')) assert.ok(m.text.includes(`Dónde: ${ADDRESS}`) && !m.html.includes(`href="${ADDRESS}`));
  for (const m of mails(LINK, 'es')) assert.ok(m.text.includes(`Dónde: ${LINK}`) && m.html.includes(`href="${LINK}"`));
  for (const m of mails(LINK, 'en')) assert.ok(m.text.includes(`Where: ${LINK}`));
  for (const m of mails(null, 'es')) assert.ok(!m.text.includes('Dónde') && !m.html.includes('Dónde'));
});

interface AnthropicBody {
  tools?: Array<{ name: string; description?: string; input_schema: { properties: Record<string, { description?: string }> } }>;
  messages: Array<{ role: string; content: unknown }>;
}

test('web-105 con la base', { skip: !dbEnabled }, async (t) => {
  assert.ok(!process.env['SMTP_HOST'], 'esta prueba nunca envía correos');
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const { pool } = await import('../config/database');
  const { redis } = await import('../config/redis');
  const { messageQueue, scoringQueue } = await import('../config/queues');
  const { llmClients } = await import('./llm.service');
  const { pushToBuffer } = await import('./message-buffer.service');
  const { processMessageForTests } = await import('../workers/message.worker');
  const { createAppointment } = await import('./appointment.service');
  const { bookingConversationKey, bookingCalendarKey, confirmationEmailKey } = await import('../utils/booking-limits');
  const reminders = await import('./appointment-reminder.service');
  const { offerReschedule, appointmentTurn } = await import('./appointment-replies.service');
  const { setFollowupQueueForTests, setProactiveGlobalForTests } = await import('./proactive-followup.service');
  const fx = await startInboxFixture('iweb105');
  const q = fx.query;
  const realClients = { ...llmClients };
  const realLog = console.log;
  const convs: string[] = [];
  const keys: string[] = [];
  const subjects: string[] = [];
  setProactiveGlobalForTests(true);
  setFollowupQueueForTests({ add: async () => undefined, remove: async () => undefined });
  reminders.setReminderQueueForTests({ add: async () => undefined, remove: async () => undefined });
  console.log = (...args: unknown[]) => {
    const mail = /^\[Email\] To: (.+) \| Subject: (.+) \(SMTP not configured/.exec(String(args[0]));
    if (mail) subjects.push(`${mail[1]!.split('@')[0]}: ${mail[2]}`);
    else realLog(...args);
  };

  let bodies: AnthropicBody[] = [];
  let bookArgs: Record<string, unknown> = {};
  const fakeModels = () => {
    llmClients.anthropic = () =>
      ({
        messages: {
          create: async (body: AnthropicBody) => {
            bodies.push(JSON.parse(JSON.stringify(body)) as AnthropicBody);
            const first = bodies.length === 1;
            return {
              content: first ? [{ type: 'tool_use', id: 't0', name: 'book_appointment', input: bookArgs }] : [{ type: 'text', text: 'Listo.' }],
              stop_reason: first ? 'tool_use' : 'end_turn',
              usage: { input_tokens: 1, output_tokens: 1 },
            };
          },
        },
      }) as unknown as ReturnType<typeof llmClients.anthropic>;
    llmClients.openai = () =>
      ({
        chat: { completions: { create: async () => ({ choices: [{ message: { content: 'Resumen de la cita.' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }) } },
      }) as unknown as ReturnType<typeof llmClients.openai>;
  };
  fakeModels();

  const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  try {
    const makeOrg = async (language: 'es' | 'en') => {
      const org = await fx.makeOrg('pro');
      await q(`UPDATE organizations SET settings = COALESCE(settings, '{}'::jsonb) || jsonb_build_object('language', $2::text) WHERE id = $1`, [org, language]);
      return { org, owner: await fx.makeUser(org, `Duena${language}`, 'owner') };
    };
    const setup = async (o: { org: string; owner: { token: string } }, body: Record<string, unknown> = {}) => {
      const res = await fx.call(o.owner.token, 'POST', '/calendars', {
        name: 'Calendario Uno', timezone: TZ, availableDays: [1, 2, 3, 4, 5, 6, 7], availableHours: { start: '08:00', end: '18:00' },
        slotDuration: 30, bufferMinutes: 0, notificationEmail: 'negocio@example.com', ...body,
      });
      assert.equal(res.status, 201, JSON.stringify(res.json));
      const calendar = res.json['calendar'] as { id: string; service_label: string | null };
      const agent = await fx.makeAgent(o.org, 'Mariana');
      await q(
        `UPDATE agents SET status = 'active', llm_provider = 'anthropic', llm_model = 'claude-haiku-5-5', channels = '["web"]'::jsonb,
           proactive_config = '{"enabled":false,"objective":"scheduling","quiet_hours":{"start":"00:00","end":"00:00"},"appointments":{"remind":true,"remind_offsets_h":[24],"template_id":null,"offer_reschedule":true}}'::jsonb
         WHERE id = $1`,
        [agent]
      );
      await q(`INSERT INTO agent_tools (agent_id, type, name, config, is_enabled) VALUES ($1, 'scheduling', 'Agenda', $2::jsonb, true)`, [agent, JSON.stringify({ calendar_ids: [calendar.id] })]);
      keys.push(bookingCalendarKey(calendar.id));
      return { ...o, calendar, agent };
    };
    type Setup = Awaited<ReturnType<typeof setup>>;
    type Appt = { id: string; title: string; service: string | null; contact_id: string | null; conversation_id: string | null; agent_id: string | null; description: string | null };
    const last = async (s: Setup): Promise<Appt> => (await q<Appt>('SELECT * FROM appointments WHERE calendar_id = $1 ORDER BY created_at DESC LIMIT 1', [s.calendar.id])).rows[0]!;
    const serviceDef = (tool: string): string | undefined => bodies[0]?.tools?.find((x) => x.name === tool)?.input_schema.properties['service']?.description;
    let mails = 0;
    const viaWorker = async (s: Setup, args: Record<string, unknown>) => {
      const conv = await fx.makeConversation(s.org, s.agent);
      convs.push(conv);
      const email = `laura${++mails}-${process.pid}@example.com`;
      keys.push(bookingConversationKey(conv), confirmationEmailKey(email));
      await q('UPDATE contacts SET email = $2 WHERE id = (SELECT contact_id FROM conversations WHERE id = $1)', [conv, email]);
      bodies = [];
      subjects.length = 0;
      bookArgs = { date: day, ...args };
      await pushToBuffer(conv, s.agent, s.org, { type: 'text', content: 'Quiero agendar' }, 600);
      await processMessageForTests({ data: { conversationId: conv, agentId: s.agent, organizationId: s.org } } as Job);
      return { conv, appt: await last(s) };
    };
    const viaPreview = async (s: Setup, args: Record<string, unknown>) => {
      bodies = [];
      subjects.length = 0;
      bookArgs = { date: day, ...args };
      const r = await fx.call(s.owner.token, 'POST', `/agents/${s.agent}/preview`, { message: 'Quiero agendar' });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      return last(s);
    };

    const es = await makeOrg('es');
    const plain = await setup(es);
    const labeled = await setup(es, { serviceLabel: ' valoración ' });
    const english = await setup(await makeOrg('en'));

    await t.test('worker y vista previa: mismo título, servicio y descripción de la herramienta', async () => {
      const w = await viaWorker(plain, { time: '08:00', name: 'Laura', service: 'una valoración' });
      const workerDefs = [serviceDef('book_appointment'), serviceDef('check_availability')];
      assert.deepEqual([w.appt.title, w.appt.service, w.appt.description], ['Valoración — Laura', 'valoración', 'Resumen de la cita.']);
      assert.ok(w.appt.contact_id && w.appt.conversation_id === w.conv && w.appt.agent_id === plain.agent);
      assert.match(subjects[0]!, /^negocio: Cita nueva de valoración: Laura, /);
      assert.match(subjects[1]!, /^laura\d+-\d+: Tu cita de valoración está confirmada: /);
      const p = await viaPreview(plain, { time: '08:30', name: 'Laura', service: 'una valoración' });
      assert.deepEqual([p.title, p.service, p.contact_id, p.conversation_id, p.agent_id], ['Valoración — Laura', 'valoración', null, null, plain.agent]);
      assert.deepEqual([serviceDef('book_appointment'), serviceDef('check_availability')], workerDefs);
      assert.match(workerDefs[0]!, /otherwise omit it\.$/);
      assert.equal(subjects.length, 0, 'la vista previa no envía correos');
    });

    await t.test('sin servicio: el del calendario, o "Cita" / "Appointment" según el idioma', async () => {
      assert.equal(labeled.calendar.service_label, 'valoración');
      for (const run of [async (a: Record<string, unknown>) => (await viaWorker(labeled, { ...a, time: '09:00' })).appt, (a: Record<string, unknown>) => viaPreview(labeled, { ...a, time: '09:30' })]) {
        const a = await run({ name: 'Laura' });
        assert.deepEqual([a.title, a.service], ['Valoración — Laura', null], 'lo del calendario no se guarda como dicho por el agente');
        assert.ok(subjects.every((m) => m.includes(' de valoración')), 'los correos sí lo dicen');
        assert.match(serviceDef('book_appointment')!, /Default when omitted: "valoración"\.$/);
      }
      assert.deepEqual([(await viaWorker(plain, { time: '10:00', name: 'Laura' })).appt.title, (await viaPreview(plain, { time: '10:30' })).title], ['Cita — Laura', 'Cita']);
      const en = await viaWorker(english, { time: '10:00', name: 'Laura' });
      assert.deepEqual([en.appt.title, en.appt.service], ['Appointment — Laura', null]);
    });

    await t.test('correos: en una organización en español no salen en inglés aunque el dueño use inglés', async () => {
      await q(`UPDATE users SET language = 'en' WHERE id = $1`, [es.owner.id]);
      await viaWorker(plain, { time: '11:00' });
      assert.match(subjects[0]!, /^negocio: Cita nueva: Cliente, /);
      assert.match(subjects[1]!, /Tu cita está confirmada: /);
      // El cliente que escribe en inglés sigue recibiendo la suya en inglés
      await viaWorker(plain, { time: '11:30', name: 'Bob', service: 'consultation', customer_language: 'en' });
      assert.match(subjects[1]!, /Your consultation appointment is confirmed: /);
    });

    await t.test('calendario: guardar, cambiar y quitar "qué se agenda"; más de 80 no pasa', async () => {
      const put = (serviceLabel: unknown) => fx.call(es.owner.token, 'PUT', `/calendars/${labeled.calendar.id}`, { serviceLabel });
      const label = (r: { json: Record<string, unknown> }) => (r.json['calendar'] as { service_label: string | null }).service_label;
      assert.equal(label(await put('asesoría')), 'asesoría');
      assert.equal(label(await fx.call(es.owner.token, 'PUT', `/calendars/${labeled.calendar.id}`, { name: 'Dos' })), 'asesoría', 'sin el campo se conserva');
      assert.equal(label(await put('')), null);
      assert.equal((await put('x'.repeat(81))).status, 400);
      assert.equal(label(await put('valoración')), 'valoración');
    });

    await t.test('dirección o enlace: en el calendario, en las instrucciones del agente y en el recordatorio', async () => {
      const put = (location: unknown) => fx.call(es.owner.token, 'PUT', `/calendars/${labeled.calendar.id}`, { location });
      const about = () => bodies[0]!.tools!.find((x) => x.name === 'book_appointment')!.description!;
      await viaPreview(labeled, { time: '12:00', name: 'Laura' });
      assert.match(about(), /has no address or link: do not promise to send a link or an address\.$/);
      for (const [location, time] of [[ADDRESS, '12:30'], [LINK, '13:00']] as const) {
        assert.equal(((await put(` ${location} `)).json['calendar'] as { location: string }).location, location);
        const { appt } = await viaWorker(labeled, { time, name: 'Laura' });
        assert.ok(about().includes(`Where the appointment takes place: "${location}".`));
        assert.equal((await reminders.loadAppointmentContext(appt.id))!.location, location);
      }
      // Varios calendarios: cada uno con el suyo
      await q(`UPDATE agent_tools SET config = $2::jsonb WHERE agent_id = $1`, [labeled.agent, JSON.stringify({ calendar_ids: [labeled.calendar.id, plain.calendar.id] })]);
      await viaPreview(labeled, { time: '13:30', name: 'Laura', calendar_id: labeled.calendar.id });
      assert.ok(about().includes(`${labeled.calendar.id} = "${LINK}"`) && about().includes(`${plain.calendar.id} = no address or link, do not promise`));
      assert.match(serviceDef('book_appointment')!, new RegExp(`by calendar_id: ${labeled.calendar.id} = "valoración"\\.$`));
      await q(`UPDATE agent_tools SET config = $2::jsonb WHERE agent_id = $1`, [labeled.agent, JSON.stringify({ calendar_ids: [labeled.calendar.id] })]);
      assert.equal((await put('x'.repeat(301))).status, 400);
      assert.equal(((await put('')).json['calendar'] as { location: string | null }).location, null);
      await put(ADDRESS);
    });

    await t.test('cita del panel: el título escrito por una persona gana sobre "Qué se agenda"', async () => {
      const conv = await fx.makeConversation(es.org, labeled.agent);
      convs.push(conv);
      await q(`UPDATE conversations SET channel = 'telegram' WHERE id = $1`, [conv]);
      const contact = (await q<{ contact_id: string }>('SELECT contact_id FROM conversations WHERE id = $1', [conv])).rows[0]!.contact_id;
      const res = await fx.call(es.owner.token, 'POST', '/appointments', {
        calendarId: labeled.calendar.id, contactId: contact, conversationId: conv, agentId: labeled.agent, title: 'Control posoperatorio',
        startTime: `${day}T20:00:00.000Z`, endTime: `${day}T20:30:00.000Z`,
      });
      assert.equal(res.status, 201, JSON.stringify(res.json));
      const id = (res.json['appointment'] as { id: string }).id;
      const row = await q<{ id: string }>(`UPDATE appointment_reminders SET scheduled_for = NOW() - interval '1 minute' WHERE appointment_id = $1 RETURNING id`, [id]);
      const texts: string[] = [];
      const deps = { ...reminders.defaultReminderDeps, send: async (_c: unknown, _i: string, _a: string, text: string) => (texts.push(text), null) };
      assert.equal(await reminders.runAppointmentReminder(row.rows[0]!.id, deps), 'sent');
      assert.match(texts[0]!, /te recordamos tu cita de control posoperatorio /);
    });

    await t.test('oferta de reagendar y contexto: el servicio y el del calendario', async () => {
      const conv = await fx.makeConversation(es.org, labeled.agent);
      convs.push(conv);
      await q(`UPDATE conversations SET channel = 'telegram' WHERE id = $1`, [conv]);
      const contact = (await q<{ contact_id: string }>('SELECT contact_id FROM conversations WHERE id = $1', [conv])).rows[0]!.contact_id;
      const at = `${day}T21:00:00.000Z`;
      // Una cita anterior, sin servicio guardado
      const a = await createAppointment(es.org, { calendarId: labeled.calendar.id, contactId: contact, conversationId: conv, agentId: labeled.agent, title: 'Appointment — Laura', startTime: at, endTime: `${day}T21:30:00.000Z` });
      assert.equal((await reminders.loadAppointmentContext(a.id))!.service_label, 'valoración');
      const will = async (token = es.owner.token) => (await fx.call(token, 'GET', `/appointments/${a.id}/reschedule-offer`)).json['willOffer'];
      assert.equal(await will(), true);
      assert.equal(await will(english.owner.token), false, 'de otra organización');
      await q(`UPDATE agents SET proactive_config = jsonb_set(proactive_config, '{appointments,offer_reschedule}', 'false') WHERE id = $1`, [labeled.agent]);
      assert.equal(await will(), false, 'oferta apagada');
      await q(`UPDATE agents SET proactive_config = jsonb_set(proactive_config, '{appointments,offer_reschedule}', 'true') WHERE id = $1`, [labeled.agent]);
      await q(`UPDATE conversations SET channel = 'web' WHERE id = $1`, [conv]);
      assert.equal(await will(), false, 'activa, pero por la web no se le puede escribir');
      await q(`UPDATE conversations SET channel = 'telegram' WHERE id = $1`, [conv]);
      await q(`UPDATE appointments SET status = 'cancelled' WHERE id = $1`, [a.id]);
      assert.equal(await will(), false, 'ya cancelada');
      const texts: string[] = [];
      const deps = { ...reminders.defaultReminderDeps, send: async (_c: unknown, _i: string, _a: string, text: string) => (texts.push(text), null) };
      assert.deepEqual(await offerReschedule(es.org, a.id, deps), { status: 'sent' });
      assert.match(texts[0]!, /lo sentimos: tuvimos que cancelar tu cita de valoración (?:del|de mañana) .+ en Calle 80 #12-34, consultorio 201\. ¿Te sirve /);
      const turn = await appointmentTurn({ organizationId: es.org, agentId: labeled.agent, conversationId: conv, calendarIds: [labeled.calendar.id], planAllows: true, reply: null });
      assert.match(turn!.note, /service: "valoración"/);
    });

    await t.test('migración 120: solo "Appointment — nombre" en organizaciones en español', async () => {
      const sql = src('db/migrations/120_appointment-service-label.sql');
      const update = /UPDATE appointments[\s\S]*?;/.exec(sql.slice(0, sql.indexOf('-- Down Migration')))![0];
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const insert = async (s: Setup, title: string) =>
          (await client.query<{ id: string }>(`INSERT INTO appointments (organization_id, calendar_id, title, start_time, end_time) VALUES ($1, $2, $3, NOW(), NOW()) RETURNING id`, [s.org, s.calendar.id, title])).rows[0]!.id;
        const cases: Array<[Setup, string, string]> = [
          [plain, 'Appointment — Laura', 'Cita — Laura'],
          [plain, 'Appointment — Ana — María', 'Cita — Ana — María'],
          [plain, 'Appointment - Laura', 'Appointment - Laura'],
          [plain, 'appointment — Laura', 'appointment — Laura'],
          [plain, 'My Appointment — Laura', 'My Appointment — Laura'],
          [plain, 'Appointment — ', 'Appointment — '],
          [plain, 'Limpieza dental', 'Limpieza dental'],
          [english, 'Appointment — Laura', 'Appointment — Laura'],
        ];
        const ids: string[] = [];
        for (const [s, title] of cases) ids.push(await insert(s, title));
        await client.query(update);
        const rows = (await client.query<{ id: string; title: string }>('SELECT id, title FROM appointments WHERE id = ANY($1::uuid[])', [ids])).rows;
        assert.deepEqual(ids.map((id) => rows.find((r) => r.id === id)!.title), cases.map((c) => c[2]));
        assert.equal((await client.query(update)).rowCount, 0, 'repetible');
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    });

    await t.test('modelo real: el paciente pide una valoración y el agente envía el servicio', { skip: !realAi }, async () => {
      Object.assign(llmClients, realClients);
      try {
        const results = await Promise.all(
          [1, 2, 3].map(async (n) => {
            const s = await setup(es);
            await q(`UPDATE agents SET system_prompt = $2 WHERE id = $1`, [s.agent, 'Eres Mariana, la recepcionista de una clínica estética en Bogotá. Agendas citas. Responde corto y en español.']);
            const say = (message: string) => fx.call(s.owner.token, 'POST', `/agents/${s.agent}/preview`, { message });
            let reply = '';
            for (const message of ['Hola, quisiera una valoración', `El ${day} a las 10 de la mañana. Me llamo Laura`, 'Sí, confirmo, agéndala por favor']) {
              const r = await say(message);
              assert.equal(r.status, 200);
              reply = String(r.json['message']);
              if (await last(s)) break;
            }
            const a = await last(s);
            realLog(`REAL ${n}: ${JSON.stringify({ title: a?.title, service: a?.service, reply })}`);
            assert.doesNotMatch(reply, /https?:|enlace|link|dirección/i, 'no promete lo que el calendario no tiene');
            return a;
          })
        );
        for (const a of results) assert.match(a?.service ?? '', /^valoración/i);
      } finally {
        fakeModels();
      }
    });
  } finally {
    console.log = realLog;
    Object.assign(llmClients, realClients);
    setProactiveGlobalForTests(null);
    setFollowupQueueForTests(null);
    reminders.setReminderQueueForTests(null);
    if (keys.length) await redis.del(...keys).catch(() => undefined);
    for (const queue of [messageQueue, scoringQueue]) {
      for (const job of await queue.getDelayed()) if (convs.includes((job.data as { conversationId?: string }).conversationId ?? '')) await job.remove().catch(() => undefined);
    }
    await fx.cleanup();
  }
});
