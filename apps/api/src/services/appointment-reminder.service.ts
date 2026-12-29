/**
 * web-104: recordatorio de cita al cliente (24 h y/o 2 h antes), sin IA.
 *
 * `syncAppointmentReminders` deja las filas de `appointment_reminders` como manda la cita (la llama
 * appointment.service al crear, mover o cancelar, desde cualquier origen) y programa un job por fila.
 * `runAppointmentReminder` vuelve a revisar todo antes de enviar. No usa `agent_followups`: no cuenta para los
 * topes del seguimiento proactivo ni lo dispara. El aviso al negocio (reminder.worker) es aparte.
 */
import {
  isWhatsAppWindowOpen,
  appointmentTemplateVariable,
  limitsForAgent,
  metaMessagingWindow,
  normalizeProactiveConfig,
  resolveAgentLlmModel,
  templateParamValueError,
  type ProactiveConfig,
} from '@gensmart/shared';
import { query } from '../config/database';
import { AppError } from '../middleware/errorHandler';
import { getOrgTimezone } from './conversation-events.service';
import { sendToChannel, type ChannelSendConversation } from './channel-send.service';
import { recordSendOutcome, type SendOutcome } from './whatsapp-delivery.service';
import type { ReplyButton } from './whatsapp.service';
import { incrementDemoMessages, incrementMessages, incrementWhatsAppMessages } from './usage.service';
import { replyGate, SQL_REPLY_GATE_ORG, type ReplyGateOrg } from './reply-gate';
import { deliverTemplate, type DeliverTemplateInput, type DeliverTemplateResult } from './whatsapp-templates.service';
import {
  DEFAULT_PROACTIVE_TIMEZONE,
  decisionLanguage,
  emitAssistantMessage,
  firstNameOf,
  inQuietHours,
  isProactiveFollowupsEnabled,
  orgDecisionLanguage,
  shiftBeforeQuietHours,
  templateReadiness,
  type TemplateBlockReason,
} from './proactive-followup.service';
import {
  REMINDER_BUTTONS,
  appointmentDayLabel,
  appointmentServiceLabel,
  appointmentTimeLabel,
  reminderText,
  type ReminderLanguage,
} from './appointment-reminder-text';
import { withOrgOf } from './org-lookup.service';

const HOUR_MS = 3_600_000;
/** Estados de una cita que ya no se recuerda. */
const isLive = (status: string | null): boolean => status !== 'cancelled' && status !== 'completed';

/** BullMQ no acepta `:` en los ids. */
export const reminderJobId = (appointmentId: string, offsetH: number): string => `appt-reminder-${appointmentId}-${offsetH}`;

// ── Cola (inyectable en pruebas) ─────────────────────────────────────────────

/** web-104b: `offer` = la oferta para reagendar una cita cancelada en horario silencioso (el id es el de la cita). */
export type AppointmentJobKind = 'reminder' | 'offer';
export const offerJobId = (appointmentId: string): string => `appt-offer-${appointmentId}`;

export interface ReminderQueueDeps {
  add: (jobId: string, id: string, delayMs: number, kind?: AppointmentJobKind) => Promise<void>;
  remove: (jobId: string) => Promise<void>;
}

async function defaultQueue(): Promise<ReminderQueueDeps> {
  const { appointmentReminderQueue: queue } = await import('../config/queues');
  return {
    add: async (jobId, reminderId, delay, kind = 'reminder') => {
      const previous = await queue.getJob(jobId);
      if (previous) {
        try {
          await previous.remove();
        } catch {
          // Corriendo ahora: id único para no perder el nuevo (la fila se reclama una sola vez, no duplica)
          await queue.add('appointment-reminder', { reminderId, kind }, { jobId: `${jobId}-${Date.now()}`, delay });
          return;
        }
      }
      await queue.add('appointment-reminder', { reminderId, kind }, { jobId, delay });
    },
    remove: async (jobId) => {
      const job = await queue.getJob(jobId);
      // Corriendo: verá la fila cancelada y no hará nada
      await job?.remove().catch(() => undefined);
    },
  };
}

let queueOverride: ReminderQueueDeps | null = null;
/** Solo pruebas. */
export function setReminderQueueForTests(deps: ReminderQueueDeps | null): void {
  queueOverride = deps;
}
export const reminderQueueDeps = async (): Promise<ReminderQueueDeps> => queueOverride ?? defaultQueue();

// ── Datos de la cita ─────────────────────────────────────────────────────────

export interface AppointmentContext {
  id: string;
  organization_id: string;
  calendar_id: string | null;
  contact_id: string | null;
  conversation_id: string | null;
  title: string | null;
  service: string | null;
  /** web-105: qué se agenda en el calendario. */
  service_label?: string | null;
  /** web-105: dirección o enlace de la cita. */
  location?: string | null;
  start_time: string | Date;
  end_time: string | Date;
  status: string | null;
  confirmed_at: string | Date | null;
  calendar_timezone: string;
  calendar_name: string | null;
  contact_name: string | null;
  opted_out_at: string | null;
  agent_id: string | null;
  agent_name: string | null;
  agent_status: string | null;
  proactive_config: unknown;
  whatsapp_config: Record<string, unknown> | null;
  partner_demo_of: string | null;
  llm_provider: string | null;
  llm_model: string | null;
  has_scheduling: boolean;
  org_name: string | null;
  plan: string;
}

/** La cita con su agente (el suyo, el de la conversación donde se agendó o el del calendario), contacto y calendario. */
export async function loadAppointmentContext(appointmentId: string): Promise<AppointmentContext | null> {
  const r = await query<AppointmentContext>(
    `SELECT ap.id, ap.organization_id, ap.calendar_id, ap.contact_id, ap.conversation_id, ap.title, ap.service,
            ap.start_time, ap.end_time, ap.status, ap.confirmed_at,
            COALESCE(cal.timezone, 'UTC') AS calendar_timezone, cal.name AS calendar_name, cal.service_label, cal.location,
            ct.name AS contact_name, ct.proactive_opted_out_at AS opted_out_at,
            a.id AS agent_id, a.name AS agent_name, a.status AS agent_status, a.proactive_config, a.whatsapp_config,
            a.partner_demo_of, a.llm_provider, a.llm_model,
            EXISTS (SELECT 1 FROM agent_tools t WHERE t.agent_id = a.id AND t.type = 'scheduling' AND t.is_enabled) AS has_scheduling,
            o.name AS org_name, o.plan
     FROM appointments ap
     JOIN organizations o ON o.id = ap.organization_id
     LEFT JOIN calendars cal ON cal.id = ap.calendar_id
     LEFT JOIN conversations src ON src.id = ap.conversation_id
     LEFT JOIN contacts ct ON ct.id = ap.contact_id AND ct.organization_id = ap.organization_id
     LEFT JOIN agents a ON a.id = COALESCE(ap.agent_id, src.agent_id, cal.agent_id) AND a.organization_id = ap.organization_id
     WHERE ap.id = $1`,
    [appointmentId]
  );
  return r.rows[0] ?? null;
}

export const planAllowsAppointments = (c: Pick<AppointmentContext, 'plan' | 'partner_demo_of'>): boolean =>
  limitsForAgent(c.plan, c).proactiveFollowups;

/** Los momentos que tocan según el agente; vacío si no hay que recordarla. El plan y la agenda se revisan al enviar. */
function wantedOffsets(c: AppointmentContext, config: ProactiveConfig): number[] {
  const a = config.appointments;
  if (!c.agent_id || !c.contact_id || !a?.remind) return [];
  return a.remind_offsets_h;
}

/**
 * La zona del horario silencioso: la de la organización, como el seguimiento. Una organización nace en UTC; si
 * nadie la cambió, vale la del calendario de la cita, para no escribirle al cliente de madrugada.
 */
export async function quietTimezone(c: Pick<AppointmentContext, 'organization_id' | 'calendar_timezone'>): Promise<string> {
  const org = await getOrgTimezone(c.organization_id);
  if (org && org !== 'UTC') return org;
  return c.calendar_timezone !== 'UTC' ? c.calendar_timezone : (org ?? DEFAULT_PROACTIVE_TIMEZONE);
}

// ── Programar ────────────────────────────────────────────────────────────────

/** Cuándo sale el recordatorio; null si la cita se agendó con menos anticipación que el momento. */
export function reminderTime(start: Date, offsetH: number, now: Date, tz: string, quiet: { start: string; end: string }): Date | null {
  const at = new Date(start.getTime() - offsetH * HOUR_MS);
  if (at.getTime() <= now.getTime()) return null;
  const allowed = shiftBeforeQuietHours(at, tz, quiet);
  return allowed.getTime() <= now.getTime() ? null : allowed;
}

/**
 * Deja los recordatorios como manda la cita: programa los que faltan, mueve los que cambiaron de hora y cancela
 * los que sobran. Uno ya enviado para esa misma hora no se repite. Nunca lanza: agendar no depende de esto.
 */
export async function syncAppointmentReminders(appointmentId: string, now = new Date()): Promise<void> {
  try {
    const c = await loadAppointmentContext(appointmentId);
    if (!c) return;
    const config = normalizeProactiveConfig(c.proactive_config);
    const start = new Date(c.start_time);
    const live = isLive(c.status) && start.getTime() > now.getTime();
    const offsets = live ? wantedOffsets(c, config) : [];
    const tz = offsets.length ? await quietTimezone(c) : '';
    const plan = offsets.flatMap((offsetH) => {
      const at = reminderTime(start, offsetH, now, tz, config.quiet_hours);
      return at ? [{ offsetH, at }] : [];
    });

    const cancelled = await query<{ offset_h: number }>(
      `UPDATE appointment_reminders SET status = 'cancelled', reason = $3, decided_at = NOW()
       WHERE appointment_id = $1 AND status = 'scheduled' AND NOT (offset_h = ANY($2::smallint[])) RETURNING offset_h`,
      [appointmentId, plan.map((p) => p.offsetH), !isLive(c.status) ? 'appointment_cancelled' : offsets.length ? 'rescheduled' : 'disabled']
    );
    if (!cancelled.rows.length && !plan.length) return;
    const q = await reminderQueueDeps();
    for (const row of cancelled.rows) await q.remove(reminderJobId(appointmentId, row.offset_h));

    for (const { offsetH, at } of plan) {
      const saved = await query<{ id: string }>(
        `INSERT INTO appointment_reminders AS r (organization_id, agent_id, appointment_id, offset_h, appointment_start, scheduled_for)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (appointment_id, offset_h) DO UPDATE SET
           agent_id = EXCLUDED.agent_id, appointment_start = EXCLUDED.appointment_start, scheduled_for = EXCLUDED.scheduled_for,
           status = 'scheduled', reason = NULL, message_id = NULL,
           -- Si se está enviando ahora mismo para esta hora, no se suelta
           decided_at = CASE WHEN r.status = 'scheduled' AND r.appointment_start = EXCLUDED.appointment_start THEN r.decided_at END
         WHERE r.status IN ('scheduled', 'cancelled') OR r.appointment_start <> EXCLUDED.appointment_start
         RETURNING id`,
        [c.organization_id, c.agent_id, appointmentId, offsetH, start.toISOString(), at.toISOString()]
      );
      if (saved.rows[0]) await q.add(reminderJobId(appointmentId, offsetH), saved.rows[0].id, Math.max(0, at.getTime() - now.getTime()));
    }
  } catch (err) {
    console.error('[appt-reminder] Sync failed:', (err as Error).message);
  }
}

/** Cambió la configuración del agente: todas sus citas por delante. */
export async function syncAgentAppointmentReminders(agentId: string, now = new Date()): Promise<number> {
  const r = await query<{ id: string }>(
    `SELECT ap.id FROM appointments ap
     LEFT JOIN conversations src ON src.id = ap.conversation_id
     LEFT JOIN calendars cal ON cal.id = ap.calendar_id
     WHERE COALESCE(ap.agent_id, src.agent_id, cal.agent_id) = $1 AND ap.start_time > $2
       AND ap.organization_id = (SELECT organization_id FROM agents WHERE id = $1)
     ORDER BY ap.start_time LIMIT 2000`,
    [agentId, now.toISOString()]
  );
  for (const row of r.rows) await syncAppointmentReminders(row.id, now);
  return r.rows.length;
}

// ── A qué conversación escribir ──────────────────────────────────────────────

/**
 * Conversaciones de la misma persona: mismo contacto, agente y canal y, en WhatsApp, el mismo número que
 * escribió (dos números pueden quedar en un solo contacto). `x` y `c` son alias de `conversations`.
 */
export const samePersonSql = (x: string, c: string): string =>
  `(${x}.id = ${c}.id OR (${x}.contact_id = ${c}.contact_id AND ${x}.agent_id = ${c}.agent_id AND ${x}.channel = ${c}.channel
     AND ${x}.organization_id = ${c}.organization_id
     AND ${x}.channel_metadata->>'wa_from' IS NOT DISTINCT FROM ${c}.channel_metadata->>'wa_from'))`;

export interface ReminderTarget {
  id: string;
  channel: string;
  contact_id: string;
  lastCustomerAt: Date | null;
}

/** La conversación donde se le escribe al cliente de la cita, o por qué no se puede. */
export async function appointmentTarget(c: AppointmentContext): Promise<{ ok: true; conv: ReminderTarget } | { ok: false; reason: 'no_channel' | 'web' }> {
  const r = await query<{ id: string; channel: string; contact_id: string; last_customer_at: string | null }>(
    `WITH booked AS (
       SELECT id, contact_id, agent_id, channel, organization_id, channel_metadata FROM conversations
       WHERE id = $4::uuid AND contact_id = $2 AND agent_id = $3
     )
     SELECT rc.id, rc.channel, rc.contact_id,
            (SELECT MAX(m.created_at) FROM messages m WHERE m.role = 'user' AND m.conversation_id IN (
               SELECT o.id FROM conversations o WHERE ${samePersonSql('o', 'rc')}
             )) AS last_customer_at
     FROM conversations rc LEFT JOIN booked c ON TRUE
     WHERE rc.organization_id = $1 AND rc.contact_id = $2 AND rc.agent_id = $3
       AND (c.id IS NULL OR ${samePersonSql('rc', 'c')})
     -- Sin la conversación donde se agendó: cualquiera por la que se le pueda escribir
     ORDER BY (rc.channel <> 'web') DESC, (rc.status <> 'closed') DESC, (rc.id = $4::uuid) DESC NULLS LAST, rc.last_message_at DESC NULLS LAST
     LIMIT 1`,
    [c.organization_id, c.contact_id, c.agent_id, c.conversation_id]
  );
  const row = r.rows[0];
  if (!row) return { ok: false, reason: 'no_channel' };
  if (row.channel === 'web') return { ok: false, reason: 'web' };
  return {
    ok: true,
    conv: { id: row.id, channel: row.channel, contact_id: row.contact_id, lastCustomerAt: row.last_customer_at ? new Date(row.last_customer_at) : null },
  };
}

/** ¿Se puede escribir texto libre? WhatsApp, Instagram y Messenger: 24 h desde el último mensaje del cliente. */
export function canSendFreeText(channel: string, lastCustomerAt: Date | null, now: Date): boolean {
  if (channel === 'whatsapp') return isWhatsAppWindowOpen(lastCustomerAt, now);
  if (channel === 'instagram' || channel === 'facebook') return metaMessagingWindow(lastCustomerAt, now) === 'standard';
  return true;
}

// ── Enviar ───────────────────────────────────────────────────────────────────

export interface ReminderDeps {
  now: () => Date;
  send: (
    conv: ChannelSendConversation,
    conversationId: string,
    agentId: string,
    text: string,
    options?: { replyButtons?: ReplyButton[] }
  ) => Promise<SendOutcome | null>;
  sendTemplate: (input: DeliverTemplateInput) => Promise<DeliverTemplateResult>;
  paymentMissing?: (wabaId: string, waConfig: Record<string, unknown>) => Promise<boolean | null>;
}

export const defaultReminderDeps: ReminderDeps = { now: () => new Date(), send: sendToChannel, sendTemplate: deliverTemplate };

/** La misma puerta que cualquier respuesta del agente: suspendida, límite de mensajes y clave propia. */
export async function appointmentGate(
  c: AppointmentContext
): Promise<{ ok: true; byoCovered: boolean } | { ok: false; reason: 'org_suspended' | 'usage_limit' }> {
  const org = (await query<ReplyGateOrg>(SQL_REPLY_GATE_ORG, [c.organization_id])).rows[0];
  const provider = resolveAgentLlmModel(c.llm_provider ?? '', c.llm_model ?? '').provider;
  const gate = await replyGate(c.organization_id, org, provider, undefined, { agentId: c.partner_demo_of ? c.agent_id : null });
  if (gate.kind === 'ok') return { ok: true, byoCovered: gate.byoCovered };
  return { ok: false, reason: gate.kind === 'suspended' ? 'org_suspended' : 'usage_limit' };
}

/** Guarda el texto en la conversación, lo envía por su canal y cuenta el uso como cualquier mensaje enviado. */
export async function sendAppointmentText(
  c: AppointmentContext,
  conv: ReminderTarget,
  text: string,
  metadata: Record<string, unknown>,
  byoCovered: boolean,
  deps: ReminderDeps,
  replyButtons?: ReplyButton[]
): Promise<{ messageId: string; outcome: SendOutcome | null }> {
  const saved = await query<{ id: string; created_at: string }>(
    `INSERT INTO messages (conversation_id, role, content, metadata) VALUES ($1, 'assistant', $2, $3) RETURNING id, created_at`,
    [conv.id, text, JSON.stringify(metadata)]
  );
  const msg = saved.rows[0]!;
  await query('UPDATE conversations SET last_message_at = NOW(), message_count = message_count + 1, updated_at = NOW() WHERE id = $1', [conv.id]);
  emitAssistantMessage(c.organization_id, conv.id, { id: msg.id, content: text, createdAt: msg.created_at, metadata });

  const outcome = await deps.send({ channel: conv.channel, contact_id: conv.contact_id }, conv.id, c.agent_id!, text, replyButtons ? { replyButtons } : {});
  if (outcome) await recordSendOutcome(msg.id, outcome);

  if (c.partner_demo_of) await incrementDemoMessages(c.agent_id!);
  else if (!byoCovered) await incrementMessages(c.organization_id);
  if (conv.channel === 'whatsapp') await incrementWhatsAppMessages(c.organization_id);
  return { messageId: msg.id, outcome };
}

export type ReminderSkipReason =
  | 'past'
  | 'late'
  | 'plan'
  | 'global_off'
  | 'disabled'
  | 'agent_unpublished'
  | 'no_contact'
  | 'opted_out'
  | 'quiet_hours'
  | 'no_channel'
  | 'web'
  | 'channel'
  | 'org_suspended'
  | 'usage_limit'
  | 'window_closed'
  | 'template_vars_invalid'
  | 'template_error'
  | TemplateBlockReason;

export type ReminderOutcome = 'not_found' | 'not_due' | 'rescheduled' | 'cancelled' | 'sent' | 'failed' | `skipped:${ReminderSkipReason}`;

interface ReminderRow {
  id: string;
  organization_id: string;
  agent_id: string;
  appointment_id: string;
  offset_h: number;
  appointment_start: string | Date;
  scheduled_for: string | Date;
  /** Ya la había reclamado otra ejecución que no terminó. */
  reclaimed: boolean;
}

/** Reclama la fila: una sola ejecución aunque el job se repita o coincida con el barrido. */
async function claim(reminderId: string): Promise<ReminderRow | null> {
  const r = await query<ReminderRow>(
    `UPDATE appointment_reminders r SET decided_at = NOW()
     FROM (SELECT id, decided_at FROM appointment_reminders WHERE id = $1 FOR UPDATE) old
     WHERE r.id = old.id AND r.status = 'scheduled' AND (old.decided_at IS NULL OR old.decided_at < NOW() - INTERVAL '10 minutes')
     RETURNING r.id, r.organization_id, r.agent_id, r.appointment_id, r.offset_h, r.appointment_start, r.scheduled_for,
               old.decided_at IS NOT NULL AS reclaimed`,
    [reminderId]
  );
  return r.rows[0] ?? null;
}

/** Cierra la fila, salvo que mientras tanto la cita se haya movido o cancelado. */
async function finish(row: ReminderRow, status: 'sent' | 'skipped' | 'cancelled' | 'failed', reason: string | null, messageId: string | null = null): Promise<void> {
  await query(
    `UPDATE appointment_reminders SET status = $2, reason = $3, message_id = COALESCE($4::uuid, message_id), decided_at = NOW()
     WHERE id = $1 AND status = 'scheduled' AND appointment_start = $5`,
    [row.id, status, reason, messageId, new Date(row.appointment_start).toISOString()]
  );
}

/** `{{servicio}}` nunca va vacío (Meta rechaza la plantilla): el servicio, el calendario o, si no hay nada, "tu cita". */
function templateService(c: Pick<AppointmentContext, 'contact_name' | 'calendar_name' | 'service' | 'service_label' | 'title'>, language: ReminderLanguage): string {
  const options = [appointmentServiceLabel(c), c.calendar_name].map((v) => (v ?? '').replace(/\s+/g, ' ').trim());
  return options.find((v) => !templateParamValueError(v)) ?? (language === 'es' ? 'tu cita' : 'your appointment');
}

/** Las variables de la plantilla con los datos de la cita. La fecha lleva la hora si la plantilla no la pide aparte. */
export function fillReminderTemplate(
  names: string[],
  c: Pick<AppointmentContext, 'contact_name' | 'agent_name' | 'org_name' | 'calendar_name' | 'service' | 'service_label' | 'title' | 'start_time' | 'calendar_timezone'>,
  language: ReminderLanguage
): { ok: true; values: Record<string, string> } | { ok: false; param: string } {
  const es = language === 'es';
  const start = new Date(c.start_time);
  const time = appointmentTimeLabel(start, c.calendar_timezone, language);
  const day = appointmentDayLabel(start, c.calendar_timezone, language);
  const hasTime = names.some((n) => appointmentTemplateVariable(n) === 'time');
  const values: Record<string, string> = {};
  for (const name of names) {
    const kind = appointmentTemplateVariable(name);
    const value = (
      kind === 'contact'
        ? firstNameOf(c.contact_name) ?? (es ? 'cliente' : 'there')
        : kind === 'agent'
          ? c.agent_name
          : kind === 'company'
            ? c.org_name || c.agent_name
            : kind === 'date'
              ? hasTime ? day : `${day}${es ? ' a las ' : ' at '}${time}`
              : kind === 'time'
                ? time
                : kind === 'service'
                  ? templateService(c, language)
                  : null
    )?.replace(/\s+/g, ' ').trim() ?? '';
    if (templateParamValueError(value)) return { ok: false, param: name };
    values[name] = value;
  }
  return { ok: true, values };
}

/** Un recordatorio muy atrasado (cola caída) ya no se envía: el de 24 h hasta 12 h tarde, el de 2 h hasta 1 h. */
const maxDelayMs = (offsetH: number): number => (offsetH * HOUR_MS) / 2;

async function runAppointmentReminderInOrg(reminderId: string, deps: ReminderDeps): Promise<ReminderOutcome> {
  const now = deps.now();
  const row = await claim(reminderId);
  if (!row) return 'not_found';
  if (new Date(row.scheduled_for).getTime() > now.getTime() + 60_000) {
    await query('UPDATE appointment_reminders SET decided_at = NULL WHERE id = $1', [row.id]);
    return 'not_due';
  }

  const c = await loadAppointmentContext(row.appointment_id);
  if (!c) return 'not_found';
  const startIso = new Date(row.appointment_start).toISOString();
  if (!isLive(c.status)) {
    await finish(row, 'cancelled', 'appointment_cancelled');
    return 'cancelled';
  }
  const start = new Date(c.start_time);
  if (start.toISOString() !== startIso) {
    // La cita se movió y la fila no se enteró: se programa para la hora nueva
    await query('UPDATE appointment_reminders SET decided_at = NULL WHERE id = $1', [row.id]);
    await syncAppointmentReminders(c.id, now);
    return 'rescheduled';
  }
  if (row.reclaimed) {
    // Una ejecución anterior se cortó: si alcanzó a guardar el mensaje, no se repite
    const done = await query<{ id: string; conversation_id: string }>(
      `SELECT m.id, m.conversation_id FROM messages m JOIN conversations conv ON conv.id = m.conversation_id
       WHERE conv.organization_id = $1 AND conv.contact_id = $2 AND m.metadata->'appointmentReminder'->>'reminderId' = $3
         AND m.metadata->'appointmentReminder'->>'startTime' = $4 LIMIT 1`,
      [row.organization_id, c.contact_id, row.id, startIso]
    );
    if (done.rows[0]) {
      await markSent(row, done.rows[0].id, done.rows[0].conversation_id, null, null);
      return 'sent';
    }
  }

  const config = normalizeProactiveConfig(c.proactive_config);
  const skip = async (reason: ReminderSkipReason, notify = false): Promise<ReminderOutcome> => {
    await finish(row, 'skipped', reason);
    if (notify) await notifyReminderIssue(c, reason);
    return `skipped:${reason}`;
  };
  if (start.getTime() <= now.getTime()) return skip('past');
  if (now.getTime() - new Date(row.scheduled_for).getTime() > maxDelayMs(row.offset_h)) return skip('late');
  if (!planAllowsAppointments(c)) return skip('plan');
  if (!(await isProactiveFollowupsEnabled())) return skip('global_off');
  if (!c.agent_id || !c.has_scheduling || !config.appointments?.remind || !config.appointments.remind_offsets_h.some((h) => h === row.offset_h)) {
    return skip('disabled');
  }
  if (c.agent_status === 'draft') return skip('agent_unpublished');
  if (!c.contact_id) return skip('no_contact');
  if (c.opted_out_at) return skip('opted_out');
  if (inQuietHours(now, await quietTimezone(c), config.quiet_hours)) return skip('quiet_hours');
  const target = await appointmentTarget(c);
  if (!target.ok) return skip(target.reason);
  const conv = target.conv;
  if (!limitsForAgent(c.plan, c).channels.includes(conv.channel)) return skip('channel');
  const gate = await appointmentGate(c);
  if (!gate.ok) return skip(gate.reason);

  const reminder = { appointmentId: c.id, reminderId: row.id, offsetH: row.offset_h, startTime: startIso };
  let sent: { messageId: string; outcome: SendOutcome | null };
  let kind: 'text' | 'template' = 'text';
  if (canSendFreeText(conv.channel, conv.lastCustomerAt, now)) {
    if (conv.channel === 'whatsapp' && !c.whatsapp_config?.['connected']) return skip('whatsapp_not_connected', true);
    const language = await orgDecisionLanguage(c.organization_id, c.agent_id);
    const confirmed = !!c.confirmed_at;
    const buttons = conv.channel === 'whatsapp' && !confirmed;
    const labels = REMINDER_BUTTONS[language];
    const text = reminderText(
      { firstName: firstNameOf(c.contact_name), service: appointmentServiceLabel(c), location: c.location, start, tz: c.calendar_timezone, language, now },
      { confirmed, buttons }
    );
    sent = await sendAppointmentText(
      c,
      conv,
      text,
      { appointmentReminder: reminder },
      gate.byoCovered,
      deps,
      buttons
        ? [
            { id: `appt-confirm-${c.id}`, title: labels.confirm },
            { id: `appt-change-${c.id}`, title: labels.change },
          ]
        : undefined
    );
  } else if (conv.channel === 'whatsapp') {
    kind = 'template';
    const ready = await templateReadiness(c.organization_id, conv.id, { template_id: config.appointments.template_id }, c.whatsapp_config, deps);
    if (!ready.ok) return skip(ready.reason, true);
    // Solo Utilidad: Meta puede haberla pasado a Marketing después de elegirla
    if (ready.ready.row.category !== 'UTILITY') return skip('template_not_approved', true);
    const filled = fillReminderTemplate(ready.ready.paramNames, c, decisionLanguage(ready.ready.row.language, null));
    if (!filled.ok) return skip('template_vars_invalid', true);
    try {
      const result = await deps.sendTemplate({
        organizationId: c.organization_id,
        conversationId: conv.id,
        templateId: ready.ready.row.id,
        params: filled.values,
        actor: { type: 'reminder', reminder, countPlanMessage: !gate.byoCovered },
      });
      sent = { messageId: result.message.id, outcome: result.outcome };
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      return skip('template_error', true);
    }
  } else {
    return skip('window_closed');
  }

  if (sent.outcome && !sent.outcome.ok) {
    await finish(row, 'failed', 'send_failed', sent.messageId);
    return 'failed';
  }
  await markSent(row, sent.messageId, conv.id, conv.channel, kind);
  return 'sent';
}

/** web-111: el barrido ve todas las organizaciones; lo que ejecuta, solo la suya. */
export function runAppointmentReminder(reminderId: string, deps: ReminderDeps = defaultReminderDeps): Promise<ReminderOutcome> {
  return withOrgOf('appointmentReminder', reminderId, () => runAppointmentReminderInOrg(reminderId, deps));
}

/** Enviado: cuenta siempre, aunque la cita se haya movido mientras salía (esa fila ya está programada de nuevo). */
async function markSent(row: ReminderRow, messageId: string, conversationId: string, channel: string | null, kind: 'text' | 'template' | null): Promise<void> {
  await query(
    `UPDATE appointment_reminders SET sent_at = NOW(), sent_count = sent_count + 1, conversation_id = $3,
       channel = COALESCE($4, channel), kind = COALESCE($5, kind),
       message_id = CASE WHEN status = 'scheduled' AND appointment_start = $6 THEN $2::uuid ELSE message_id END,
       reason = CASE WHEN status = 'scheduled' AND appointment_start = $6 THEN NULL ELSE reason END,
       status = CASE WHEN status = 'scheduled' AND appointment_start = $6 THEN 'sent' ELSE status END
     WHERE id = $1`,
    [row.id, messageId, conversationId, channel, kind, new Date(row.appointment_start).toISOString()]
  );
}

// ── Avisos al dueño ──────────────────────────────────────────────────────────

const NOTICE_TEXT: Partial<Record<ReminderSkipReason, { es: string; en: string }>> = {
  no_template: {
    es: 'Elige una plantilla de Utilidad aprobada en la sección Citas de la pestaña Seguimiento proactivo del agente.',
    en: "Pick an approved Utility template in the Appointments section of the agent's Proactive follow-up tab.",
  },
  template_not_approved: {
    es: 'La plantilla del recordatorio ya no está aprobada por Meta como Utilidad. Elige otra en la sección Citas.',
    en: 'The reminder template is no longer approved by Meta as Utility. Pick another one in the Appointments section.',
  },
  waba_payment_missing: {
    es: 'Tu cuenta de WhatsApp Business no tiene un método de pago en Meta, así que no se pueden enviar plantillas.',
    en: 'Your WhatsApp Business account has no payment method in Meta, so templates cannot be sent.',
  },
  template_limit: {
    es: 'Se alcanzó el límite de 3 plantillas en 24 horas para una conversación.',
    en: 'A conversation reached the limit of 3 templates in 24 hours.',
  },
  whatsapp_not_connected: { es: 'El agente no tiene WhatsApp conectado.', en: 'The agent has no WhatsApp connected.' },
  template_vars_invalid: {
    es: 'No se pudieron llenar las variables de la plantilla del recordatorio. Revisa la plantilla elegida.',
    en: 'The variables of the reminder template could not be filled. Check the selected template.',
  },
  template_error: {
    es: 'No se pudo enviar la plantilla del recordatorio. Revisa la plantilla elegida y la conexión de WhatsApp.',
    en: 'The reminder template could not be sent. Check the selected template and the WhatsApp connection.',
  },
};

/** Avisa a owners y admins en Notificaciones, cada uno en su idioma. Nunca lanza. */
export async function notifyAdmins(
  organizationId: string,
  text: { es: { title: string; message: string }; en: { title: string; message: string } },
  data: Record<string, unknown>
): Promise<void> {
  try {
    const { createNotification } = await import('./notification.service');
    const admins = await query<{ id: string; language: string | null }>(
      `SELECT u.id, u.language FROM user_organizations uo JOIN users u ON u.id = uo.user_id
       WHERE uo.organization_id = $1 AND uo.role IN ('owner', 'admin')`,
      [organizationId]
    );
    for (const admin of admins.rows) {
      const lang = (admin.language ?? 'en').startsWith('es') ? 'es' : 'en';
      await createNotification({ userId: admin.id, organizationId, type: 'proactive_followup', ...text[lang], data, sendEmail: false });
    }
  } catch (err) {
    console.error('[appt-reminder] Notice failed:', (err as Error).message);
  }
}

/** Un recordatorio no salió por la plantilla o la conexión: como mucho un aviso al día por agente y motivo. */
async function notifyReminderIssue(c: AppointmentContext, reason: ReminderSkipReason): Promise<void> {
  const text = NOTICE_TEXT[reason];
  if (!text) return;
  const { redis } = await import('../config/redis');
  const fresh = await redis.set(`proactive:notice:${c.agent_id}:appt:${reason}`, '1', 'EX', 24 * 3600, 'NX').catch(() => 'OK');
  if (fresh !== 'OK') return;
  await notifyAdmins(
    c.organization_id,
    {
      es: { title: `${c.agent_name}: no se envió un recordatorio de cita`, message: text.es },
      en: { title: `${c.agent_name}: an appointment reminder was not sent`, message: text.en },
    },
    { agentId: c.agent_id, reason, appointmentId: c.id }
  );
}

// ── Barrido (red de seguridad) ───────────────────────────────────────────────

/** Recordatorios vencidos sin job (por ejemplo tras un reinicio de Redis). */
export async function sweepDueReminders(hasJob: (jobId: string) => Promise<boolean>, deps: ReminderDeps = defaultReminderDeps, limit = 200): Promise<number> {
  const due = await query<{ id: string; appointment_id: string; offset_h: number }>(
    `SELECT id, appointment_id, offset_h FROM appointment_reminders
     WHERE status = 'scheduled' AND scheduled_for <= NOW() - INTERVAL '2 minutes'
       AND (decided_at IS NULL OR decided_at < NOW() - INTERVAL '10 minutes')
     ORDER BY scheduled_for LIMIT $1`,
    [limit]
  );
  let ran = 0;
  for (const r of due.rows) {
    if (await hasJob(reminderJobId(r.appointment_id, r.offset_h))) continue;
    try {
      await runAppointmentReminder(r.id, deps);
      ran += 1;
    } catch (err) {
      console.error('[appt-reminder] Sweep run failed:', (err as Error).message);
    }
  }
  return ran;
}

// ── Métricas (últimos 30 días) ───────────────────────────────────────────────

export interface AppointmentReminderMetrics {
  /** Recordatorios enviados. */
  sent: number;
  /** Lo demás cuenta citas, no mensajes. */
  confirmed: number;
  changeRequested: number;
  rescheduled: number;
  /** Se le recordó y no escribió nada en 24 h, o antes de la cita. */
  noReply: number;
  skipped: { total: number; byReason: Record<string, number> };
}

/** De un agente; sin `agentId`, de toda la plataforma (Admin). */
export async function appointmentReminderMetrics(agentId: string | null): Promise<AppointmentReminderMetrics> {
  const [totals, skipped] = await Promise.all([
    query<Record<'sent' | 'confirmed' | 'change_requested' | 'rescheduled' | 'no_reply', string>>(
      `SELECT COALESCE(SUM(r.sent_count) FILTER (WHERE r.sent_at > w.since), 0) AS sent,
              COUNT(DISTINCT r.appointment_id) FILTER (WHERE r.confirmed_at > w.since) AS confirmed,
              COUNT(DISTINCT r.appointment_id) FILTER (WHERE r.change_requested_at > w.since) AS change_requested,
              COUNT(DISTINCT r.appointment_id) FILTER (WHERE r.rescheduled_at > w.since) AS rescheduled,
              COUNT(DISTINCT r.appointment_id) FILTER (
                WHERE r.status = 'sent' AND r.sent_at > w.since
                  AND (r.sent_at < NOW() - INTERVAL '24 hours' OR r.appointment_start < NOW())
                  AND NOT EXISTS (SELECT 1 FROM appointment_reminders o WHERE o.appointment_id = r.appointment_id
                                  AND COALESCE(o.confirmed_at, o.change_requested_at, o.rescheduled_at) IS NOT NULL)
                  AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = r.conversation_id AND m.role = 'user'
                                  AND m.created_at > r.sent_at AND m.created_at <= r.sent_at + INTERVAL '24 hours')
              ) AS no_reply
       FROM appointment_reminders r, (SELECT NOW() - INTERVAL '30 days' AS since) w
       WHERE $1::uuid IS NULL OR r.agent_id = $1::uuid`,
      [agentId]
    ),
    query<{ reason: string | null; n: string }>(
      `SELECT reason, COUNT(*) AS n FROM appointment_reminders
       WHERE status IN ('skipped', 'failed') AND decided_at > NOW() - INTERVAL '30 days' AND ($1::uuid IS NULL OR agent_id = $1::uuid)
       GROUP BY reason ORDER BY COUNT(*) DESC, reason`,
      [agentId]
    ),
  ]);
  const t = totals.rows[0];
  const byReason = Object.fromEntries(skipped.rows.map((r) => [r.reason ?? 'other', Number(r.n)]));
  return {
    sent: Number(t?.sent ?? 0),
    confirmed: Number(t?.confirmed ?? 0),
    changeRequested: Number(t?.change_requested ?? 0),
    rescheduled: Number(t?.rescheduled ?? 0),
    noReply: Number(t?.no_reply ?? 0),
    skipped: { total: Object.values(byReason).reduce((a, b) => a + b, 0), byReason },
  };
}
