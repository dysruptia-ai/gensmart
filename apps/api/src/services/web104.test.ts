/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-104: citas en el seguimiento proactivo.
 * - Sin variables: configuración, textos, respuestas del cliente, horario silencioso, plantilla y payloads de Meta.
 * - WEB104_DB_TEST=1: programar, enviar por canal, responder, reagendar y cancelar con la base local (sin Meta ni IA).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  WHATSAPP_SUGGESTED_TEMPLATES,
  normalizeProactiveConfig,
  proactiveConfigSchema,
  templateQuickReplies,
  templateSupport,
  validateTemplateDraft,
  type MetaTemplateComponent,
} from '@gensmart/shared';
import { shiftBeforeQuietHours, inQuietHours, setProactiveGlobalForTests, setFollowupQueueForTests } from './proactive-followup.service';
import { reminderReplyIntent, reminderText, rescheduleOfferText, appointmentServiceLabel, appointmentZoneLabel, REMINDER_BUTTONS } from './appointment-reminder-text';
import { fillReminderTemplate, reminderTime, type ReminderDeps } from './appointment-reminder.service';
import { buildCreatePayload, buildEditPayload, type DeliverTemplateInput } from './whatsapp-templates.service';
import { buildReplyButtonsPayload } from './whatsapp.service';

const dbEnabled = process.env['WEB104_DB_TEST'] === '1';
const TZ = 'America/Bogota';
const HOUR = 3_600_000;
const QUIET = { start: '20:00', end: '08:00' };

test('configuración: apagada por defecto, se conserva solo si es válida', () => {
  assert.equal(normalizeProactiveConfig({}).appointments, undefined);
  const ok = { remind: true, remind_offsets_h: [2, 24], template_id: null, offer_reschedule: true };
  assert.deepEqual(normalizeProactiveConfig({ appointments: ok }).appointments, { ...ok, remind_offsets_h: [24, 2] });
  const base = { enabled: false, objective: 'scheduling' };
  assert.equal(proactiveConfigSchema.safeParse({ ...base, appointments: ok }).success, true);
  for (const bad of [{ ...ok, remind_offsets_h: [] }, { ...ok, remind_offsets_h: [12] }, { ...ok, template_id: 'x' }, { ...ok, extra: 1 }]) {
    assert.equal(proactiveConfigSchema.safeParse({ ...base, appointments: bad }).success, false, JSON.stringify(bad));
  }
  assert.equal(proactiveConfigSchema.safeParse({ ...base, appointments: { ...ok, remind: false, remind_offsets_h: [] } }).success, true);
});

test('horario silencioso: se adelanta al último minuto permitido', () => {
  const at = (iso: string) => new Date(iso);
  // 06:30 en Bogotá → 19:59 del día anterior
  assert.equal(shiftBeforeQuietHours(at('2026-12-28T11:30:00Z'), TZ, QUIET).toISOString(), '2026-12-28T00:59:00.000Z');
  // 20:00 en punto ya es silencioso; 19:59 y 08:00 no
  assert.equal(shiftBeforeQuietHours(at('2026-12-29T01:00:00Z'), TZ, QUIET).toISOString(), '2026-12-29T00:59:00.000Z');
  assert.equal(shiftBeforeQuietHours(at('2026-12-28T13:00:00Z'), TZ, QUIET).toISOString(), '2026-12-28T13:00:00.000Z');
  // Horario que no cruza la medianoche y zona con cambio de hora
  const noon = shiftBeforeQuietHours(at('2026-12-28T18:00:00Z'), TZ, { start: '12:00', end: '14:00' });
  assert.equal(noon.toISOString(), '2026-12-28T16:59:00.000Z');
  for (let h = 0; h < 72; h++) {
    const t = new Date(at('2026-03-07T00:20:00Z').getTime() + h * HOUR);
    const s = shiftBeforeQuietHours(t, 'America/New_York', QUIET);
    assert.ok(s <= t && !inQuietHours(s, 'America/New_York', QUIET), t.toISOString());
  }
});

test('cuándo sale: a su hora, y se omite con menos anticipación', () => {
  const start = new Date('2026-12-28T20:00:00Z'); // 15:00 en Bogotá
  assert.equal(reminderTime(start, 24, new Date('2026-12-26T20:00:00Z'), TZ, QUIET)?.toISOString(), '2026-12-27T20:00:00.000Z');
  assert.equal(reminderTime(start, 24, new Date('2026-12-27T21:00:00Z'), TZ, QUIET), null);
  assert.equal(reminderTime(start, 2, new Date('2026-12-28T18:30:00Z'), TZ, QUIET), null);
  // Cita a las 08:30: 2 h antes es silencioso y el último minuto permitido ya pasó
  assert.equal(reminderTime(new Date('2026-12-28T13:30:00Z'), 2, new Date('2026-12-28T03:00:00Z'), TZ, QUIET), null);
});

test('textos ES y EN', () => {
  const start = new Date('2026-12-28T15:00:00Z');
  const es = { firstName: 'Laura', service: 'limpieza dental', start, tz: TZ, language: 'es' as const, now: new Date('2026-12-20T15:00:00Z') };
  assert.equal(
    reminderText(es, { confirmed: false, buttons: true }),
    'Hola Laura, te recordamos tu cita de limpieza dental el lunes 28 de diciembre a las 10:00 a. m. (hora de Colombia). ¿Nos confirmas tu asistencia?'
  );
  assert.match(reminderText(es, { confirmed: false, buttons: false }), /asistencia\?\n\nResponde «Confirmo» o «Necesito cambiarla»\.$/);
  assert.match(reminderText({ ...es, firstName: null, service: null }, { confirmed: true, buttons: false }), /^Hola, te recordamos tu cita el lunes .*\)\. ¡Te esperamos!$/);
  assert.equal(
    reminderText({ ...es, language: 'en', service: 'dental cleaning' }, { confirmed: false, buttons: true }),
    'Hi Laura, this is a reminder of your dental cleaning appointment on Monday, December 28 at 10:00 AM (Colombia Time). Can you confirm you will attend?'
  );
  assert.equal(
    rescheduleOfferText(es, [new Date('2026-12-29T14:00:00Z'), new Date('2026-12-30T20:30:00Z')]),
    'Hola Laura, lo sentimos: tuvimos que cancelar tu cita de limpieza dental del lunes 28 de diciembre a las 10:00 a. m. ¿Te sirve el martes 29 de diciembre a las 9:00 a. m. o el miércoles 30 de diciembre a las 3:30 p. m.?'
  );
  assert.equal(appointmentZoneLabel(start, 'UTC', 'es'), 'UTC');
  assert.equal(appointmentServiceLabel({ title: 'Appointment — Laura' }), null);
  assert.equal(appointmentServiceLabel({ title: 'Limpieza dental' }), 'limpieza dental');
  assert.equal(appointmentServiceLabel({ title: 'Limpieza dental', service: 'Ortodoncia' }), 'Ortodoncia');
  for (const l of ['es', 'en'] as const) for (const b of Object.values(REMINDER_BUTTONS[l])) assert.ok(b.length <= 20);
});

test('respuesta del cliente: confirma, cambia o lo decide el agente', () => {
  const kind = (t: string) => {
    const i = reminderReplyIntent(t);
    return i ? `${i.kind}${i.pure ? '' : '+'}${i.needsReminderLast ? '?' : ''}` : null;
  };
  const cases: Array<[string, string | null]> = [
    ['Confirmo', 'confirm'],
    ['confirmo mi asistencia, muchas gracias', 'confirm'],
    ['Sí, confirmo', 'confirm'],
    ['Confirmado 👍', 'confirm'],
    ['Allá estaré', 'confirm'],
    ['Confirm', 'confirm'],
    ["I'll be there", 'confirm'],
    ['Confirmo\nGracias', 'confirm'],
    ['Confirmo. ¿Dónde queda?', 'confirm+'],
    ['sí', 'confirm?'],
    ['ok gracias', 'confirm?'],
    ['👍', 'confirm?'],
    ['1', 'confirm?'],
    ['2', 'change+?'],
    ['Necesito cambiarla', 'change+'],
    ['I need to change it', 'change+'],
    ['¿Puedo moverla para el jueves?', 'change+'],
    ['quisiera reagendar', 'change+'],
    ['No confirmo todavía', null],
    ['no puedo ir', null],
    ['Quiero cancelar', null],
    ['¿Confirmado?', null],
    ['¿Quién me confirma la dirección?', null],
    ['Confirmo pero llego tarde', null],
    ['¿Cuánto cuesta?', null],
    ['', null],
  ];
  for (const [text, want] of cases) assert.equal(kind(text), want, text);
});

test('plantilla sugerida: válida, con botones y todas sus variables con los datos de la cita', () => {
  const s = WHATSAPP_SUGGESTED_TEMPLATES.find((x) => x.key === 'appointment_confirm')!;
  const cita = {
    contact_name: 'Laura Gómez', agent_name: 'Mariana', org_name: 'Clínica Aurora', calendar_name: 'Consultorio 1',
    service: 'limpieza dental', title: null, start_time: '2026-12-28T15:00:00Z', calendar_timezone: TZ,
  };
  for (const lang of ['es', 'en'] as const) {
    const v = s[lang];
    const draft = { name: v.name, language: lang, category: 'UTILITY', body: v.body, examples: v.examples, buttons: v.buttons };
    assert.deepEqual(validateTemplateDraft(draft), { ok: true });
    const create = buildCreatePayload(draft)['components'] as MetaTemplateComponent[];
    assert.deepEqual(create.at(-1), { type: 'BUTTONS', buttons: v.buttons!.map((text) => ({ type: 'QUICK_REPLY', text })) });
    assert.deepEqual(buildEditPayload(draft)['components'], create, 'al editar, los botones también van');
    assert.deepEqual(templateQuickReplies(create), v.buttons);
    assert.equal(templateSupport(create).supported, true);
    assert.equal(fillReminderTemplate(Object.keys(v.examples), cita, lang).ok, true);
  }
  const es = fillReminderTemplate(['nombre', 'servicio', 'fecha', 'hora', 'empresa'], cita, 'es');
  assert.deepEqual(es.ok && es.values, { nombre: 'Laura', servicio: 'limpieza dental', fecha: 'lunes 28 de diciembre', hora: '10:00 a. m.', empresa: 'Clínica Aurora' });
  // Sin variable de hora, la fecha la lleva (la sugerida de antes)
  const old = fillReminderTemplate(['nombre', 'fecha'], cita, 'es');
  assert.equal(old.ok && old.values['fecha'], 'lunes 28 de diciembre a las 10:00 a. m.');
  assert.deepEqual(fillReminderTemplate(['doctor'], cita, 'es'), { ok: false, param: 'doctor' });
});

test('botones de una plantilla: máximo 3, hasta 25 caracteres, sin vacíos, variables ni repetidos', () => {
  const codes = (buttons: string[]) => {
    const r = validateTemplateDraft({ name: 'a', language: 'es', category: 'UTILITY', body: 'Hola', examples: {}, buttons });
    return r.ok ? [] : r.errors.map((e) => `${e.code}${e.index ?? ''}`);
  };
  assert.deepEqual(codes(['Sí', 'No', 'Luego']), []);
  assert.deepEqual(codes(['a', 'b', 'c', 'd']), ['button_count']);
  assert.deepEqual(codes(['', 'x'.repeat(26), 'x'.repeat(25)]), ['button_empty0', 'button_length1']);
  assert.deepEqual(codes(['Sí', 'sí', '{{a}}']), ['button_duplicate1', 'button_format2']);
});

test('botones de respuesta rápida de WhatsApp: el payload de Meta', () => {
  assert.deepEqual(buildReplyButtonsPayload('573001112233', 'Hola', [{ id: 'a', title: 'Confirmo' }, { id: 'b', title: 'Necesito cambiarla' }]), {
    messaging_product: 'whatsapp',
    to: '+573001112233',
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: 'Hola' },
      action: { buttons: [{ type: 'reply', reply: { id: 'a', title: 'Confirmo' } }, { type: 'reply', reply: { id: 'b', title: 'Necesito cambiarla' } }] },
    },
  });
});

test('web-104 con la base', { skip: !dbEnabled }, async (t) => {
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const { createAppointment, updateAppointment, cancelAppointment, getAppointment } = await import('./appointment.service');
  const svc = await import('./appointment-reminder.service');
  const replies = await import('./appointment-replies.service');
  const { getAvailableSlots, localTimeToUTC } = await import('./calendar.service');
  const { goalReachedFor } = await import('./proactive-goal.service');
  const { getAdminProactive } = await import('./admin-proactive.service');
  const fx = await startInboxFixture('iweb104');
  const q = fx.query;
  const iso = (ms: number): string => new Date(Date.now() + ms).toISOString();
  const jobs = new Map<string, number>();
  setProactiveGlobalForTests(true);
  setFollowupQueueForTests({ add: async () => undefined, remove: async () => undefined });
  svc.setReminderQueueForTests({ add: async (id, _r, delay) => void jobs.set(id, delay), remove: async (id) => void jobs.delete(id) });
  const sent: Array<{ conv: string; channel: string; text: string; buttons: string[] }> = [];
  const templates: DeliverTemplateInput[] = [];
  let wamid = 0;
  let failSend = false;
  const deps: ReminderDeps = {
    now: () => new Date(),
    send: async (conv, id, _agent, text, options) => {
      sent.push({ conv: id, channel: conv.channel, text, buttons: (options?.replyButtons ?? []).map((b) => b.title) });
      if (failSend) return { ok: false, error: { code: 131000, title: null, details: null, kind: 'temporary' } };
      return conv.channel === 'whatsapp' ? { ok: true, externalId: `wamid.T104.${process.pid}.${++wamid}` } : null;
    },
    sendTemplate: async (input) => {
      templates.push(input);
      const { deliverTemplate } = await import('./whatsapp-templates.service');
      return deliverTemplate(input);
    },
    paymentMissing: async () => false,
  };

  const section = { remind: true, remind_offsets_h: [24, 2], template_id: null as string | null, offer_reschedule: true };
  const NO_QUIET = { start: '00:00', end: '00:00' };
  try {
    const org = await fx.makeOrg('pro');
    const owner = await fx.makeUser(org, 'Duena', 'owner');
    const setConfig = (agent: string, appointments: unknown, quiet = NO_QUIET) =>
      q(`UPDATE agents SET proactive_config = $2::jsonb WHERE id = $1`, [agent, JSON.stringify({ enabled: false, objective: 'scheduling', quiet_hours: quiet, ...(appointments ? { appointments } : {}) })]);
    const calendar = (
      await q<{ id: string }>(
        `INSERT INTO calendars (organization_id, name, timezone, available_days, available_hours, slot_duration, buffer_minutes, max_advance_days)
         VALUES ($1, 'Consultorio', $2, '{1,2,3,4,5,6,7}', '{"start":"00:00","end":"23:30"}', 30, 0, 60) RETURNING id`,
        [org, TZ]
      )
    ).rows[0]!.id;
    const WABA = `waba-104-${process.pid}`;
    const makeAgent = async (name: string, organization = org, cal = calendar): Promise<string> => {
      const id = await fx.makeAgent(organization, name);
      await q(
        `UPDATE agents SET status = 'active', web_config = '{"language":"es"}'::jsonb,
           whatsapp_config = jsonb_build_object('connected', true, 'phone_number_id', $3::text, 'waba_id', $2::text) WHERE id = $1`,
        [id, WABA, `pn-${id}`]
      );
      await setConfig(id, section);
      await q(`INSERT INTO agent_tools (agent_id, type, name, config, is_enabled) VALUES ($1, 'scheduling', 'Agenda', $2::jsonb, true)`, [id, JSON.stringify({ calendar_ids: [cal] })]);
      return id;
    };
    const agent = await makeAgent('Mariana');
    let phones = 0;
    const newContact = async (a = agent, organization = org): Promise<string> =>
      (await q<{ id: string }>('INSERT INTO contacts (organization_id, agent_id, name, phone) VALUES ($1, $2, $3, $4) RETURNING id', [organization, a, 'Laura Gómez', `57300${process.pid}${++phones}`])).rows[0]!.id;
    const conv = async (channel = 'whatsapp', o: { hoursAgo?: number; contact?: string; agent?: string; org?: string } = {}): Promise<{ id: string; contact: string }> => {
      const contact = o.contact ?? (await newContact(o.agent, o.org));
      const id = await fx.makeConversation(o.org ?? org, o.agent ?? agent, { contactId: contact });
      await q('UPDATE conversations SET channel = $2 WHERE id = $1', [id, channel]);
      await q(`UPDATE messages SET created_at = NOW() - make_interval(hours => $2) WHERE conversation_id = $1`, [id, o.hoursAgo ?? 1]);
      return { id, contact };
    };
    // Cada cita en su propia media hora: el calendario no admite cruces
    let n = 0;
    const base = Math.ceil(Date.now() / (HOUR / 2)) * (HOUR / 2);
    const book = async (c: { id: string; contact: string } | null, inHours = 72, extra: Partial<Parameters<typeof createAppointment>[1]> = {}) => {
      const start = base + inHours * HOUR + n++ * (HOUR / 2);
      return createAppointment(org, {
        calendarId: calendar, contactId: c?.contact ?? null, conversationId: c?.id ?? null, agentId: agent, title: 'Appointment — Laura', service: 'limpieza dental',
        startTime: new Date(start).toISOString(), endTime: new Date(start + HOUR / 2).toISOString(), ...extra,
      });
    };
    type Row = { id: string; offset_h: number; status: string; reason: string | null; scheduled_for: string; sent_count: number; message_id: string | null; channel: string | null; kind: string | null };
    const rows = async (a: string) => (await q<Row>('SELECT * FROM appointment_reminders WHERE appointment_id = $1 ORDER BY offset_h DESC', [a])).rows;
    const states = async (a: string) => (await rows(a)).map((r) => `${r.offset_h}:${r.status}${r.reason ? `:${r.reason}` : ''}`);
    /** Vence el recordatorio de 24 h y lo ejecuta. */
    const run = async (a: string, offset = 24) => {
      const row = (await rows(a)).find((r) => r.offset_h === offset)!;
      await q(`UPDATE appointment_reminders SET scheduled_for = NOW() - interval '1 minute' WHERE id = $1`, [row.id]);
      return svc.runAppointmentReminder(row.id, deps);
    };
    const reset = () => {
      sent.length = 0;
      templates.length = 0;
    };

    await t.test('programar: crear, mover, cancelar, reactivar y con poca anticipación', async () => {
      const c = await conv();
      const a = await book(c);
      assert.deepEqual(await states(a.id), ['24:scheduled', '2:scheduled']);
      const start = new Date(a.start_time).getTime();
      assert.equal(new Date((await rows(a.id))[0]!.scheduled_for).getTime(), start - 24 * HOUR);
      assert.ok(jobs.has(svc.reminderJobId(a.id, 24)) && jobs.has(svc.reminderJobId(a.id, 2)));

      const moved = start + 100 * HOUR;
      await updateAppointment(org, a.id, { startTime: new Date(moved).toISOString(), endTime: new Date(moved + HOUR / 2).toISOString() });
      assert.deepEqual((await rows(a.id)).map((r) => new Date(r.scheduled_for).getTime()), [moved - 24 * HOUR, moved - 2 * HOUR]);

      await cancelAppointment(org, a.id);
      assert.deepEqual(await states(a.id), ['24:cancelled:appointment_cancelled', '2:cancelled:appointment_cancelled']);
      assert.ok(!jobs.has(svc.reminderJobId(a.id, 24)));
      await updateAppointment(org, a.id, { status: 'scheduled' });
      assert.deepEqual(await states(a.id), ['24:scheduled', '2:scheduled']);

      assert.deepEqual(await states((await book(await conv(), 5)).id), ['2:scheduled']);
      assert.deepEqual(await states((await book(await conv(), -5 + 5.5)).id).then((s) => s.filter((x) => x.startsWith('24'))), []);
      const soon = await createAppointment(org, { calendarId: calendar, contactId: c.contact, conversationId: c.id, agentId: agent, title: 'Ya', startTime: iso(0.2 * HOUR), endTime: iso(0.21 * HOUR) });
      assert.deepEqual(await states(soon.id), []);
      await cancelAppointment(org, soon.id);
    });

    await t.test('agente sin la sección o con todo apagado: no se crea nada', async () => {
      const off = await makeAgent('Sin sección');
      for (const cfg of [null, { ...section, remind: false }]) {
        await setConfig(off, cfg);
        const a = await book(await conv('whatsapp', { agent: off }), 72, { agentId: off });
        assert.deepEqual(await states(a.id), []);
      }
      // Encenderla programa las citas que ya estaban, y apagarla las cancela (por la ruta de la pestaña)
      const c = await conv('whatsapp', { agent: off });
      const a = await book(c, 72, { agentId: off });
      const put = (appointments: unknown) => fx.call(owner.token, 'PUT', `/agents/${off}/proactive`, { enabled: false, objective: 'scheduling', quiet_hours: NO_QUIET, ...(appointments ? { appointments } : {}) });
      assert.equal((await put(section)).status, 200);
      assert.deepEqual(await states(a.id), ['24:scheduled', '2:scheduled']);
      const kept = await put(undefined);
      assert.deepEqual((kept.json['config'] as { appointments: unknown }).appointments, section, 'sin el campo, se conserva');
      assert.equal((await put({ ...section, remind_offsets_h: [24] })).status, 200);
      assert.deepEqual(await states(a.id), ['24:scheduled', '2:cancelled:rescheduled']);
      assert.equal((await put({ ...section, remind: false })).status, 200);
      assert.deepEqual((await states(a.id))[0], '24:cancelled:disabled');
      const get = await fx.call(owner.token, 'GET', `/agents/${off}/proactive`);
      assert.equal(get.json['hasScheduling'], true);
    });

    await t.test('horario silencioso: se programa antes, nunca dentro (organización en UTC: zona del calendario)', async () => {
      const quietAgent = await makeAgent('Con horario');
      await setConfig(quietAgent, section, QUIET);
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(Date.now() + 5 * 24 * HOUR));
      const start = localTimeToUTC(day, '08:30', TZ);
      const c = await conv('whatsapp', { agent: quietAgent });
      const a = await createAppointment(org, { calendarId: calendar, contactId: c.contact, conversationId: c.id, agentId: quietAgent, title: 'x', startTime: start.toISOString(), endTime: new Date(start.getTime() + HOUR / 60).toISOString() });
      const at = (await rows(a.id)).map((r) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(new Date(r.scheduled_for)));
      assert.deepEqual(at, ['08:30', '19:59']);
      // Si el job llega dentro del horario silencioso, no se envía
      const now = localTimeToUTC(new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(start.getTime() - 24 * HOUR)), '20:10', TZ);
      const row = (await rows(a.id))[1]!;
      assert.equal(await svc.runAppointmentReminder(row.id, { ...deps, now: () => now }), 'skipped:quiet_hours');
    });

    await t.test('WhatsApp en ventana: texto con botones, marca, uso, y no repite', async () => {
      reset();
      const c = await conv();
      const a = await book(c);
      const { redis } = await import('../config/redis');
      const usageOf = async () => (await redis.keys(`usage:${org}:*`)).sort();
      assert.equal(await run(a.id), 'sent');
      assert.equal(sent.length, 1);
      assert.match(sent[0]!.text, /^Hola Laura, te recordamos tu cita de limpieza dental (?:el|mañana) .* \(hora de Colombia\)\. ¿Nos confirmas tu asistencia\?$/);
      assert.deepEqual(sent[0]!.buttons, ['Confirmo', 'Necesito cambiarla']);
      const row = (await rows(a.id))[0]!;
      assert.deepEqual([row.status, row.channel, row.kind, row.sent_count], ['sent', 'whatsapp', 'text', 1]);
      const msg = (await q<{ role: string; metadata: Record<string, unknown>; external_id: string }>('SELECT role, metadata, external_id FROM messages WHERE id = $1', [row.message_id])).rows[0]!;
      assert.equal(msg.role, 'assistant');
      assert.equal((msg.metadata['appointmentReminder'] as { appointmentId: string }).appointmentId, a.id);
      assert.ok(msg.external_id.startsWith('wamid.T104'));
      assert.ok((await usageOf()).length > 0, 'cuenta en el uso del plan');
      // Idempotencia: el job repetido y la re-sincronización no vuelven a enviar
      assert.equal(await svc.runAppointmentReminder(row.id, deps), 'not_found');
      await svc.syncAppointmentReminders(a.id);
      assert.equal((await rows(a.id))[0]!.status, 'sent');
      // Se cortó después de guardar el mensaje: se cierra sin repetir
      await q(`UPDATE appointment_reminders SET status = 'scheduled', decided_at = NOW() - interval '20 minutes' WHERE id = $1`, [row.id]);
      assert.equal(await svc.runAppointmentReminder(row.id, deps), 'sent');
      assert.equal(sent.length, 1);
      // No cuenta para el seguimiento ni lo dispara
      assert.equal(Number((await q<{ n: string }>('SELECT COUNT(*) AS n FROM agent_followups WHERE conversation_id = $1', [c.id])).rows[0]!.n), 0);
      assert.equal((await goalReachedFor(c.id))?.kind, 'appointment');
      assert.ok((await getAppointment(org, a.id))!.client_reminder_sent_at);
    });

    await t.test('dos ejecuciones a la vez: un solo envío', async () => {
      reset();
      const a = await book(await conv());
      const row = (await rows(a.id))[0]!;
      await q(`UPDATE appointment_reminders SET scheduled_for = NOW() WHERE id = $1`, [row.id]);
      const r = await Promise.all([svc.runAppointmentReminder(row.id, deps), svc.runAppointmentReminder(row.id, deps)]);
      assert.deepEqual(r.sort(), ['not_found', 'sent']);
      assert.equal(sent.length, 1);
    });

    await t.test('fuera de ventana: plantilla de Utilidad, o se omite con aviso al dueño', async () => {
      reset();
      const c = await conv('whatsapp', { hoursAgo: 30 });
      assert.equal(await run((await book(c)).id), 'skipped:no_template');
      const notice = await q<{ message: string }>(`SELECT message FROM notifications WHERE user_id = $1 AND type = 'proactive_followup' AND data->>'reason' = 'no_template'`, [owner.id]);
      assert.equal(notice.rows.length, 1);

      const v = WHATSAPP_SUGGESTED_TEMPLATES.find((x) => x.key === 'appointment_confirm')!.es;
      const draft = { name: v.name, language: 'es', category: 'UTILITY', body: v.body, examples: v.examples, buttons: v.buttons };
      const tpl = (
        await q<{ id: string }>(
          `INSERT INTO whatsapp_templates (organization_id, waba_id, meta_template_id, name, language, category, status, parameter_format, components, body_text, params, source)
           VALUES ($1, $2, $3, $4, 'es', 'UTILITY', 'APPROVED', 'NAMED', $5::jsonb, $6, $7::jsonb, 'gensmart') RETURNING id`,
          [org, WABA, `m-${WABA}`, v.name, JSON.stringify(buildCreatePayload(draft)['components']), v.body, JSON.stringify(Object.entries(v.examples).map(([name, example]) => ({ name, example })))]
        )
      ).rows[0]!.id;
      await setConfig(agent, { ...section, template_id: tpl });
      const { isWhatsAppFakeSend } = await import('./whatsapp.service');
      assert.ok(isWhatsAppFakeSend(), 'WHATSAPP_FAKE_SEND: nunca se llama a Meta en esta prueba');
      const a = await book(c);
      assert.equal(await run(a.id), 'sent');
      assert.equal(templates.length, 1);
      assert.equal((await rows(a.id))[0]!.kind, 'template');
      const msg = (await q<{ content: string; metadata: Record<string, unknown> }>('SELECT content, metadata FROM messages WHERE id = $1', [(await rows(a.id))[0]!.message_id])).rows[0]!;
      assert.match(msg.content, /^Hola Laura, te recordamos tu cita de limpieza dental el .+ a las .+ en .+\. ¿Nos confirmas tu asistencia\?$/);
      assert.ok(msg.metadata['appointmentReminder'] && msg.metadata['template'] && !msg.metadata['proactive']);

      await q(`UPDATE whatsapp_templates SET category = 'MARKETING' WHERE id = $1`, [tpl]);
      assert.equal(await run((await book(c)).id), 'skipped:template_not_approved');
      await setConfig(agent, section);
      assert.equal(sent.length, 0);
    });

    await t.test('otros canales: Telegram y correo siempre, Instagram y Messenger en ventana, web nunca', async () => {
      reset();
      await q(`UPDATE organizations SET plan = 'enterprise' WHERE id = $1`, [org]);
      for (const [channel, hoursAgo, want] of [
        ['telegram', 90, 'sent'], ['email', 90, 'sent'], ['instagram', 2, 'sent'], ['facebook', 2, 'sent'],
        ['instagram', 30, 'skipped:window_closed'], ['facebook', 30, 'skipped:window_closed'], ['web', 1, 'skipped:web'],
      ] as const) {
        assert.equal(await run((await book(await conv(channel, { hoursAgo }))).id), want, `${channel} ${hoursAgo}`);
      }
      assert.equal(sent.length, 4);
      assert.ok(sent.every((s) => s.buttons.length === 0 && /Responde «Confirmo» o «Necesito cambiarla»\.$/.test(s.text)));
      await q(`UPDATE organizations SET plan = 'pro' WHERE id = $1`, [org]);
    });

    await t.test('antes de enviar se revisa todo otra vez', async () => {
      reset();
      const c = await conv();
      const a = await book(c);
      setProactiveGlobalForTests(false);
      assert.equal(await run(a.id), 'skipped:global_off');
      setProactiveGlobalForTests(true);

      const plan = await book(c);
      await q(`UPDATE organizations SET plan = 'starter' WHERE id = $1`, [org]);
      assert.equal(await run(plan.id), 'skipped:plan');
      await q(`UPDATE organizations SET plan = 'pro' WHERE id = $1`, [org]);

      // Cancelada directo en la base, sin pasar por el servicio
      const cancelled = await book(c);
      await q(`UPDATE appointments SET status = 'cancelled' WHERE id = $1`, [cancelled.id]);
      assert.equal(await run(cancelled.id), 'cancelled');

      const disabled = await book(c);
      await setConfig(agent, { ...section, remind: false });
      assert.equal(await run(disabled.id), 'skipped:disabled');
      await setConfig(agent, section);

      const late = await book(c);
      const lateRow = (await rows(late.id))[0]!;
      await q(`UPDATE appointment_reminders SET scheduled_for = NOW() - interval '13 hours' WHERE id = $1`, [lateRow.id]);
      assert.equal(await svc.runAppointmentReminder(lateRow.id, deps), 'skipped:late');

      const nobody = await book(null);
      assert.deepEqual(await states(nobody.id), [], 'sin contacto no hay a quién escribir');

      const out = await book(c);
      await q('UPDATE contacts SET proactive_opted_out_at = NOW() WHERE id = $1', [c.contact]);
      assert.equal(await run(out.id), 'skipped:opted_out');
      assert.equal(sent.length, 0);

      failSend = true;
      const failed = await book(await conv());
      assert.equal(await run(failed.id), 'failed');
      failSend = false;
    });

    await t.test('cita del panel sin conversación: usa la del contacto con el agente', async () => {
      reset();
      const c = await conv();
      const a = await book({ id: c.id, contact: c.contact }, 72, { conversationId: null, title: 'Control anual', service: null });
      assert.equal(await run(a.id), 'sent');
      assert.equal(sent[0]!.conv, c.id);
      assert.match(sent[0]!.text, /tu cita de control anual el/);
      const alone = await book({ id: '', contact: await newContact() }, 72, { conversationId: null });
      assert.equal(await run(alone.id), 'skipped:no_channel');
    });

    await t.test('"Confirmo" marca la cita; ya confirmada, el de 2 h no vuelve a preguntar', async () => {
      reset();
      const c = await conv();
      const other = await conv();
      const a = await book(c);
      assert.equal(await replies.registerReminderReply(c.id, 'Confirmo'), null, 'sin recordatorio enviado no se confirma nada');
      await run(a.id);
      assert.equal(await replies.registerReminderReply(other.id, 'Confirmo'), null, 'otra persona no la confirma');
      const r = await replies.registerReminderReply(c.id, 'Sí');
      assert.deepEqual([r?.kind, r?.pure, r?.appointmentId, r?.language], ['confirm', true, a.id, 'es']);
      const saved = (await getAppointment(org, a.id))!;
      assert.ok(saved.confirmed_at);
      assert.equal(saved.status, 'scheduled');
      assert.equal(await run(a.id, 2), 'sent');
      assert.deepEqual(sent.at(-1)!.buttons, []);
      assert.match(sent.at(-1)!.text, /¡Te esperamos!$/);
      // Con otra hora, hay que confirmar de nuevo y se vuelve a recordar
      const start = new Date(a.start_time).getTime() + 200 * HOUR;
      await updateAppointment(org, a.id, { startTime: new Date(start).toISOString(), endTime: new Date(start + HOUR / 2).toISOString() });
      const after = (await getAppointment(org, a.id))!;
      assert.equal(after.confirmed_at, null);
      assert.equal(after.client_reminder_sent_at, null);
      assert.deepEqual(await states(a.id), ['24:scheduled', '2:scheduled']);
    });

    await t.test('el botón confirma la cita de SU recordatorio; "sí" suelto, solo si el recordatorio es lo último', async () => {
      const c = await conv();
      const first = await book(c);
      const second = await book(c);
      await run(first.id);
      await run(second.id);
      const wamidOf = async (a: string) => (await q<{ external_id: string }>('SELECT m.external_id FROM appointment_reminders r JOIN messages m ON m.id = r.message_id WHERE r.appointment_id = $1', [a])).rows[0]!.external_id;
      assert.equal((await replies.registerReminderReply(c.id, 'Confirmo', await wamidOf(first.id)))?.appointmentId, first.id);
      assert.equal((await getAppointment(org, second.id))!.confirmed_at, null);
      await q(`INSERT INTO messages (conversation_id, role, content) VALUES ($1, 'assistant', '¿Quieres que te envíe la dirección?')`, [c.id]);
      assert.equal(await replies.registerReminderReply(c.id, 'sí'), null);
      // El botón de una cita ya cancelada no confirma la otra
      await cancelAppointment(org, first.id);
      assert.equal(await replies.registerReminderReply(c.id, 'Confirmo', await wamidOf(first.id)), null);
      // Pasadas 24 h, un "Confirmo" escrito ya no cuenta
      await q(`UPDATE appointment_reminders SET sent_at = NOW() - interval '25 hours' WHERE appointment_id = $1`, [second.id]);
      assert.equal(await replies.registerReminderReply(c.id, 'Confirmo'), null);
    });

    await t.test('worker: "Confirmo" responde la línea fija sin IA y no programa seguimiento', async () => {
      const { processMessageForTests } = await import('../workers/message.worker');
      const { redis } = await import('../config/redis');
      const c = await conv('telegram');
      const a = await book(c);
      await run(a.id);
      await redis.rpush(`buffer:${c.id}`, JSON.stringify({ type: 'text', content: 'Confirmo', receivedAt: Date.now() }));
      await processMessageForTests({ data: { conversationId: c.id, agentId: agent, organizationId: org } } as Parameters<typeof processMessageForTests>[0]);
      const last = (await q<{ role: string; content: string; metadata: Record<string, unknown> }>('SELECT role, content, metadata FROM messages WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 2', [c.id])).rows;
      assert.deepEqual(last.map((m) => [m.role, m.content]), [['assistant', '¡Perfecto, te esperamos!'], ['user', 'Confirmo']]);
      assert.equal(last[0]!.metadata['model'], undefined, 'sin modelo: no pasó por la IA');
      assert.ok((await getAppointment(org, a.id))!.confirmed_at);
      // Con una persona atendiendo se guarda la confirmación, sin contestar
      const h = await conv('telegram');
      const b = await book(h);
      await run(b.id);
      await q(`UPDATE conversations SET status = 'human_takeover' WHERE id = $1`, [h.id]);
      await redis.rpush(`buffer:${h.id}`, JSON.stringify({ type: 'text', content: 'Confirmo', receivedAt: Date.now() }));
      await processMessageForTests({ data: { conversationId: h.id, agentId: agent, organizationId: org } } as Parameters<typeof processMessageForTests>[0]);
      assert.ok((await getAppointment(org, b.id))!.confirmed_at);
      assert.equal((await q<{ role: string }>('SELECT role FROM messages WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 1', [h.id])).rows[0]!.role, 'user');
    });

    await t.test('"Necesito cambiarla": el agente mueve la misma cita a un horario real, y solo la de ese cliente', async () => {
      const c = await conv();
      const a = await book(c);
      await run(a.id);
      const reply = await replies.registerReminderReply(c.id, 'Necesito cambiarla');
      assert.equal(reply?.kind, 'change');
      const turn = (conversationId: string, over: Partial<Parameters<typeof replies.appointmentTurn>[0]> = {}) =>
        replies.appointmentTurn({ organizationId: org, agentId: agent, conversationId, calendarIds: [calendar], planAllows: true, reply, ...over });
      const ctx = await turn(c.id);
      assert.equal(ctx?.canReschedule, true);
      assert.ok(ctx!.note.includes(a.id) && /offer 2 times/.test(ctx!.note));
      assert.equal(await turn(c.id, { planAllows: false }), null);
      const count = async () => Number((await q<{ n: string }>('SELECT COUNT(*) AS n FROM appointments WHERE organization_id = $1', [org])).rows[0]!.n);
      const before = await count();

      const date = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(Date.now() + 30 * 24 * HOUR));
      const time = (await getAvailableSlots(org, calendar, date))[3]!.start;
      const move = (conversationId: string, args: Record<string, unknown>) => replies.executeReschedule({ organizationId: org, conversationId, calendarIds: [calendar], args });
      const stranger = await conv();
      assert.match(await move(stranger.id, { appointment_id: a.id, date, time }), /not one of this customer's/);
      assert.match(await move(c.id, { appointment_id: a.id, date, time: '23:47' }), /not available/);
      assert.match(await move(c.id, { appointment_id: a.id, date: 'mañana', time }), /Please provide/);
      assert.equal(new Date((await getAppointment(org, a.id))!.start_time).getTime(), new Date(a.start_time).getTime(), 'nada cambió');

      assert.match(await move(c.id, { appointment_id: a.id, date, time }), /^Appointment moved to/);
      const moved = (await getAppointment(org, a.id))!;
      assert.equal(new Date(moved.start_time).toISOString(), localTimeToUTC(date, time, TZ).toISOString());
      assert.equal(moved.status, 'scheduled');
      assert.equal(await count(), before, 'no duplica');
      assert.deepEqual(await states(a.id), ['24:scheduled', '2:scheduled'], 'los recordatorios siguen a la cita');
      // La hora ya tomada no se da dos veces
      const c2 = await conv();
      const b = await book(c2);
      assert.match(await move(c2.id, { appointment_id: b.id, date, time }), /not available/);
      // Con la sección apagada, el agente no recibe nada nuevo
      await setConfig(agent, null);
      assert.equal(await turn(c.id), null);
      await setConfig(agent, section);
    });

    await t.test('el negocio cancela: oferta con 2 horarios reales en días distintos, una sola vez', async () => {
      reset();
      const c = await conv();
      const a = await book(c);
      await cancelAppointment(org, a.id);
      assert.deepEqual(await replies.offerReschedule(org, a.id, deps), { status: 'sent' });
      assert.match(sent[0]!.text, /^Hola Laura, lo sentimos: tuvimos que cancelar tu cita de limpieza dental del .+ ¿Te sirve (?:hoy|mañana .+|el .+) a las .+ o (?:mañana .+|el .+) a las .+\?$/);
      const offer = (await q<{ o: { slots: string[] } }>(`SELECT metadata->'rescheduleOffer' AS o FROM messages WHERE conversation_id = $1 AND metadata ? 'rescheduleOffer'`, [c.id])).rows[0]!.o;
      assert.equal(new Set(offer.slots.map((s) => s.slice(0, 10))).size, 2);
      for (const s of offer.slots) assert.ok((await getAvailableSlots(org, calendar, s.slice(0, 10))).some((x) => x.start === s.slice(-5)), s);
      assert.deepEqual(await replies.offerReschedule(org, a.id, deps), { status: 'off' }, 'no se repite');
      const ctx = await replies.appointmentTurn({ organizationId: org, agentId: agent, conversationId: c.id, calendarIds: [calendar], planAllows: true, reply: null });
      assert.ok(ctx!.note.includes(offer.slots[0]!) && !ctx!.canReschedule);

      // Fuera de la ventana: no se escribe y se avisa al dueño, desde la ruta del panel
      const cold = await conv('whatsapp', { hoursAgo: 40 });
      const b = await book(cold);
      const res = await fx.call(owner.token, 'DELETE', `/appointments/${b.id}`);
      assert.deepEqual(res.json['rescheduleOffer'], { status: 'not_sent', reason: 'window_closed' });
      const notice = await q<{ message: string }>(`SELECT message FROM notifications WHERE user_id = $1 AND data->>'appointmentId' = $2`, [owner.id, b.id]);
      assert.match(notice.rows[0]!.message, /^No pudimos escribirle a Laura Gómez por su cita de limpieza dental del /);
      // También al cambiar el estado a "Cancelada"; cancelarla de nuevo no avisa otra vez
      const d = await book(cold);
      assert.equal(((await fx.call(owner.token, 'PUT', `/appointments/${d.id}`, { status: 'cancelled' })).json['rescheduleOffer'] as { status: string }).status, 'not_sent');
      assert.equal((await fx.call(owner.token, 'PUT', `/appointments/${d.id}`, { status: 'cancelled' })).json['rescheduleOffer'], undefined);
      // Apagada: cancelar no hace nada más
      await setConfig(agent, { ...section, offer_reschedule: false });
      const e = await book(c);
      assert.deepEqual((await fx.call(owner.token, 'DELETE', `/appointments/${e.id}`)).json['rescheduleOffer'], { status: 'off' });
      await setConfig(agent, section);
    });

    await t.test('barrido: ejecuta los vencidos sin job', async () => {
      const a = await book(await conv());
      await q(`UPDATE appointment_reminders SET scheduled_for = NOW() - interval '5 minutes' WHERE appointment_id = $1 AND offset_h = 24`, [a.id]);
      assert.equal(await svc.sweepDueReminders(async () => true, deps), 0);
      assert.ok((await svc.sweepDueReminders(async () => false, deps)) >= 1);
      assert.equal((await rows(a.id))[0]!.status, 'sent');
    });

    await t.test('contadores del agente y de Admin', async () => {
      const r = await fx.call(owner.token, 'GET', `/agents/${agent}/proactive/metrics`);
      const m = r.json['appointments'] as Awaited<ReturnType<typeof svc.appointmentReminderMetrics>>;
      assert.ok(m.sent >= 10 && m.confirmed >= 4, JSON.stringify(m));
      assert.deepEqual([m.changeRequested, m.rescheduled], [1, 1]);
      assert.equal(m.skipped.byReason['window_closed'], 2);
      assert.equal(m.skipped.byReason['web'], 1);
      const all = (await getAdminProactive()).reminders;
      assert.ok(all.sent >= m.sent && all.confirmed >= m.confirmed);
      const { appointmentReminderMetrics } = svc;
      const quiet = await conv();
      const a = await book(quiet);
      await run(a.id);
      const before = (await appointmentReminderMetrics(agent)).noReply;
      await q(`UPDATE appointment_reminders SET sent_at = NOW() - interval '30 hours' WHERE appointment_id = $1`, [a.id]);
      assert.equal((await appointmentReminderMetrics(agent)).noReply, before + 1);
    });
  } finally {
    svc.setReminderQueueForTests(null);
    setFollowupQueueForTests(null);
    setProactiveGlobalForTests(null);
    await q(`DELETE FROM whatsapp_templates WHERE waba_id = $1`, [`waba-104-${process.pid}`]);
    await fx.cleanup();
  }
});
