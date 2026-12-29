/**
 * web-96: coexistencia de WhatsApp (A4). El dueño responde desde la app WhatsApp Business y el agente calla.
 *
 * Flujo:
 *   eco del dueño (`smb_message_echoes`) → mensaje `human` (`source: business_app`) en la conversación
 *   → `conversations.human_active_until = ahora + X min` → job retrasado `human-idle:{conversación}`
 *   → al vencer: si lo último es del cliente y nadie le respondió, el agente responde una vez a todo lo
 *     pendiente por el flujo de siempre (`processMessage` con `pendingReply`).
 *
 * Solo agentes con `whatsapp_config.connection_mode = 'coexistence'`: para los demás nunca se fija la
 * ventana, y `human_active_until` queda NULL (el worker se comporta igual que antes).
 * Solo el campo `smb_message_echoes` crea mensajes `human`: un `history` con `message_echoes` (datos de los
 * archivos del historial) nunca pasa por aquí.
 *
 * Nunca se registran teléfonos ni textos en los logs.
 */
import { query as dbQuery } from '../config/database';
import { getIO } from '../config/websocket';
import { HANDOFF_ACTIVE_SQL } from './inbox-query.service';
import { historyMessageContent, normalizeWaPhone } from './coexistence-import.service';
import { checkContactLimit } from './contact.service';
import { notifyContactLimitReached } from './usage.service';
import { isOwnWamid } from './own-wamids';
import { notRevokedSql } from './team-messages';
import { withOrgOf } from './org-lookup.service';

export const HUMAN_IDLE_MINUTES = { default: 10, min: 3, max: 60 } as const;
export const HUMAN_IDLE_OPTIONS = [3, 5, 10, 15, 30, 60] as const;
// BullMQ no acepta ':' en un id propio: el job `human-idle:{id}` del plan se llama `human-idle-{id}`
export const HUMAN_IDLE_JOB_PREFIX = 'human-idle-';

/** Minutos de la ventana: `whatsapp_config.human_idle_minutes`, 10 por defecto, acotado a 3–60. */
export function humanIdleMinutes(cfg: Record<string, unknown> | null | undefined): number {
  const raw = Number(cfg?.['human_idle_minutes']);
  if (!Number.isFinite(raw) || raw <= 0) return HUMAN_IDLE_MINUTES.default;
  return Math.min(Math.max(Math.round(raw), HUMAN_IDLE_MINUTES.min), HUMAN_IDLE_MINUTES.max);
}

export function isCoexistenceConfig(cfg: Record<string, unknown> | null | undefined): boolean {
  return cfg?.['connection_mode'] === 'coexistence';
}

type QueryFn = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<{ rows: T[]; rowCount: number | null }>;

export interface EchoDeps {
  query: QueryFn;
  /** Socket a la sala de la organización y a la de la conversación. */
  emit: (orgId: string, conversationId: string, event: string, payload: Record<string, unknown>) => void;
  /** Programa (o reprograma) `human-idle:{conversationId}` para `at`. */
  scheduleHumanIdle: (job: HumanIdleJob, at: Date) => Promise<void>;
  isOwnWamid: (wamid: string) => Promise<boolean>;
  checkContactLimit: typeof checkContactLimit;
  notifyContactLimitReached: typeof notifyContactLimitReached;
  now: () => Date;
}

export interface HumanIdleJob {
  conversationId: string;
  agentId: string;
  organizationId: string;
}

export const defaultEchoDeps: EchoDeps = {
  query: dbQuery,
  emit: (orgId, conversationId, event, payload) => {
    try {
      const io = getIO();
      io.to(`org:${orgId}`).emit(event, payload);
      if (event === 'message:new') io.to(`conv:${conversationId}`).emit(event, payload);
    } catch {
      // WebSocket sin iniciar (pruebas, scripts)
    }
  },
  scheduleHumanIdle: async (job, at) => {
    const { scheduleHumanIdleJob } = await import('../workers/human-idle.worker');
    await scheduleHumanIdleJob(job, at);
  },
  isOwnWamid,
  checkContactLimit,
  notifyContactLimitReached,
  now: () => new Date(),
};

/**
 * web-98: cuando el dueño escribe desde el celular (eco de coexistencia), el seguimiento proactivo
 * programado de esa conversación se cancela. Nunca lanza.
 */
export async function cancelProactiveFollowUp(conversationId: string): Promise<void> {
  const { cancelConversationFollowups } = await import('./proactive-followup.service');
  await cancelConversationFollowups(conversationId, 'owner_echo');
}

// ── Ecos ─────────────────────────────────────────────────────────────────────

interface EchoValue {
  contacts?: Array<{ wa_id?: unknown; user_id?: unknown }>;
  message_echoes?: Array<Record<string, unknown> & { id?: unknown; to?: unknown; to_user_id?: unknown; timestamp?: unknown; type?: unknown }>;
}

interface PayloadRow {
  id: string;
  organization_id: string;
  agent_id: string;
  field: string;
  payload: EchoValue;
  processed_at: string | null;
}

interface AgentRow {
  id: string;
  organization_id: string;
  whatsapp_config: Record<string, unknown> | null;
}

export type EchoOutcome =
  | 'saved'
  | 'own_message'
  | 'duplicate'
  | 'no_phone'
  | 'no_id'
  | 'not_coexistence'
  // web-97: ecos que no crean mensaje (edición, reacción, eliminación)
  | 'edited'
  | 'reacted'
  | 'revoked'
  | 'window_only'
  | 'no_conversation';

export interface EchoResult {
  outcomes: EchoOutcome[];
}

/** Teléfono del cliente: `to`, o el `wa_id` del contacto (el de igual `user_id`, o el único). */
export function echoCustomerPhone(echo: { to?: unknown; to_user_id?: unknown }, contacts: EchoValue['contacts']): string | null {
  const direct = normalizeWaPhone(echo.to);
  if (direct) return direct;
  const list = Array.isArray(contacts) ? contacts : [];
  const byUser = typeof echo.to_user_id === 'string' ? list.find((c) => c.user_id === echo.to_user_id) : undefined;
  const pick = byUser ?? (list.length === 1 ? list[0] : undefined);
  return normalizeWaPhone(pick?.wa_id);
}

function echoTime(raw: unknown, now: Date): Date {
  const sec = Number(raw);
  if (!Number.isFinite(sec) || sec <= 0) return now;
  return new Date(Math.min(sec * 1000, now.getTime()));
}

/** Contacto por teléfono (mismo criterio que el flujo entrante: organización + teléfono). */
async function contactFor(deps: EchoDeps, agent: AgentRow, phone: string): Promise<string> {
  const existing = await deps.query<{ id: string }>(
    'SELECT id FROM contacts WHERE organization_id = $1 AND phone = $2 LIMIT 1',
    [agent.organization_id, phone],
  );
  if (existing.rows[0]) {
    await deps.query('UPDATE contacts SET agent_id = COALESCE(agent_id, $1), updated_at = NOW() WHERE id = $2', [agent.id, existing.rows[0].id]);
    return existing.rows[0].id;
  }
  const created = await deps.query<{ id: string }>(
    `INSERT INTO contacts (organization_id, agent_id, phone, source_channel, created_at, updated_at)
     VALUES ($1, $2, $3, 'whatsapp', NOW(), NOW()) RETURNING id`,
    [agent.organization_id, agent.id, phone],
  );
  deps
    .checkContactLimit(agent.organization_id, agent.id)
    .then((res) => {
      if (!res.allowed) {
        deps.notifyContactLimitReached(agent.organization_id, res.current, res.limit, res.demoAgentId).catch((err: unknown) =>
          console.error('[coexistence-echo] Failed to notify over-limit:', (err as Error).message),
        );
      }
    })
    .catch((err: unknown) => console.error('[coexistence-echo] Failed to check contact limit:', (err as Error).message));
  return created.rows[0]!.id;
}

/**
 * Conversación de WhatsApp abierta con el criterio de `processInboundValue` (agente, contacto, canal,
 * `wa_from`). Si no hay (o quedó cerrada), una nueva como la crearía un mensaje entrante.
 */
async function conversationFor(deps: EchoDeps, agent: AgentRow, contactId: string, phone: string): Promise<string> {
  const open = await deps.query<{ id: string }>(
    `SELECT id FROM conversations
     WHERE agent_id = $1 AND contact_id = $2 AND channel = 'whatsapp' AND status != 'closed'
       AND (channel_metadata->>'wa_from' IS NULL OR channel_metadata->>'wa_from' = $3)
     ORDER BY created_at DESC
     LIMIT 1`,
    [agent.id, contactId, phone],
  );
  if (open.rows[0]) {
    await deps.query(
      `UPDATE conversations
          SET channel_metadata = COALESCE(channel_metadata, '{}'::jsonb) || jsonb_build_object('wa_from', $1::text)
        WHERE id = $2 AND (channel_metadata->>'wa_from') IS NULL`,
      [phone, open.rows[0].id],
    );
    return open.rows[0].id;
  }
  const created = await deps.query<{ id: string }>(
    `INSERT INTO conversations (organization_id, agent_id, contact_id, channel, status, channel_metadata, created_at, updated_at)
     VALUES ($1, $2, $3, 'whatsapp', 'active', jsonb_build_object('wa_from', $4::text), NOW(), NOW())
     RETURNING id`,
    [agent.organization_id, agent.id, contactId, phone],
  );
  return created.rows[0]!.id;
}

/**
 * web-97: alarga la ventana del dueño (solo se alarga), avisa a la Bandeja y reprograma el vencimiento.
 * `countMessage`: el eco creó un mensaje (suma a `message_count` y mueve `last_message_at`).
 */
async function extendOwnerWindow(
  deps: EchoDeps,
  agent: AgentRow,
  conversationId: string,
  opts: { messageAt?: string; lastMessage?: string } = {},
): Promise<Date> {
  const now = deps.now();
  const minutes = humanIdleMinutes(agent.whatsapp_config);
  const until = new Date(now.getTime() + minutes * 60_000);
  const counted = opts.messageAt !== undefined;
  const upd = await deps.query<{ human_active_until: string }>(
    `UPDATE conversations
        SET last_message_at = CASE WHEN $4 THEN GREATEST(COALESCE(last_message_at, $2::timestamptz), $2::timestamptz) ELSE last_message_at END,
            message_count = message_count + CASE WHEN $4 THEN 1 ELSE 0 END,
            human_active_until = GREATEST(COALESCE(human_active_until, $3), $3),
            updated_at = NOW()
      WHERE id = $1
      RETURNING human_active_until`,
    [conversationId, opts.messageAt ?? now, until, counted],
  );
  const activeUntil = new Date(upd.rows[0]?.human_active_until ?? until);
  deps.emit(agent.organization_id, conversationId, 'conversation:update', {
    conversationId,
    ...(opts.lastMessage !== undefined ? { lastMessage: opts.lastMessage.slice(0, 100) } : {}),
    humanActiveUntil: activeUntil.toISOString(),
    updatedAt: now.toISOString(),
  });
  await deps.scheduleHumanIdle({ conversationId, agentId: agent.id, organizationId: agent.organization_id }, activeUntil);
  // El seguimiento proactivo (web-98+) se cancela cuando el dueño atiende
  await cancelProactiveFollowUp(conversationId);
  return activeUntil;
}

interface OriginalRow {
  id: string;
  conversation_id: string;
  metadata: Record<string, unknown> | null;
}

/** El mensaje original por su id de Meta, dentro de las conversaciones de este agente. */
async function findOriginal(deps: EchoDeps, agent: AgentRow, wamid: unknown): Promise<OriginalRow | null> {
  if (typeof wamid !== 'string' || !wamid) return null;
  const r = await deps.query<OriginalRow>(
    `SELECT m.id, m.conversation_id, m.metadata FROM messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE c.agent_id = $1 AND m.external_id = $2
     ORDER BY m.created_at DESC LIMIT 1`,
    [agent.id, wamid],
  );
  return r.rows[0] ?? null;
}

/** Conversación abierta existente para el teléfono (sin crear contacto ni conversación). */
async function existingConversationFor(deps: EchoDeps, agent: AgentRow, phone: string | null): Promise<string | null> {
  if (!phone) return null;
  const r = await deps.query<{ id: string }>(
    `SELECT c.id FROM conversations c JOIN contacts co ON co.id = c.contact_id
     WHERE c.agent_id = $1 AND co.organization_id = $2 AND co.phone = $3 AND c.channel = 'whatsapp' AND c.status != 'closed'
       AND (c.channel_metadata->>'wa_from' IS NULL OR c.channel_metadata->>'wa_from' = $3)
     ORDER BY c.created_at DESC LIMIT 1`,
    [agent.id, agent.organization_id, phone],
  );
  return r.rows[0]?.id ?? null;
}

function emitMessageUpdate(deps: EchoDeps, agent: AgentRow, conversationId: string, messageId: string, fields: Record<string, unknown>): void {
  deps.emit(agent.organization_id, conversationId, 'message:update', { conversationId, messageId, ...fields });
}

/**
 * web-97: edición, reacción y eliminación desde la app (Meta, referencia de `smb_message_echoes`):
 *   edit   → `{ type: 'edit', edit: { original_message_id, message: { type, text|image|… } } }`
 *   revoke → `{ type: 'revoke', revoke: { original_message_id } }`
 *   reaction (no documentado para ecos; mismo formato que el webhook `messages`):
 *            `{ type: 'reaction', reaction: { message_id, emoji? } }` (sin `emoji` = quitó la reacción)
 * Nunca crean un mensaje nuevo; siempre alargan la ventana del dueño. Devuelve null si no es uno de esos tipos.
 */
async function processActionEcho(
  deps: EchoDeps,
  agent: AgentRow,
  echo: NonNullable<EchoValue['message_echoes']>[number],
  contacts: EchoValue['contacts'],
): Promise<EchoOutcome | null> {
  const type = echo.type;
  if (type !== 'edit' && type !== 'revoke' && type !== 'reaction') return null;
  const obj = (echo[type] ?? {}) as Record<string, unknown>;
  const originalId = type === 'reaction' ? obj['message_id'] : obj['original_message_id'];
  const original = await findOriginal(deps, agent, originalId);
  const conversationId = original?.conversation_id ?? (await existingConversationFor(deps, agent, echoCustomerPhone(echo, contacts)));
  if (!conversationId) return 'no_conversation';

  let outcome: EchoOutcome = 'window_only';
  if (original) {
    const now = deps.now().toISOString();
    if (type === 'edit') {
      const inner = (obj['message'] ?? {}) as Parameters<typeof historyMessageContent>[0];
      const { content } = historyMessageContent(inner);
      const patch = { edited: true, edited_at: now };
      const r = await deps.query<{ metadata: Record<string, unknown> }>(
        `UPDATE messages SET content = $2, metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb WHERE id = $1 RETURNING metadata`,
        [original.id, content, JSON.stringify(patch)],
      );
      emitMessageUpdate(deps, agent, conversationId, original.id, { content, metadata: r.rows[0]?.metadata ?? patch });
      outcome = 'edited';
    } else if (type === 'revoke') {
      const patch = { revoked: true, revoked_at: now };
      const r = await deps.query<{ metadata: Record<string, unknown> }>(
        `UPDATE messages SET metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb WHERE id = $1 RETURNING metadata`,
        [original.id, JSON.stringify(patch)],
      );
      emitMessageUpdate(deps, agent, conversationId, original.id, { metadata: r.rows[0]?.metadata ?? patch });
      outcome = 'revoked';
    } else {
      const emoji = typeof obj['emoji'] === 'string' ? obj['emoji'].slice(0, 16) : '';
      // Una reacción por autor (el dueño): reemplaza la anterior; sin emoji, la quita
      const reactions = emoji ? { business_app: emoji } : {};
      const r = await deps.query<{ metadata: Record<string, unknown> }>(
        `UPDATE messages
            SET metadata = COALESCE(metadata, '{}'::jsonb)
                || jsonb_build_object('reactions', (COALESCE(metadata->'reactions', '{}'::jsonb) - 'business_app') || $2::jsonb)
          WHERE id = $1 RETURNING metadata`,
        [original.id, JSON.stringify(reactions)],
      );
      emitMessageUpdate(deps, agent, conversationId, original.id, { metadata: r.rows[0]?.metadata ?? {} });
      outcome = 'reacted';
    }
  }
  await extendOwnerWindow(deps, agent, conversationId);
  return outcome;
}

async function processOneEcho(
  deps: EchoDeps,
  agent: AgentRow,
  echo: NonNullable<EchoValue['message_echoes']>[number],
  contacts: EchoValue['contacts'],
): Promise<EchoOutcome> {
  const wamid = typeof echo.id === 'string' && echo.id ? echo.id : null;
  if (!wamid) return 'no_id';

  // 1. Guardia anti-bucle: lo envió GenSmart por la API (fila con ese external_id, o wamid recién enviado)
  const own = await deps.query<{ source: string | null }>(
    `SELECT m.metadata->>'source' AS source FROM messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE c.agent_id = $1 AND m.external_id = $2 LIMIT 1`,
    [agent.id, wamid],
  );
  if (own.rows[0]) return own.rows[0].source === 'business_app' ? 'duplicate' : 'own_message';
  if (await deps.isOwnWamid(wamid)) return 'own_message';

  // web-97: edición, reacción o eliminación: no crean mensaje
  const action = await processActionEcho(deps, agent, echo, contacts);
  if (action) return action;

  // 2. Cliente
  const phone = echoCustomerPhone(echo, contacts);
  if (!phone) {
    console.warn(`[coexistence-echo] Echo without customer phone skipped (agent ${agent.id})`);
    return 'no_phone';
  }

  // 3. Contacto y conversación
  const contactId = await contactFor(deps, agent, phone);
  const conversationId = await conversationFor(deps, agent, contactId, phone);

  // 4. Mensaje del dueño (sin cuota ni contador de WhatsApp: es gratis para el negocio)
  const now = deps.now();
  const { content, mediaPlaceholder } = historyMessageContent(echo as Parameters<typeof historyMessageContent>[0]);
  const metadata: Record<string, unknown> = { source: 'business_app' };
  if (mediaPlaceholder) metadata['media_placeholder'] = true;
  const inserted = await deps.query<{ id: string; created_at: string }>(
    `INSERT INTO messages (conversation_id, role, content, metadata, external_id, created_at)
     SELECT $1, 'human', $2, $3::jsonb, $4, $5
     WHERE NOT EXISTS (SELECT 1 FROM messages WHERE conversation_id = $1 AND external_id = $4)
     RETURNING id, created_at`,
    [conversationId, content, JSON.stringify(metadata), wamid, echoTime(echo.timestamp, now)],
  );
  const row = inserted.rows[0];
  if (!row) return 'duplicate';

  deps.emit(agent.organization_id, conversationId, 'message:new', {
    conversationId,
    messages: [{ id: row.id, role: 'human', content, metadata, createdAt: row.created_at }],
  });

  // 5 a 8. Conversación al día, ventana del dueño (solo se alarga), vencimiento y seguimiento proactivo
  await extendOwnerWindow(deps, agent, conversationId, { messageAt: row.created_at, lastMessage: content });
  return 'saved';
}

/**
 * Procesa una fila `smb_message_echoes` de `coexistence_sync_payloads` en el momento en que llega.
 * Marca `processed_at`; un error deja la fila sin procesar con el nombre del error (nunca datos personales).
 */
export async function processEchoPayload(payloadId: string, deps: EchoDeps = defaultEchoDeps): Promise<EchoResult> {
  // web-111: con la organización del número
  return withOrgOf('coexistencePayload', payloadId, () => processEchoPayloadInOrg(payloadId, deps));
}

async function processEchoPayloadInOrg(payloadId: string, deps: EchoDeps): Promise<EchoResult> {
  const r = await deps.query<PayloadRow>(
    `SELECT id, organization_id, agent_id, field, payload, processed_at FROM coexistence_sync_payloads WHERE id = $1`,
    [payloadId],
  );
  const row = r.rows[0];
  // Solo ecos de verdad: `history` también puede traer `message_echoes` (archivos del historial)
  if (!row || row.processed_at || row.field !== 'smb_message_echoes') return { outcomes: [] };

  const outcomes: EchoOutcome[] = [];
  try {
    const agent = (await deps.query<AgentRow>(
      'SELECT id, organization_id, whatsapp_config FROM agents WHERE id = $1',
      [row.agent_id],
    )).rows[0];
    if (!agent || !isCoexistenceConfig(agent.whatsapp_config)) {
      outcomes.push('not_coexistence');
    } else {
      const value = row.payload ?? {};
      for (const echo of Array.isArray(value.message_echoes) ? value.message_echoes : []) {
        outcomes.push(await processOneEcho(deps, agent, echo, value.contacts));
      }
    }
    await deps.query('UPDATE coexistence_sync_payloads SET processed_at = NOW(), error = NULL WHERE id = $1', [payloadId]);
  } catch (err) {
    const code = (err as { code?: unknown }).code;
    const label = typeof code === 'string' ? `PG_${code}` : (err as Error).name || 'Error';
    await deps.query('UPDATE coexistence_sync_payloads SET error = $2 WHERE id = $1', [payloadId, `1|${label}`]).catch(() => {});
    throw err;
  }
  return { outcomes };
}

// ── Vencimiento de la ventana ────────────────────────────────────────────────

export type HumanIdleOutcome =
  | 'window_extended'
  | 'not_found'
  | 'blocked'
  | 'buffer_pending'
  | 'nothing_pending'
  | 'reply_enqueued';

export interface HumanIdleDeps {
  query: QueryFn;
  /** Hay mensajes del cliente en el buffer con su job: ese job responde (el historial ya trae lo pendiente). */
  hasBufferedJob: (conversationId: string) => Promise<boolean>;
  enqueuePendingReply: (job: HumanIdleJob, messageIds: string[]) => Promise<void>;
}

/**
 * Mensajes del cliente sin respuesta: los `user` posteriores al último `human` o `assistant`.
 * web-106: un mensaje del equipo eliminado desde la app no cuenta como respuesta. Uno del agente eliminado
 * sí cuenta: el dueño lo quitó a propósito y el agente no lo repite.
 */
export const PENDING_USER_MESSAGES_SQL = `
  SELECT m.id FROM messages m
  WHERE m.conversation_id = $1 AND m.role = 'user'
    AND m.created_at > COALESCE(
      (SELECT MAX(r.created_at) FROM messages r WHERE r.conversation_id = $1
         AND (r.role = 'assistant' OR (r.role = 'human' AND ${notRevokedSql('r')}))),
      '-infinity'::timestamptz)
  ORDER BY m.created_at, m.id`;

/** Condiciones en las que el agente no debe responder lo pendiente (las mismas en el job y en el worker). */
export const PENDING_REPLY_BLOCKED_SQL = `(c.status IN ('closed', 'human_takeover')
  OR (c.snoozed_until IS NOT NULL AND c.snoozed_until > NOW())
  OR a.inbox_paused_at IS NOT NULL
  OR ${HANDOFF_ACTIVE_SQL})`;

export async function handleHumanIdle(job: HumanIdleJob, deps: HumanIdleDeps): Promise<HumanIdleOutcome> {
  const { conversationId } = job;
  // 1 y 2: si otro eco alargó la ventana, nada; si no, se limpia (atómico: dos jobs no la limpian dos veces)
  const cleared = await deps.query<{ id: string }>(
    `UPDATE conversations SET human_active_until = NULL
      WHERE id = $1 AND (human_active_until IS NULL OR human_active_until <= NOW())
      RETURNING id`,
    [conversationId],
  );
  if (!cleared.rows[0]) {
    const exists = await deps.query<{ id: string }>('SELECT id FROM conversations WHERE id = $1', [conversationId]);
    return exists.rows[0] ? 'window_extended' : 'not_found';
  }

  // 3. Cerrada, en takeover, pospuesta, con derivación activa o agente pausado
  const blocked = await deps.query<{ blocked: boolean }>(
    `SELECT ${PENDING_REPLY_BLOCKED_SQL} AS blocked FROM conversations c JOIN agents a ON a.id = c.agent_id WHERE c.id = $1`,
    [conversationId],
  );
  if (blocked.rows[0]?.blocked !== false) return 'blocked';

  // 4. Lo pendiente del cliente
  const pending = await deps.query<{ id: string }>(PENDING_USER_MESSAGES_SQL, [conversationId]);
  if (pending.rows.length === 0) return 'nothing_pending';

  // Un mensaje del cliente todavía en el buffer: su job responde y ve lo pendiente en el historial
  if (await deps.hasBufferedJob(conversationId)) return 'buffer_pending';

  // 5. El agente responde una vez, por el mismo flujo de processMessage
  await deps.enqueuePendingReply(job, pending.rows.map((p) => p.id));
  return 'reply_enqueued';
}

// ── "Que el agente retome ahora" (web-97) ───────────────────────────────────

export type ResumeAgentOutcome = HumanIdleOutcome | 'not_active';

/**
 * Bandeja → "Que el agente retome ahora": limpia la ventana del dueño y aplica **la misma** lógica del
 * vencimiento (`handleHumanIdle`): si lo último es del cliente, el agente responde; si no, nada.
 */
export async function resumeAgentNow(
  conversationId: string,
  organizationId: string,
  deps: HumanIdleDeps & { cancelScheduled: (conversationId: string) => Promise<void> },
): Promise<ResumeAgentOutcome | null> {
  const r = await deps.query<{ agent_id: string; was_active: boolean }>(
    `UPDATE conversations c
        SET human_active_until = CASE WHEN old.was_active THEN NULL ELSE c.human_active_until END
       FROM (SELECT id, COALESCE(human_active_until > NOW(), false) AS was_active
               FROM conversations WHERE id = $1 AND organization_id = $2 FOR UPDATE) old
      WHERE c.id = old.id
      RETURNING c.agent_id, old.was_active`,
    [conversationId, organizationId],
  );
  const row = r.rows[0];
  if (!row) return null;
  // Sin ventana activa (o ya vencida, con su job por correr): no se toca nada
  if (row.was_active !== true) return 'not_active';
  await deps.cancelScheduled(conversationId);
  return handleHumanIdle({ conversationId, agentId: row.agent_id, organizationId }, deps);
}
