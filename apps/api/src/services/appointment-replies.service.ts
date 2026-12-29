/**
 * web-104: lo que pasa después del recordatorio.
 * - "Confirmo": determinista, antes del agente (`registerReminderReply`). La cita queda confirmada aunque el
 *   agente esté en pausa o una persona tenga la conversación.
 * - "Necesito cambiarla": lo sigue el agente, con una nota de sus citas y la herramienta
 *   `reschedule_appointment`, que mueve la misma cita y se valida aquí.
 * - El negocio cancela desde el panel: oferta de dos horarios reales, sin IA (`offerReschedule`).
 */
import { appointmentsActive, limitsForAgent, normalizeProactiveConfig } from '@gensmart/shared';
import { query } from '../config/database';
import { AppError } from '../middleware/errorHandler';
import type { ToolDefinition } from './llm.service';
import { getAvailableSlots, localTimeToUTC } from './calendar.service';
import { updateAppointment } from './appointment.service';
import { firstNameOf, isProactiveFollowupsEnabled, orgDecisionLanguage, shiftOutOfQuietHours } from './proactive-followup.service';
import {
  appointmentGate,
  appointmentTarget,
  canSendFreeText,
  defaultReminderDeps,
  loadAppointmentContext,
  notifyAdmins,
  offerJobId,
  planAllowsAppointments,
  quietTimezone,
  reminderQueueDeps,
  samePersonSql,
  sendAppointmentText,
  type AppointmentContext,
  type ReminderTarget,
  type ReminderDeps,
} from './appointment-reminder.service';
import {
  appointmentDayLabel,
  appointmentTimeLabel,
  reminderReplyIntent,
  appointmentServiceLabel,
  rescheduleOfferText,
  type ReminderLanguage,
} from './appointment-reminder-text';
import { withOrgOf } from './org-lookup.service';

const HOUR_MS = 3_600_000;

// ── Respuesta al recordatorio ────────────────────────────────────────────────

export interface ReminderReply {
  kind: 'confirm' | 'change';
  /** Basta la línea fija: el mensaje no dice nada más. */
  pure: boolean;
  appointmentId: string;
  language: ReminderLanguage;
}

/**
 * El cliente respondió a un recordatorio: marca la cita (confirmada, o pidió cambiarla) y dice qué hacer. Solo
 * mira recordatorios enviados a esta misma persona en las últimas 24 h; con `replyTo` (el botón que pulsó), el de
 * ese mensaje. null = no es una respuesta a un recordatorio. Nunca lanza.
 */
export async function registerReminderReply(conversationId: string, text: string, replyTo: string | null = null): Promise<ReminderReply | null> {
  const intent = reminderReplyIntent(text);
  if (!intent) return null;
  try {
    // Pulsó el botón de un recordatorio concreto: solo vale para esa cita y esa hora
    const tapped = replyTo
      ? (
          await query<{ appointment_id: string | null; start: string | null }>(
            `SELECT m.metadata->'appointmentReminder'->>'appointmentId' AS appointment_id, m.metadata->'appointmentReminder'->>'startTime' AS start
             FROM conversations c JOIN conversations rc ON ${samePersonSql('rc', 'c')} JOIN messages m ON m.conversation_id = rc.id
             WHERE c.id = $1 AND m.external_id = $2 AND m.metadata ? 'appointmentReminder' LIMIT 1`,
            [conversationId, replyTo]
          )
        ).rows[0] ?? null
      : null;
    const found = await query<{ id: string; appointment_id: string; organization_id: string; agent_id: string; reminder_last: boolean | null }>(
      `SELECT r.id, r.appointment_id, r.organization_id, r.agent_id,
              (SELECT m.metadata ? 'appointmentReminder' FROM messages m JOIN conversations o ON o.id = m.conversation_id
               WHERE ${samePersonSql('o', 'c')} AND m.role IN ('assistant', 'human') ORDER BY m.created_at DESC LIMIT 1) AS reminder_last
       FROM conversations c
       JOIN conversations rc ON ${samePersonSql('rc', 'c')}
       JOIN appointment_reminders r ON r.conversation_id = rc.id
       JOIN appointments ap ON ap.id = r.appointment_id
       WHERE c.id = $1 AND r.status = 'sent' AND ap.start_time = r.appointment_start AND ap.start_time > NOW()
         AND ap.status = 'scheduled' AND ap.contact_id = c.contact_id
         AND CASE WHEN $2::uuid IS NULL THEN r.sent_at > NOW() - INTERVAL '24 hours'
                  ELSE r.appointment_id = $2::uuid AND ap.start_time = $3::timestamptz END
       ORDER BY r.sent_at DESC LIMIT 1`,
      [conversationId, tapped?.appointment_id ?? null, tapped?.start ?? null]
    );
    const row = found.rows[0];
    if (!row || (intent.needsReminderLast && !tapped && !row.reminder_last)) return null;
    if (intent.kind === 'confirm') {
      await query(`UPDATE appointments SET confirmed_at = COALESCE(confirmed_at, NOW()), updated_at = NOW() WHERE id = $1 AND status = 'scheduled'`, [row.appointment_id]);
      await query('UPDATE appointment_reminders SET confirmed_at = COALESCE(confirmed_at, NOW()) WHERE id = $1', [row.id]);
    } else {
      // Si ya había confirmado, deja de estarlo
      await query('UPDATE appointments SET confirmed_at = NULL, updated_at = NOW() WHERE id = $1 AND confirmed_at IS NOT NULL', [row.appointment_id]);
      await query('UPDATE appointment_reminders SET change_requested_at = COALESCE(change_requested_at, NOW()) WHERE id = $1', [row.id]);
    }
    return { kind: intent.kind, pure: intent.pure, appointmentId: row.appointment_id, language: await orgDecisionLanguage(row.organization_id, row.agent_id) };
  } catch (err) {
    console.error('[appt-reminder] Reply failed:', (err as Error).message);
    return null;
  }
}

// ── El turno del agente ──────────────────────────────────────────────────────

export const RESCHEDULE_TOOL = 'reschedule_appointment';

export const rescheduleAppointmentToolDef: ToolDefinition = {
  name: RESCHEDULE_TOOL,
  description:
    "Move one of this customer's existing appointments to another date and time. Use it instead of book_appointment when the customer wants to change an appointment they already have. Call check_availability first and only use a time it returned, after the customer picks it.",
  parameters: {
    type: 'object',
    properties: {
      appointment_id: { type: 'string', description: "ID of the appointment to move, exactly as listed in the customer's upcoming appointments" },
      date: { type: 'string', description: 'New date (YYYY-MM-DD)' },
      time: { type: 'string', description: 'New start time (HH:MM, 24-hour)' },
    },
    required: ['appointment_id', 'date', 'time'],
  },
};

interface OwnAppointment {
  id: string;
  calendar_id: string;
  calendar_name: string | null;
  timezone: string;
  start_time: string | Date;
  end_time: string | Date;
  title: string | null;
  confirmed_at: string | null;
}

/**
 * Las citas por delante de la persona de esta conversación, en calendarios del agente: las que agendó aquí y
 * las que se le recordaron aquí. Nunca las de otro contacto, otro número ni otro agente.
 */
async function ownAppointments(organizationId: string, conversationId: string, calendarIds: string[]): Promise<OwnAppointment[]> {
  if (!calendarIds.length) return [];
  const r = await query<OwnAppointment>(
    `SELECT ap.id, ap.calendar_id, cal.name AS calendar_name, COALESCE(cal.timezone, 'UTC') AS timezone, ap.start_time, ap.end_time, ap.title, ap.confirmed_at
     FROM conversations c
     JOIN appointments ap ON ap.organization_id = c.organization_id AND ap.contact_id = c.contact_id
     JOIN calendars cal ON cal.id = ap.calendar_id
     WHERE c.id = $1 AND c.organization_id = $2 AND ap.calendar_id = ANY($3::uuid[])
       AND ap.status = 'scheduled' AND ap.start_time > NOW()
       AND EXISTS (
         SELECT 1 FROM conversations rc WHERE ${samePersonSql('rc', 'c')}
           AND (rc.id = ap.conversation_id OR EXISTS (SELECT 1 FROM appointment_reminders r WHERE r.appointment_id = ap.id AND r.conversation_id = rc.id AND r.sent_count > 0))
       )
     ORDER BY ap.start_time LIMIT 5`,
    [conversationId, organizationId, calendarIds]
  );
  return r.rows;
}

/** Fecha y hora locales como las usan las herramientas de agenda: 2026-12-28 10:00. */
const toolStamp = (at: Date, tz: string): string => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(at)
      .map((x) => [x.type, x.value])
  );
  return `${p['year']}-${p['month']}-${p['day']} (${p['weekday']}) ${p['hour']}:${p['minute']}`;
};

export interface AppointmentTurn {
  /** Nota para el bloque de la conversación (nunca se guarda ni se muestra). */
  note: string;
  /** Hay una cita que mover: se ofrece `reschedule_appointment`. */
  canReschedule: boolean;
}

/**
 * Lo que el agente necesita saber de las citas del cliente. null si la sección "Citas" está apagada, el plan o el
 * interruptor global no lo permiten o no hay nada que decir: así, para los demás agentes no cambia nada. Nunca lanza.
 */
export async function appointmentTurn(input: {
  organizationId: string;
  agentId: string;
  conversationId: string;
  calendarIds: string[];
  planAllows: boolean;
  reply: ReminderReply | null;
}): Promise<AppointmentTurn | null> {
  if (!input.planAllows || !input.calendarIds.length) return null;
  try {
    const agent = await query<{ proactive_config: unknown }>('SELECT proactive_config FROM agents WHERE id = $1', [input.agentId]);
    if (!appointmentsActive(normalizeProactiveConfig(agent.rows[0]?.proactive_config))) return null;
    if (!(await isProactiveFollowupsEnabled())) return null;
    const own = await ownAppointments(input.organizationId, input.conversationId, input.calendarIds);
    const parts: string[] = [];
    if (own.length) {
      parts.push(
        `Upcoming appointments of this customer (dates in the calendar's time zone):\n${own
          .map((a) => {
            const state = a.confirmed_at ? 'confirmed by the customer' : 'not confirmed yet';
            return `- appointment_id: ${a.id} — ${toolStamp(new Date(a.start_time), a.timezone)}, calendar "${a.calendar_name ?? ''}" (calendar_id: ${a.calendar_id}), ${state}`;
          })
          .join('\n')}\nIf the customer wants to change one of them: call check_availability, offer exactly 2 real available times (on different days when possible) and, once they pick one, call ${RESCHEDULE_TOOL} with its appointment_id. Never use book_appointment to change an existing appointment, and never say it was moved unless ${RESCHEDULE_TOOL} succeeded.`
      );
    }
    if (input.reply?.kind === 'confirm') {
      parts.push(`The customer just confirmed they will attend (appointment_id: ${input.reply.appointmentId}). It is already saved: thank them in one short line and answer anything else they asked.`);
    } else if (input.reply?.kind === 'change') {
      parts.push(`The customer just answered the reminder saying they need to change the appointment ${input.reply.appointmentId}. Start now: check availability and offer 2 times.`);
    }
    const untold = await untoldCancellations(input.conversationId, input.calendarIds);
    if (untold) parts.push(untold);
    const offer = await openOffer(input.conversationId);
    if (offer) parts.push(offer);
    return parts.length ? { note: parts.join('\n\n'), canReschedule: own.length > 0 } : null;
  } catch (err) {
    console.error('[appt-reminder] Turn context failed:', (err as Error).message);
    return null;
  }
}

/** Mueve la cita que pidió el cliente. Devuelve el resultado para el modelo (en inglés, como las demás herramientas). */
export async function executeReschedule(input: {
  organizationId: string;
  conversationId: string;
  calendarIds: string[];
  args: Record<string, unknown>;
}): Promise<string> {
  const id = String(input.args['appointment_id'] ?? '').trim();
  const date = String(input.args['date'] ?? '').trim();
  const time = String(input.args['time'] ?? '').trim().padStart(5, '0');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return 'Please provide the new date (YYYY-MM-DD) and time (HH:MM).';

  // El modelo solo propone: la cita tiene que ser de esta persona en esta conversación
  const own = await ownAppointments(input.organizationId, input.conversationId, input.calendarIds);
  const appointment = own.find((a) => a.id === id);
  if (!appointment) return 'That appointment_id is not one of this customer\'s upcoming appointments. Nothing was changed.';

  const start = localTimeToUTC(date, time, appointment.timezone);
  const oldStart = new Date(appointment.start_time);
  if (start.getTime() === oldStart.getTime()) return 'The appointment is already at that date and time. Nothing was changed.';
  const slots = await getAvailableSlots(input.organizationId, appointment.calendar_id, date);
  if (!slots.some((s) => s.start === time)) {
    const free = slots.slice(0, 6).map((s) => s.start).join(', ');
    return `That time is not available. ${free ? `Available on ${date}: ${free}.` : `There are no available times on ${date}.`} The appointment was not changed.`;
  }
  const end = new Date(start.getTime() + (new Date(appointment.end_time).getTime() - oldStart.getTime()));
  try {
    const moved = await updateAppointment(input.organizationId, id, { startTime: start.toISOString(), endTime: end.toISOString() });
    if (!moved) return 'The appointment no longer exists. Nothing was changed.';
  } catch (err) {
    if (err instanceof AppError && err.code === 'SLOT_TAKEN') return 'That time was just taken. Nothing was changed: call check_availability again and offer another time.';
    console.error('[appt-reminder] Reschedule failed:', (err as Error).message);
    return 'The appointment could not be changed right now. Nothing was changed.';
  }
  // Métrica "Reagendadas": en el último recordatorio que recibió por esta cita
  await query(
    `UPDATE appointment_reminders SET rescheduled_at = NOW()
     WHERE id = (SELECT id FROM appointment_reminders WHERE appointment_id = $1 ORDER BY sent_at DESC NULLS LAST, offset_h LIMIT 1)`,
    [id]
  ).catch((err: unknown) => console.error('[appt-reminder] Reschedule metric failed:', (err as Error).message));
  return `Appointment moved to ${date} at ${time}. The previous time was released.`;
}

// ── El negocio canceló la cita ───────────────────────────────────────────────

/** Días hacia adelante en los que se buscan horarios. */
const OFFER_SEARCH_DAYS = 21;

/** Los 2 primeros horarios libres, en días distintos si se puede; nunca el que se acaba de cancelar. */
export async function offerSlots(organizationId: string, calendarId: string, tz: string, cancelled: { start: Date; end: Date }, now: Date): Promise<Date[]> {
  const sameDay: Date[] = [];
  let first: Date | null = null;
  for (let i = 0; i < OFFER_SEARCH_DAYS; i++) {
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(now.getTime() + i * 24 * HOUR_MS));
    const free = (await getAvailableSlots(organizationId, calendarId, date))
      .map((s) => ({ start: localTimeToUTC(date, s.start, tz), end: localTimeToUTC(date, s.end, tz) }))
      .filter((s) => s.start.getTime() > now.getTime() + HOUR_MS && !(s.start < cancelled.end && s.end > cancelled.start))
      .map((s) => s.start);
    if (!free.length) continue;
    if (first) return [first, free[0]!];
    first = free[0]!;
    sameDay.push(...free.slice(1, 2));
  }
  return first ? [first, ...sameDay] : [];
}

export type OfferOutcome =
  | { status: 'sent' }
  /** web-104b: horario silencioso; sale a esta hora. */
  | { status: 'scheduled'; at: string }
  /** No se le pudo escribir: el dueño recibe el aviso para contactarlo. */
  | { status: 'not_sent'; reason: string }
  /** El cliente ya escribió o tiene otra cita: no hace falta. */
  | { status: 'cancelled' }
  /** La función está apagada, la cita ya pasó o ya se le había ofrecido. */
  | { status: 'off' };

type OfferContext = AppointmentContext & { agent_id: string; calendar_id: string };

/** La oferta aplica: cita cancelada, con la función activa en el agente, el plan y la plataforma. */
async function offerApplies(c: AppointmentContext | null): Promise<OfferContext | null> {
  if (!c || c.status !== 'cancelled' || !c.agent_id || !c.calendar_id || !c.has_scheduling) return null;
  if (!normalizeProactiveConfig(c.proactive_config).appointments?.offer_reschedule) return null;
  if (!planAllowsAppointments(c) || !(await isProactiveFollowupsEnabled())) return null;
  return { ...c, agent_id: c.agent_id, calendar_id: c.calendar_id };
}

/**
 * El negocio canceló una cita desde el panel: le escribe al cliente con dos horarios reales. Solo texto libre
 * (dentro de la ventana del canal): no hay plantilla para esto. En el horario silencioso espera a que termine
 * (web-104b). Nunca lanza.
 */
export async function offerReschedule(organizationId: string, appointmentId: string, deps: ReminderDeps = defaultReminderDeps): Promise<OfferOutcome> {
  try {
    const c = await offerApplies(await loadAppointmentContext(appointmentId));
    if (!c || c.organization_id !== organizationId || new Date(c.start_time).getTime() <= deps.now().getTime()) return { status: 'off' };
    // Una sola oferta por cancelación, aunque la petición se repita
    const claimed = await query<{ id: string }>(
      `UPDATE appointments SET reschedule_offered_at = NOW() WHERE id = $1 AND status = 'cancelled' AND reschedule_offered_at IS NULL RETURNING id`,
      [c.id]
    );
    if (!claimed.rows[0]) return { status: 'off' };
    return await deliverOffer(c, deps);
  } catch (err) {
    console.error('[appt-reminder] Reschedule offer failed:', (err as Error).message);
    return { status: 'not_sent', reason: 'error' };
  }
}

/** web-104b: terminó el horario silencioso. Reclama la oferta (una sola ejecución) y revisa todo otra vez. */
async function runPendingOfferInOrg(appointmentId: string, deps: ReminderDeps): Promise<OfferOutcome> {
  const claimed = await query<{ offered_at: string | Date | null }>(
    `UPDATE appointments SET reschedule_offer_due_at = NULL
     WHERE id = $1 AND reschedule_offer_due_at <= $2::timestamptz + INTERVAL '1 minute' RETURNING reschedule_offered_at AS offered_at`,
    [appointmentId, deps.now().toISOString()]
  );
  const offeredAt = claimed.rows[0]?.offered_at;
  if (!offeredAt) return { status: 'off' };
  const loaded = await loadAppointmentContext(appointmentId);
  try {
    const c = await offerApplies(loaded);
    if (!c) return { status: 'off' };
    // Lo que hizo el cliente desde la cancelación, por cualquiera de sus conversaciones con el agente
    const since = await query<{ wrote: boolean; answered: boolean; booked: boolean }>(
      `WITH msgs AS (
         SELECT m.role, m.created_at FROM messages m JOIN conversations c ON c.id = m.conversation_id
         WHERE c.organization_id = $1 AND c.contact_id = $2 AND c.agent_id = $3 AND m.created_at > $4
       )
       SELECT EXISTS (SELECT 1 FROM msgs WHERE role = 'user') AS wrote,
              EXISTS (SELECT 1 FROM msgs WHERE role IN ('assistant', 'human') AND created_at > (SELECT MIN(created_at) FROM msgs WHERE role = 'user')) AS answered,
              EXISTS (SELECT 1 FROM appointments ap WHERE ap.organization_id = $1 AND ap.contact_id = $2 AND ap.id <> $5
                        AND ap.status = 'scheduled' AND ap.start_time > NOW() AND ap.created_at > $4) AS booked`,
      [c.organization_id, c.contact_id, c.agent_id, new Date(offeredAt).toISOString(), c.id]
    );
    const s = since.rows[0]!;
    if (s.booked || s.wrote) {
      // Escribió y nadie le respondió: puede que todavía no sepa que se canceló
      if (!s.booked && !s.answered) await notifyCancelledCustomer(c, 'customer_waiting');
      return { status: 'cancelled' };
    }
    return await deliverOffer(c, deps);
  } catch (err) {
    console.error('[appt-reminder] Pending offer failed:', (err as Error).message);
    if (loaded) await notifyCancelledCustomer(loaded, 'error');
    return { status: 'not_sent', reason: 'error' };
  }
}

/** web-111: el barrido ve todas las organizaciones; lo que ejecuta, solo la suya. */
export function runPendingOffer(appointmentId: string, deps: ReminderDeps = defaultReminderDeps): Promise<OfferOutcome> {
  return withOrgOf('appointment', appointmentId, () => runPendingOfferInOrg(appointmentId, deps));
}

/** Ofertas vencidas sin job (por ejemplo tras un reinicio de Redis). */
export async function sweepDueOffers(hasJob: (jobId: string) => Promise<boolean>, deps: ReminderDeps = defaultReminderDeps, limit = 100): Promise<number> {
  const due = await query<{ id: string }>(
    `SELECT id FROM appointments WHERE reschedule_offer_due_at <= NOW() - INTERVAL '2 minutes' ORDER BY reschedule_offer_due_at LIMIT $1`,
    [limit]
  );
  let ran = 0;
  for (const { id } of due.rows) {
    if (await hasJob(offerJobId(id))) continue;
    await runPendingOffer(id, deps).catch((err: unknown) => console.error('[appt-reminder] Offer sweep failed:', (err as Error).message));
    ran += 1;
  }
  return ran;
}

/** Con la cita cancelada, ¿se le puede escribir al cliente por su canal? `due`: cuándo saldría (después del horario silencioso). */
async function offerTarget(c: OfferContext, now: Date): Promise<{ ok: true; conv: ReminderTarget; due: Date } | { ok: false; reason: string }> {
  const no = (reason: string) => ({ ok: false as const, reason });
  const start = new Date(c.start_time);
  if (start.getTime() <= now.getTime()) return no('past');
  if (!c.contact_id) return no('no_contact');
  if (c.opted_out_at) return no('opted_out');
  if (c.agent_status === 'draft') return no('agent_unpublished');
  const target = await appointmentTarget(c);
  if (!target.ok) return no(target.reason);
  const conv = target.conv;
  if (!limitsForAgent(c.plan, c).channels.includes(conv.channel)) return no('channel');
  if (!canSendFreeText(conv.channel, conv.lastCustomerAt, now)) return no('window_closed');
  if (conv.channel === 'whatsapp' && !c.whatsapp_config?.['connected']) return no('whatsapp_not_connected');
  const due = shiftOutOfQuietHours(now, await quietTimezone(c), normalizeProactiveConfig(c.proactive_config).quiet_hours);
  // La cita era antes de que termine el silencio: el cliente iría sin saberlo. Se avisa al dueño ya
  if (due.getTime() > now.getTime() && due.getTime() >= start.getTime()) return no('quiet_hours');
  return { ok: true, conv, due };
}

/** web-105: si se cancela esta cita ahora, ¿se le escribirá al cliente? Para la confirmación de la Agenda. */
export async function willOfferReschedule(organizationId: string, appointmentId: string, now = new Date()): Promise<boolean> {
  const loaded = await loadAppointmentContext(appointmentId);
  if (!loaded || loaded.organization_id !== organizationId || loaded.status === 'cancelled') return false;
  const c = await offerApplies({ ...loaded, status: 'cancelled' });
  return !!c && (await offerTarget(c, now)).ok;
}

/** Envía la oferta, la deja para el final del horario silencioso o le avisa al dueño. */
async function deliverOffer(c: OfferContext, deps: ReminderDeps): Promise<OfferOutcome> {
  const now = deps.now();
  const start = new Date(c.start_time);
  const notSent = async (reason: string): Promise<OfferOutcome> => {
    await notifyCancelledCustomer(c, reason);
    return { status: 'not_sent', reason };
  };
  const target = await offerTarget(c, now);
  if (!target.ok) return notSent(target.reason);
  const { conv, due } = target;
  if (due.getTime() > now.getTime()) {
    await query(`UPDATE appointments SET reschedule_offer_due_at = $2 WHERE id = $1 AND status = 'cancelled'`, [c.id, due.toISOString()]);
    await (await reminderQueueDeps()).add(offerJobId(c.id), c.id, due.getTime() - now.getTime(), 'offer');
    return { status: 'scheduled', at: due.toISOString() };
  }
  const gate = await appointmentGate(c);
  if (!gate.ok) return notSent(gate.reason);

  const tz = c.calendar_timezone;
  const slots = await offerSlots(c.organization_id, c.calendar_id, tz, { start, end: new Date(c.end_time) }, now);
  const language = await orgDecisionLanguage(c.organization_id, c.agent_id);
  const service = appointmentServiceLabel(c);
  const text = rescheduleOfferText({ firstName: firstNameOf(c.contact_name), service, location: c.location, start, tz, language, now }, slots);
  const metadata = {
    rescheduleOffer: { appointmentId: c.id, calendarId: c.calendar_id, slots: slots.map((s) => toolStamp(s, tz)), ...(service ? { service } : {}) },
  };
  const sent = await sendAppointmentText(c, conv, text, metadata, gate.byoCovered, deps);
  if (sent.outcome && !sent.outcome.ok) return notSent('send_failed');
  return { status: 'sent' };
}

/** web-104b: citas que el negocio canceló en horario silencioso y el cliente todavía no sabe. */
async function untoldCancellations(conversationId: string, calendarIds: string[]): Promise<string | null> {
  const r = await query<{
    start_time: string | Date;
    timezone: string;
    calendar_id: string;
    calendar_name: string | null;
    service: string | null;
    service_label: string | null;
    title: string | null;
    contact_name: string | null;
  }>(
    `SELECT ap.start_time, COALESCE(cal.timezone, 'UTC') AS timezone, ap.calendar_id, cal.name AS calendar_name, ap.service, cal.service_label, ap.title,
            (SELECT ct.name FROM contacts ct WHERE ct.id = ap.contact_id) AS contact_name
     FROM conversations c JOIN appointments ap ON ap.organization_id = c.organization_id AND ap.contact_id = c.contact_id
     JOIN calendars cal ON cal.id = ap.calendar_id
     WHERE c.id = $1 AND ap.status = 'cancelled' AND ap.reschedule_offer_due_at IS NOT NULL AND ap.calendar_id = ANY($2::uuid[])
       AND (ap.conversation_id IS NULL OR EXISTS (SELECT 1 FROM conversations rc WHERE rc.id = ap.conversation_id AND ${samePersonSql('rc', 'c')}))
     ORDER BY ap.start_time LIMIT 3`,
    [conversationId, calendarIds]
  );
  if (!r.rows.length) return null;
  const list = r.rows.map((a) => `${toolStamp(new Date(a.start_time), a.timezone)}, calendar "${a.calendar_name ?? ''}" (calendar_id: ${a.calendar_id})${serviceNote(appointmentServiceLabel(a))}`).join('; ');
  return `The business just cancelled this customer's appointment on ${list}. The customer has not been told yet: unless you already said it in this conversation, tell them now, apologize briefly, call check_availability and offer exactly 2 real available times. If they accept one, book it with book_appointment.`;
}

/** Para que la cita nueva conserve el servicio. */
const serviceNote = (service: string | null | undefined): string => (service ? `, service: "${service.replace(/"/g, "'")}"` : '');

async function notifyCancelledCustomer(c: AppointmentContext, reason: string): Promise<void> {
  const start = new Date(c.start_time);
  const when = (lang: ReminderLanguage) =>
    `${appointmentDayLabel(start, c.calendar_timezone, lang)}, ${appointmentTimeLabel(start, c.calendar_timezone, lang)}`;
  const known = c.contact_name?.trim();
  const service = appointmentServiceLabel(c);
  await notifyAdmins(
    c.organization_id,
    {
      es: {
        title: 'Avísale a un cliente que su cita se canceló',
        message: `No pudimos escribirle a ${known || 'este cliente'} por su cita${service ? ` de ${service}` : ''} del ${when('es').replace(/\.$/, '')}. Contáctalo para ofrecerle otro horario.`,
      },
      en: {
        title: 'Tell a customer that their appointment was cancelled',
        message: `We could not message ${known || 'this customer'} about their ${service ? `${service} ` : ''}appointment on ${when('en')}. Contact them to offer another time.`,
      },
    },
    { agentId: c.agent_id, appointmentId: c.id, reason, ...(c.contact_id ? { contactId: c.contact_id } : {}) }
  );
}

/** La oferta de los últimos 3 días que el cliente todavía no aprovechó: qué horarios se le ofrecieron. */
async function openOffer(conversationId: string): Promise<string | null> {
  const r = await query<{ offer: { calendarId?: string; slots?: string[]; service?: string } | null }>(
    `SELECT m.metadata->'rescheduleOffer' AS offer FROM conversations c
     JOIN conversations rc ON ${samePersonSql('rc', 'c')} JOIN messages m ON m.conversation_id = rc.id
     WHERE c.id = $1 AND m.metadata ? 'rescheduleOffer' AND m.created_at > NOW() - INTERVAL '3 days'
       AND NOT EXISTS (SELECT 1 FROM appointments ap WHERE ap.contact_id = c.contact_id AND ap.created_at > m.created_at AND ap.status <> 'cancelled')
     ORDER BY m.created_at DESC LIMIT 1`,
    [conversationId]
  );
  const offer = r.rows[0]?.offer;
  if (!offer) return null;
  const slots = (offer.slots ?? []).join(' or ');
  return `The business cancelled this customer's previous appointment and offered another time${slots ? `: ${slots} (calendar_id: ${offer.calendarId})` : ''}${serviceNote(offer.service)}. If the customer accepts one, call check_availability for that date and then book it with book_appointment.`;
}
