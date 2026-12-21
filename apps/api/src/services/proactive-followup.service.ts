/**
 * web-98: seguimiento proactivo (B2 + B3). En la UI: "Seguimiento proactivo".
 *
 * Un worker determinista: cuando el agente termina un turno, se programa el siguiente intento (1–3) de la
 * conversación. Al vencer, se aplican las reglas duras (sin IA); si pasan, UNA llamada a la IA decide si
 * conviene escribir y con qué mensaje; si sí, se envía dentro de la ventana del canal como cualquier
 * respuesta del agente. No es un agente autónomo: no usa herramientas ni el tool loop.
 *
 * Nada que ver con `conversations.follow_up_at` / `snoozed_until` (son de la Bandeja).
 */
import { z } from 'zod';
import {
  PROACTIVE_CADENCE,
  PROACTIVE_MAX_ATTEMPTS,
  PROACTIVE_MIN_GAP_MS,
  PROACTIVE_SMART_MAX_MS,
  isProactiveChannel,
  isWhatsAppWindowOpen,
  limitsForAgent,
  metaMessagingWindow,
  normalizeProactiveConfig,
  resolveAgentLlmModel,
  type ProactiveConfig,
  type ProactiveObjective,
  type ProactivePreset,
} from '@gensmart/shared';
import { query } from '../config/database';
import { getIO } from '../config/websocket';
import { chat, type ChatResponse } from './llm.service';
import { HANDOFF_ACTIVE_SQL } from './inbox-query.service';
import { getOrgTimezone, recordEventSafe } from './conversation-events.service';
import { replyGate, SQL_REPLY_GATE_ORG, SQL_REPLY_GATE_PROVIDER, type ReplyGateOrg } from './reply-gate';
import { byoCoversProvider } from './byo-coverage';
import { incrementDemoMessages, incrementMessages, incrementWhatsAppMessages } from './usage.service';
import { sendToChannel, type ChannelSendConversation } from './channel-send.service';
import { recordSendOutcome, type SendOutcome } from './whatsapp-delivery.service';

// ── Interruptor global ───────────────────────────────────────────────────────

/** `PROACTIVE_FOLLOWUPS_ENABLED=true`. Se lee en cada uso (las pruebas y un reinicio lo cambian). */
export function isProactiveFollowupsEnabled(): boolean {
  return process.env['PROACTIVE_FOLLOWUPS_ENABLED'] === 'true';
}

export const PROACTIVE_DECISION_MODEL = 'claude-haiku-5-5';
export const DEFAULT_PROACTIVE_TIMEZONE = 'America/Bogota';
/** Meta: demasiados mensajes de marketing/negocio a este usuario. No se reintenta. */
export const META_PER_USER_LIMIT_CODE = 131049;

export type FollowupStatus = 'scheduled' | 'sent' | 'skipped' | 'cancelled' | 'failed';

/** BullMQ no acepta `:` en los ids. */
export function followupJobId(conversationId: string, attempt: number): string {
  return `agent-followup-${conversationId}-${attempt}`;
}

// ── Horario silencioso ───────────────────────────────────────────────────────

function hhmmToMinutes(value: string): number {
  const [h, m] = value.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** Minutos desde la medianoche local en `tz`. */
export function localMinutes(at: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return (h % 24) * 60 + m;
}

/** ¿Cae `at` dentro del horario silencioso? `start` incluido, `end` excluido; cruza la medianoche si start > end. */
export function inQuietHours(at: Date, tz: string, qh: { start: string; end: string }): boolean {
  const start = hhmmToMinutes(qh.start);
  const end = hhmmToMinutes(qh.end);
  if (start === end) return false;
  const now = localMinutes(at, tz);
  return start < end ? now >= start && now < end : now >= start || now < end;
}

/** Si `at` cae en el horario silencioso, el final de ese horario (hora local `end`); si no, `at`. */
export function shiftOutOfQuietHours(at: Date, tz: string, qh: { start: string; end: string }): Date {
  if (!inQuietHours(at, tz, qh)) return at;
  const delta = (hhmmToMinutes(qh.end) - localMinutes(at, tz) + 1440) % 1440;
  let candidate = new Date(at.getTime() + delta * 60_000);
  candidate.setUTCSeconds(0, 0);
  // Cambio de horario (DST): avanza de a 15 min hasta salir (como mucho un día)
  for (let i = 0; i < 96 && inQuietHours(candidate, tz, qh); i++) {
    candidate = new Date(candidate.getTime() + 15 * 60_000);
  }
  return candidate;
}

// ── Cadencia y ventana ───────────────────────────────────────────────────────

export interface AttemptTimeInput {
  attempt: number;
  preset: ProactivePreset;
  now: Date;
  /** Última respuesta del agente (el intento 1 cuenta desde aquí). */
  lastAgentAt: Date;
  lastCustomerAt: Date | null;
  /** Cuándo fue el intento anterior (al menos 1 h después). */
  previousAttemptAt: Date | null;
  /** Horario inteligente: lo que dijo el cliente ("escríbeme el lunes"), ya validado. */
  smartAt?: Date | null;
  tz: string;
  quietHours: { start: string; end: string };
}

/** Cuándo toca el intento: cadencia (u horario inteligente), al menos 1 h tras el anterior, fuera del horario silencioso. */
export function computeAttemptTime(input: AttemptTimeInput): Date {
  const offsets = PROACTIVE_CADENCE[input.preset];
  const offset = offsets[Math.min(Math.max(input.attempt, 1), PROACTIVE_MAX_ATTEMPTS) - 1]!;
  let at: number;
  if (input.smartAt) {
    at = input.smartAt.getTime();
  } else if (input.attempt === 1 || !input.lastCustomerAt) {
    at = input.lastAgentAt.getTime() + offset;
  } else {
    at = input.lastCustomerAt.getTime() + offset;
  }
  if (input.previousAttemptAt) at = Math.max(at, input.previousAttemptAt.getTime() + PROACTIVE_MIN_GAP_MS);
  at = Math.max(at, input.now.getTime());
  return shiftOutOfQuietHours(new Date(at), input.tz, input.quietHours);
}

/** El "horario inteligente" de la IA: ISO válido, en el futuro y a menos de 14 días; si no, null. */
export function parseSmartTime(value: string | null | undefined, now: Date): Date | null {
  if (!value) return null;
  const at = new Date(value);
  const t = at.getTime();
  if (!Number.isFinite(t)) return null;
  if (t <= now.getTime() || t - now.getTime() > PROACTIVE_SMART_MAX_MS) return null;
  return at;
}

export type WindowVerdict =
  | { ok: true; windowOpen: boolean | null }
  /** `nextAttempt`: el intento se omite, pero el siguiente se puede programar (WhatsApp 2 → 3). */
  | { ok: false; reason: 'window_closed' | 'template_pending_web99'; nextAttempt: boolean };

/**
 * ¿Se puede enviar texto libre en `at`?
 * - WhatsApp: dentro de las 24 h. Fuera: el intento 1–2 se omite y pasa al siguiente; el 3 es plantilla (web-99).
 * - Instagram / Messenger: solo `standard` (24 h), nunca HUMAN_AGENT. Fuera: se omite y no hay más intentos.
 * - Web y Telegram: sin ventana.
 */
export function windowVerdict(channel: string, attempt: number, lastCustomerAt: Date | null, at: Date): WindowVerdict {
  if (channel === 'whatsapp') {
    if (isWhatsAppWindowOpen(lastCustomerAt, at)) return { ok: true, windowOpen: true };
    if (attempt >= PROACTIVE_MAX_ATTEMPTS) return { ok: false, reason: 'template_pending_web99', nextAttempt: false };
    return { ok: false, reason: 'window_closed', nextAttempt: true };
  }
  if (channel === 'instagram' || channel === 'facebook') {
    if (metaMessagingWindow(lastCustomerAt, at) === 'standard') return { ok: true, windowOpen: true };
    return { ok: false, reason: 'window_closed', nextAttempt: false };
  }
  return { ok: true, windowOpen: null };
}

// ── Decisión de la IA ────────────────────────────────────────────────────────

export const proactiveDecisionSchema = z.object({
  should_send: z.boolean(),
  stage: z.string().max(60),
  reason: z.string().max(140),
  message: z.string().max(600),
  customer_said_when: z.string().nullable(),
  opted_out: z.boolean(),
});
export type ProactiveDecision = z.infer<typeof proactiveDecisionSchema>;

/** Saca el JSON de la respuesta (con o sin ```json) y lo valida. null si no es válido. */
export function parseDecision(raw: string): ProactiveDecision | null {
  const text = raw.trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1]! : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = proactiveDecisionSchema.safeParse(JSON.parse(body.slice(start, end + 1)));
    if (!parsed.success) return null;
    if (parsed.data.should_send && !parsed.data.message.trim()) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

const OBJECTIVE_TEXT: Record<ProactiveObjective, string> = {
  scheduling: 'get the customer to book an appointment',
  sales: 'help the customer complete a purchase',
  dropshipping: 'help the customer confirm a cash-on-delivery order',
  leads: 'qualify the lead and capture their contact details',
  other: 'help the customer finish what they started',
};

/** El prompt del agente recortado: la decisión no necesita todo (y es más barata). */
export function summarizeAgentPrompt(prompt: string, max = 4000): string {
  const clean = prompt.replace(/\n{3,}/g, '\n\n').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max)}\n[...]`;
}

export interface DecisionInput {
  agentPrompt: string;
  objective: ProactiveObjective;
  attempt: number;
  channel: string;
  windowOpen: boolean | null;
  localTime: string;
  history: Array<{ role: string; content: string }>;
}

export function buildDecisionPrompt(input: DecisionInput): { system: string; user: string } {
  const system = [
    'You decide whether a business assistant should send ONE follow-up message to a customer who went quiet.',
    'Answer ONLY with a JSON object, no other text:',
    '{"should_send": boolean, "stage": string, "reason": string, "message": string, "customer_said_when": string|null, "opted_out": boolean}',
    'Rules:',
    '- Never invent prices, schedules, promotions, stock or any fact that is not in the assistant instructions or in the conversation.',
    '- One short, natural and useful message that picks up what was pending. Do not pressure the customer.',
    '- Write "message" in the language of the conversation. Max 600 characters. Empty when should_send is false.',
    '- should_send = false if the conversation was resolved, the customer said goodbye, or there is nothing useful to add.',
    '- opted_out = true only if the customer explicitly asked not to receive more messages (e.g. "no me escriban", "no gracias, no me interesa", "stop"). Then should_send = false.',
    '- customer_said_when: if the customer said when to contact them (e.g. "write me on Monday"), that moment as an ISO 8601 date-time with offset; otherwise null.',
    '- "stage": one or two words for where the customer is (e.g. "quoting", "checkout", "booking").',
    '- "reason": max 140 characters, no names, phone numbers, emails or other personal data.',
  ].join('\n');
  const historyText = input.history
    .map((m) => `${m.role === 'user' ? 'Customer' : 'Assistant'}: ${m.content.slice(0, 1000)}`)
    .join('\n');
  const user = [
    `Assistant instructions (summary):\n${input.agentPrompt}`,
    `Objective: ${OBJECTIVE_TEXT[input.objective]}.`,
    `Follow-up attempt: ${input.attempt} of ${PROACTIVE_MAX_ATTEMPTS}.`,
    `Channel: ${input.channel}. Messaging window: ${input.windowOpen === null ? 'no window' : input.windowOpen ? 'open' : 'closed'}.`,
    `Customer local time: ${input.localTime}.`,
    `Last messages:\n${historyText || '(none)'}`,
  ].join('\n\n');
  return { system, user };
}

// ── Base de datos ────────────────────────────────────────────────────────────

export interface FollowupRow {
  id: string;
  organization_id: string;
  agent_id: string;
  conversation_id: string;
  attempt: number;
  status: FollowupStatus;
  scheduled_for: string;
  channel: string;
}

async function finalize(
  id: string,
  status: Exclude<FollowupStatus, 'scheduled'>,
  fields: { reason?: string | null; stage?: string | null; messageId?: string | null; costUsd?: number | null } = {}
): Promise<void> {
  await query(
    `UPDATE agent_followups
     SET status = $2, reason = $3, stage = COALESCE($4, stage), message_id = COALESCE($5::uuid, message_id),
         llm_cost_usd = COALESCE($6::numeric, llm_cost_usd), decided_at = COALESCE(decided_at, NOW()),
         sent_at = CASE WHEN $2 = 'sent' THEN NOW() ELSE sent_at END
     WHERE id = $1`,
    [id, status, fields.reason ? fields.reason.slice(0, 200) : null, fields.stage ?? null, fields.messageId ?? null, fields.costUsd ?? null]
  );
}

// ── Cola (inyectable en pruebas) ─────────────────────────────────────────────

export interface FollowupQueueDeps {
  add: (jobId: string, followupId: string, delayMs: number) => Promise<void>;
  remove: (jobId: string) => Promise<void>;
}

async function defaultQueue(): Promise<FollowupQueueDeps> {
  const { followupQueue } = await import('../config/queues');
  return {
    add: async (jobId, followupId, delayMs) => {
      const previous = await followupQueue.getJob(jobId);
      if (previous) {
        try {
          await previous.remove();
        } catch {
          // Corriendo ahora: id único para no perder este intento (el worker reclama la fila, no duplica)
          await followupQueue.add('agent-followup', { followupId }, { jobId: `${jobId}-${Date.now()}`, delay: delayMs });
          return;
        }
      }
      await followupQueue.add('agent-followup', { followupId }, { jobId, delay: delayMs });
    },
    remove: async (jobId) => {
      const job = await followupQueue.getJob(jobId);
      if (!job) return;
      try {
        await job.remove();
      } catch {
        // Corriendo: verá la fila cancelada y no hará nada
      }
    },
  };
}

let queueOverride: FollowupQueueDeps | null = null;
/** Solo pruebas. */
export function setFollowupQueueForTests(deps: FollowupQueueDeps | null): void {
  queueOverride = deps;
}
async function queueDeps(): Promise<FollowupQueueDeps> {
  return queueOverride ?? defaultQueue();
}

// ── Cancelar ─────────────────────────────────────────────────────────────────

export type CancelReason =
  | 'customer_message'
  | 'owner_echo'
  | 'takeover'
  | 'snoozed'
  | 'closed'
  | 'agent_paused'
  | 'rescheduled'
  | 'opted_out'
  | 'disabled';

/** Cancela todo lo pendiente de una conversación (fila `cancelled` + quitar el job). Nunca lanza. */
export async function cancelConversationFollowups(conversationId: string, reason: CancelReason): Promise<number> {
  try {
    const r = await query<{ conversation_id: string; attempt: number }>(
      `UPDATE agent_followups SET status = 'cancelled', reason = $2, decided_at = NOW()
       WHERE conversation_id = $1 AND status = 'scheduled'
       RETURNING conversation_id, attempt`,
      [conversationId, reason]
    );
    if (r.rows.length) {
      const q = await queueDeps();
      for (const row of r.rows) await q.remove(followupJobId(row.conversation_id, row.attempt));
    }
    return r.rows.length;
  } catch (err) {
    console.error('[proactive] Cancel failed:', (err as Error).message);
    return 0;
  }
}

/** Pausar el agente en la Bandeja (o apagar la función): cancela lo pendiente de todas sus conversaciones. */
export async function cancelAgentFollowups(agentId: string, reason: CancelReason): Promise<number> {
  try {
    const r = await query<{ conversation_id: string; attempt: number }>(
      `UPDATE agent_followups SET status = 'cancelled', reason = $2, decided_at = NOW()
       WHERE agent_id = $1 AND status = 'scheduled'
       RETURNING conversation_id, attempt`,
      [agentId, reason]
    );
    if (r.rows.length) {
      const q = await queueDeps();
      for (const row of r.rows) await q.remove(followupJobId(row.conversation_id, row.attempt));
    }
    return r.rows.length;
  } catch (err) {
    console.error('[proactive] Cancel (agent) failed:', (err as Error).message);
    return 0;
  }
}

// ── Programar ────────────────────────────────────────────────────────────────

interface ScheduleContext {
  organizationId: string;
  agentId: string;
  conversationId: string;
  channel: string;
  config: ProactiveConfig;
  now: Date;
  lastAgentAt: Date;
  smartAt?: Date | null;
}

async function lastCustomerAtOf(conversationId: string): Promise<Date | null> {
  const r = await query<{ at: string | null }>(
    `SELECT MAX(created_at) AS at FROM messages WHERE conversation_id = $1 AND role = 'user'`,
    [conversationId]
  );
  return r.rows[0]?.at ? new Date(r.rows[0].at) : null;
}

/**
 * Programa el siguiente intento (el número que sigue a los ya usados; los cancelados no cuentan). Si la
 * ventana de WhatsApp ya estaría cerrada para el intento 1–2, lo deja `skipped` y pasa al siguiente.
 * Devuelve la fila programada, o null si no queda nada que programar.
 */
async function scheduleNext(ctx: ScheduleContext): Promise<{ id: string; attempt: number; at: Date } | null> {
  const used = await query<{ attempt: number | null; last_at: string | null }>(
    `SELECT MAX(attempt) AS attempt, MAX(COALESCE(sent_at, decided_at, scheduled_for)) AS last_at
     FROM agent_followups WHERE conversation_id = $1 AND status <> 'cancelled'`,
    [ctx.conversationId]
  );
  let attempt = (used.rows[0]?.attempt ?? 0) + 1;
  let previousAttemptAt = used.rows[0]?.last_at ? new Date(used.rows[0].last_at) : null;
  if (attempt > PROACTIVE_MAX_ATTEMPTS) return null;

  const tz = (await getOrgTimezone(ctx.organizationId)) ?? DEFAULT_PROACTIVE_TIMEZONE;
  const lastCustomerAt = await lastCustomerAtOf(ctx.conversationId);
  if (ctx.channel !== 'web' && ctx.channel !== 'telegram' && !lastCustomerAt) return null;

  let smartAt = ctx.smartAt ?? null;
  while (attempt <= PROACTIVE_MAX_ATTEMPTS) {
    const at = computeAttemptTime({
      attempt,
      preset: ctx.config.preset,
      now: ctx.now,
      lastAgentAt: ctx.lastAgentAt,
      lastCustomerAt,
      previousAttemptAt,
      smartAt,
      tz,
      quietHours: ctx.config.quiet_hours,
    });
    const verdict = windowVerdict(ctx.channel, attempt, lastCustomerAt, at);
    if (!verdict.ok && verdict.reason === 'window_closed') {
      // Instagram/Messenger: nada más. WhatsApp 1–2: se registra omitido y se pasa al siguiente.
      if (!verdict.nextAttempt) return null;
      await query(
        `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, attempt, status, scheduled_for, decided_at, reason, channel, kind)
         VALUES ($1, $2, $3, $4, 'skipped', $5, NOW(), 'window_closed', $6, 'text')
         ON CONFLICT DO NOTHING`,
        [ctx.organizationId, ctx.agentId, ctx.conversationId, attempt, at.toISOString(), ctx.channel]
      );
      previousAttemptAt = null;
      smartAt = null;
      attempt += 1;
      continue;
    }
    // template_pending_web99 se programa igual: al vencer se registra omitido (web-99 lo completa)
    const kind = !verdict.ok && verdict.reason === 'template_pending_web99' ? 'template' : 'text';
    const ins = await query<{ id: string }>(
      `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, attempt, status, scheduled_for, channel, kind)
       VALUES ($1, $2, $3, $4, 'scheduled', $5, $6, $7)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [ctx.organizationId, ctx.agentId, ctx.conversationId, attempt, at.toISOString(), ctx.channel, kind]
    );
    const id = ins.rows[0]?.id;
    if (!id) return null; // otro proceso lo programó a la vez (índice único)
    const q = await queueDeps();
    await q.add(followupJobId(ctx.conversationId, attempt), id, Math.max(at.getTime() - Date.now(), 0));
    return { id, attempt, at };
  }
  return null;
}

export interface AgentRepliedInput {
  conversationId: string;
  agentId: string;
  organizationId: string;
  channel: string;
  /** El plan de la organización (para `limitsForAgent`). */
  plan: string;
  partnerDemoOf: string | null;
  now?: Date;
}

/**
 * Lo llama el worker de mensajes al final de `processMessage` (también en `pendingReply`). Si todo lo
 * permite, cancela lo pendiente de la conversación y programa el siguiente intento. Nunca lanza.
 */
export async function onAgentReplied(input: AgentRepliedInput): Promise<void> {
  try {
    if (!isProactiveFollowupsEnabled()) return;
    if (!isProactiveChannel(input.channel)) return;
    if (!limitsForAgent(input.plan, { partner_demo_of: input.partnerDemoOf }).proactiveFollowups) return;
    const r = await query<{ proactive_config: unknown }>(
      'SELECT proactive_config FROM agents WHERE id = $1 AND organization_id = $2',
      [input.agentId, input.organizationId]
    );
    const config = normalizeProactiveConfig(r.rows[0]?.proactive_config);
    if (!config.enabled) return;
    await cancelConversationFollowups(input.conversationId, 'rescheduled');
    const now = input.now ?? new Date();
    const scheduled = await scheduleNext({
      organizationId: input.organizationId,
      agentId: input.agentId,
      conversationId: input.conversationId,
      channel: input.channel,
      config,
      now,
      lastAgentAt: now,
    });
    if (scheduled) {
      console.log(`[proactive] Scheduled attempt ${scheduled.attempt} for ${input.conversationId} at ${scheduled.at.toISOString()}`);
    }
  } catch (err) {
    console.error('[proactive] Scheduling failed:', (err as Error).message);
  }
}

// ── Ejecutar un intento ──────────────────────────────────────────────────────

export interface RunDeps {
  now: () => Date;
  /** Una llamada a la IA. Por defecto `chat()` con Haiku 5.5. */
  decide: (params: { system: string; user: string; byoApiKey?: string }) => Promise<ChatResponse>;
  send: (conv: ChannelSendConversation, conversationId: string, agentId: string, text: string) => Promise<SendOutcome | null>;
}

export const defaultRunDeps: RunDeps = {
  now: () => new Date(),
  decide: ({ system, user, byoApiKey }) =>
    chat({
      provider: 'anthropic',
      model: PROACTIVE_DECISION_MODEL,
      system,
      messages: [{ role: 'user', content: user }],
      temperature: 0.3,
      maxTokens: 500,
      byoApiKey,
    }),
  send: sendToChannel,
};

export type RunOutcome =
  | 'not_found'
  | 'not_due'
  | 'sent'
  | 'skipped'
  | 'cancelled'
  | 'failed';

interface RunContextRow {
  conv_status: string;
  channel: string;
  contact_id: string | null;
  snoozed_until: string | null;
  human_active_until: string | null;
  handoff_active: boolean;
  inbox_paused_at: string | null;
  agent_status: string;
  system_prompt: string;
  proactive_config: unknown;
  partner_demo_of: string | null;
  llm_provider: string;
  llm_model: string;
  opted_out_at: string | null;
  last_role: string | null;
  last_at: string | null;
}

/**
 * Las reglas duras, sin IA. Devuelve el motivo para omitir (o `customer_last`, que cancela: la conversación
 * no está quieta), o null si se puede seguir.
 */
export function hardRuleReason(
  c: Pick<
    RunContextRow,
    'conv_status' | 'snoozed_until' | 'human_active_until' | 'handoff_active' | 'inbox_paused_at' | 'opted_out_at' | 'last_role' | 'agent_status'
  > & { planAllows: boolean; enabled: boolean; channel: string; attempt: number },
  now: Date
): string | null {
  if (!c.planAllows) return 'plan';
  if (!c.enabled) return 'disabled';
  if (!isProactiveChannel(c.channel)) return 'channel';
  if (c.agent_status === 'draft') return 'agent_unpublished';
  if (c.conv_status === 'closed') return 'closed';
  if (c.conv_status === 'human_takeover') return 'human_takeover';
  if (c.snoozed_until && new Date(c.snoozed_until).getTime() > now.getTime()) return 'snoozed';
  if (c.human_active_until && new Date(c.human_active_until).getTime() > now.getTime()) return 'owner_active';
  if (c.inbox_paused_at) return 'agent_paused';
  if (c.handoff_active) return 'handoff_active';
  if (c.opted_out_at) return 'opted_out';
  if (c.last_role === 'user') return 'customer_last';
  if (c.attempt > PROACTIVE_MAX_ATTEMPTS) return 'max_attempts';
  return null;
}

/** Reclama la fila (una sola ejecución aunque el job y el barrido coincidan). */
async function claim(followupId: string): Promise<FollowupRow | null> {
  const r = await query<FollowupRow>(
    `UPDATE agent_followups SET decided_at = NOW()
     WHERE id = $1 AND status = 'scheduled' AND (decided_at IS NULL OR decided_at < NOW() - INTERVAL '10 minutes')
     RETURNING id, organization_id, agent_id, conversation_id, attempt, status, scheduled_for, channel`,
    [followupId]
  );
  return r.rows[0] ?? null;
}

function emitAssistantMessage(
  organizationId: string,
  conversationId: string,
  msg: { id: string; content: string; createdAt: string; metadata: Record<string, unknown> }
): void {
  try {
    const io = getIO();
    const payload = { conversationId, messages: [{ id: msg.id, role: 'assistant', content: msg.content, metadata: msg.metadata, createdAt: msg.createdAt }] };
    io.to(`org:${organizationId}`).emit('message:new', payload);
    io.to(`conv:${conversationId}`).emit('message:new', payload);
    io.to(`org:${organizationId}`).emit('conversation:update', {
      conversationId,
      lastMessage: msg.content.slice(0, 100),
      updatedAt: new Date().toISOString(),
    });
  } catch {
    // WebSocket sin iniciar (pruebas, scripts)
  }
}

function localTimeLabel(at: Date, tz: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    weekday: 'long',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'shortOffset',
  }).format(at);
}

/** Ejecuta un intento vencido. Idempotente: si la fila ya no está `scheduled`, no hace nada. */
export async function runFollowup(followupId: string, deps: RunDeps = defaultRunDeps): Promise<RunOutcome> {
  const now = deps.now();
  const row = await claim(followupId);
  if (!row) return 'not_found';
  if (new Date(row.scheduled_for).getTime() > now.getTime() + 60_000) {
    // Llegó antes de tiempo (reloj o barrido): se libera
    await query('UPDATE agent_followups SET decided_at = NULL WHERE id = $1', [row.id]);
    return 'not_due';
  }

  const ctxResult = await query<RunContextRow>(
    `SELECT c.status AS conv_status, c.channel, c.contact_id, c.snoozed_until, c.human_active_until,
            ${HANDOFF_ACTIVE_SQL} AS handoff_active,
            a.inbox_paused_at, a.status AS agent_status, a.system_prompt, a.proactive_config, a.partner_demo_of,
            a.llm_provider, a.llm_model,
            ct.proactive_opted_out_at AS opted_out_at,
            lm.role AS last_role, lm.created_at AS last_at
     FROM conversations c
     JOIN agents a ON a.id = c.agent_id
     LEFT JOIN contacts ct ON ct.id = c.contact_id
     LEFT JOIN LATERAL (
       SELECT role, created_at FROM messages m WHERE m.conversation_id = c.id AND m.role IN ('user', 'assistant')
       ORDER BY created_at DESC LIMIT 1
     ) lm ON true
     WHERE c.id = $1 AND c.organization_id = $2`,
    [row.conversation_id, row.organization_id]
  );
  const ctx = ctxResult.rows[0];
  if (!ctx) {
    await finalize(row.id, 'cancelled', { reason: 'conversation_missing' });
    return 'cancelled';
  }

  const orgResult = await query<ReplyGateOrg & { byo_anthropic_key_encrypted: string | null }>(SQL_REPLY_GATE_ORG, [row.organization_id]);
  const org = orgResult.rows[0];
  const plan = org?.plan ?? 'solo';
  const config = normalizeProactiveConfig(ctx.proactive_config);
  const planAllows = limitsForAgent(plan, { partner_demo_of: ctx.partner_demo_of }).proactiveFollowups;

  const hard = hardRuleReason(
    {
      ...ctx,
      planAllows,
      enabled: config.enabled && isProactiveFollowupsEnabled(),
      channel: ctx.channel,
      attempt: row.attempt,
    },
    now
  );
  if (hard === 'customer_last') {
    // No está quieta: la atiende el flujo normal. No consume el intento.
    await finalize(row.id, 'cancelled', { reason: 'customer_message' });
    return 'cancelled';
  }
  if (hard) {
    await finalize(row.id, 'skipped', { reason: hard });
    return 'skipped';
  }

  // replyGate: la misma puerta que el worker (suspendida, límite del plan o del demo)
  const providerRow = await query<{ llm_provider: string; llm_model: string; partner_demo_of: string | null }>(SQL_REPLY_GATE_PROVIDER, [
    row.agent_id,
    row.organization_id,
  ]);
  const gateRow = providerRow.rows[0];
  const gateProvider = gateRow ? resolveAgentLlmModel(gateRow.llm_provider, gateRow.llm_model).provider : undefined;
  const isDemoAgent = !!ctx.partner_demo_of;
  const gate = await replyGate(row.organization_id, org, gateProvider, undefined, { agentId: isDemoAgent ? row.agent_id : null });
  if (gate.kind !== 'ok') {
    await finalize(row.id, 'skipped', { reason: gate.kind === 'suspended' ? 'org_suspended' : 'usage_limit' });
    return 'skipped';
  }

  // Ventana del canal
  const lastCustomerAt = await lastCustomerAtOf(row.conversation_id);
  const verdict = windowVerdict(ctx.channel, row.attempt, lastCustomerAt, now);
  if (!verdict.ok) {
    await finalize(row.id, 'skipped', { reason: verdict.reason });
    if (verdict.nextAttempt) await scheduleAfter(row, config, now, null);
    return 'skipped';
  }

  // Decisión de la IA (una sola llamada)
  const tz = (await getOrgTimezone(row.organization_id)) ?? DEFAULT_PROACTIVE_TIMEZONE;
  const hist = await query<{ role: string; content: string }>(
    `SELECT role, content FROM (
       SELECT role, content, created_at FROM messages
       WHERE conversation_id = $1 AND role IN ('user', 'assistant')
       ORDER BY created_at DESC LIMIT 20
     ) t ORDER BY created_at ASC`,
    [row.conversation_id]
  );
  const prompt = buildDecisionPrompt({
    agentPrompt: summarizeAgentPrompt(ctx.system_prompt ?? ''),
    objective: config.objective,
    attempt: row.attempt,
    channel: ctx.channel,
    windowOpen: verdict.windowOpen,
    localTime: localTimeLabel(now, tz),
    history: hist.rows,
  });

  // BYO (Enterprise): la decisión usa Anthropic; si la clave propia cubre Anthropic, se usa esa
  let byoApiKey: string | undefined;
  if (org && byoCoversProvider(plan, 'anthropic', org) && org.byo_anthropic_key_encrypted) {
    try {
      const { decrypt } = await import('../config/encryption');
      byoApiKey = decrypt(org.byo_anthropic_key_encrypted);
    } catch {
      byoApiKey = undefined;
    }
  }

  let response: ChatResponse;
  try {
    response = await deps.decide({ ...prompt, byoApiKey });
  } catch (err) {
    console.error(`[proactive] Decision failed for ${row.conversation_id}:`, (err as Error).message);
    await finalize(row.id, 'failed', { reason: 'llm_error' });
    return 'failed';
  }
  const costUsd = response.usage.costUsd ?? null;
  const decision = parseDecision(response.content);
  if (!decision) {
    await finalize(row.id, 'failed', { reason: 'invalid_ai_output', costUsd });
    return 'failed';
  }

  if (decision.opted_out) {
    if (ctx.contact_id) {
      await query('UPDATE contacts SET proactive_opted_out_at = COALESCE(proactive_opted_out_at, NOW()) WHERE id = $1', [ctx.contact_id]);
    }
    await finalize(row.id, 'skipped', { reason: 'opted_out', stage: decision.stage, costUsd });
    await cancelConversationFollowups(row.conversation_id, 'opted_out');
    return 'skipped';
  }

  const smartAt = parseSmartTime(decision.customer_said_when, now);

  if (!decision.should_send) {
    await finalize(row.id, 'skipped', { reason: `ai: ${decision.reason}`, stage: decision.stage, costUsd });
    await scheduleAfter(row, config, now, smartAt);
    return 'skipped';
  }

  // B3: envío dentro de la ventana
  const text = decision.message.trim();
  const metadata: Record<string, unknown> = {
    proactive: { attempt: row.attempt, followupId: row.id },
    model: PROACTIVE_DECISION_MODEL,
  };
  const saved = await query<{ id: string; created_at: string }>(
    `INSERT INTO messages (conversation_id, role, content, metadata) VALUES ($1, 'assistant', $2, $3) RETURNING id, created_at`,
    [row.conversation_id, text, JSON.stringify(metadata)]
  );
  const msg = saved.rows[0]!;
  await query(
    `UPDATE conversations SET last_message_at = NOW(), message_count = message_count + 1, updated_at = NOW() WHERE id = $1`,
    [row.conversation_id]
  );
  emitAssistantMessage(row.organization_id, row.conversation_id, { id: msg.id, content: text, createdAt: msg.created_at, metadata });

  const outcome = await deps.send({ channel: ctx.channel, contact_id: ctx.contact_id }, row.conversation_id, row.agent_id, text);
  if (outcome) await recordSendOutcome(msg.id, outcome);

  // Uso: la misma regla del paso 12 del worker (1 mensaje del plan; WhatsApp suma su contador de Meta)
  if (isDemoAgent) await incrementDemoMessages(row.agent_id);
  else if (!gate.byoCovered) await incrementMessages(row.organization_id);
  if (ctx.channel === 'whatsapp') await incrementWhatsAppMessages(row.organization_id);

  if (outcome && !outcome.ok) {
    const perUser = outcome.error.code === META_PER_USER_LIMIT_CODE;
    await finalize(row.id, 'failed', {
      reason: perUser ? 'meta_per_user_limit' : 'send_failed',
      stage: decision.stage,
      messageId: msg.id,
      costUsd,
    });
    return 'failed';
  }

  await finalize(row.id, 'sent', { reason: decision.reason, stage: decision.stage, messageId: msg.id, costUsd });
  await recordEventSafe({
    organizationId: row.organization_id,
    conversationId: row.conversation_id,
    type: 'proactive_followup_sent',
    data: { attempt: row.attempt, followupId: row.id },
  });
  await scheduleAfter(row, config, now, smartAt);
  return 'sent';
}

async function scheduleAfter(row: FollowupRow, config: ProactiveConfig, now: Date, smartAt: Date | null): Promise<void> {
  if (row.attempt >= PROACTIVE_MAX_ATTEMPTS) return;
  try {
    await scheduleNext({
      organizationId: row.organization_id,
      agentId: row.agent_id,
      conversationId: row.conversation_id,
      channel: row.channel,
      config,
      now,
      lastAgentAt: now,
      smartAt,
    });
  } catch (err) {
    console.error('[proactive] Scheduling the next attempt failed:', (err as Error).message);
  }
}

// ── Barrido (red de seguridad) ───────────────────────────────────────────────

/**
 * Filas `scheduled` vencidas sin job (por ejemplo tras un reinicio de Redis). `hasJob` dice si BullMQ
 * todavía lo tiene; si no, se ejecuta aquí.
 */
export async function sweepDueFollowups(
  hasJob: (jobId: string) => Promise<boolean>,
  deps: RunDeps = defaultRunDeps,
  limit = 100
): Promise<number> {
  if (!isProactiveFollowupsEnabled()) return 0;
  const due = await query<{ id: string; conversation_id: string; attempt: number }>(
    `SELECT id, conversation_id, attempt FROM agent_followups
     WHERE status = 'scheduled' AND scheduled_for <= NOW() - INTERVAL '2 minutes'
       AND (decided_at IS NULL OR decided_at < NOW() - INTERVAL '10 minutes')
     ORDER BY scheduled_for ASC LIMIT $1`,
    [limit]
  );
  let ran = 0;
  for (const r of due.rows) {
    if (await hasJob(followupJobId(r.conversation_id, r.attempt))) continue;
    try {
      await runFollowup(r.id, deps);
      ran += 1;
    } catch (err) {
      console.error('[proactive] Sweep run failed:', (err as Error).message);
    }
  }
  return ran;
}
