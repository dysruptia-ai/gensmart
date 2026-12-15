/**
 * Estado de entrega de los mensajes salientes (web-48).
 * - Al enviar: la fila guarda el `wamid` (external_id) y `sent`, o `failed` con la razón si Meta lo rechazó.
 * - Webhook `statuses`: sent < delivered < read; `failed` solo si no se entregó. Nunca retrocede.
 * - Si el estado llega antes que el external_id, espera 15 min en Redis (`wa:status:<wamid>`).
 */
import { whatsappErrorKind, type DeliveryError, type DeliveryStatus, type WhatsAppErrorKind } from '@gensmart/shared';
import { query } from '../config/database';
import { redis } from '../config/redis';
import { getIO } from '../config/websocket';
import { createNotification } from './notification.service';
import { WhatsAppSendError } from './whatsapp.service';

export type SendOutcome = { ok: true; externalId: string | null } | { ok: false; error: DeliveryError };

export interface DeliveryState {
  deliveryStatus: DeliveryStatus | null;
  deliveryError: DeliveryError | null;
}

/** Un `status` del webhook de WhatsApp (solo lo que se lee aquí; pricing y conversation se ignoran). */
export interface WhatsAppStatusUpdate {
  id: string;
  status: string;
  timestamp?: string;
  recipient_id?: string;
  errors?: Array<{ code?: number; title?: string; message?: string; error_data?: { details?: string } }>;
}

export const PENDING_STATUS_TTL_SECONDS = 15 * 60;
const pendingKey = (wamid: string) => `wa:status:${wamid}`;

/**
 * web-91: ¿Meta rechazó el mensaje por la etiqueta HUMAN_AGENT? Sin el permiso aprobado responde con un
 * error de permisos (código 10 o 200) o con el subcódigo 2018278 ("fuera de la ventana permitida").
 */
export function isHumanAgentTagError(message: string | null): boolean {
  if (!message) return false;
  const m = message.toLowerCase();
  return (
    /"code"\s*:\s*(10|200)\b/.test(m) ||
    /"error_subcode"\s*:\s*2018278\b/.test(m) ||
    m.includes('human_agent') ||
    m.includes('message_tag') ||
    m.includes('outside of allowed window') ||
    m.includes('permission')
  );
}

function metaErrorCode(message: string | null): number | null {
  const match = message?.match(/"code"\s*:\s*(\d+)/);
  return match ? Number(match[1]) : null;
}

/**
 * La razón de un envío que lanzó. WhatsApp trae el código de Meta; los demás canales quedan en `other`,
 * salvo un envío con la etiqueta HUMAN_AGENT que Meta rechazó por la etiqueta (`human_agent`).
 */
export function deliveryErrorFrom(err: unknown, channel: string, opts: { humanAgentTag?: boolean } = {}): DeliveryError {
  if (err instanceof WhatsAppSendError) {
    return { code: err.code, title: err.title, details: err.details, kind: whatsappErrorKind(err.code) };
  }
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : null;
  if (opts.humanAgentTag && isHumanAgentTagError(message)) {
    return { code: metaErrorCode(message), title: message ? message.slice(0, 200) : null, details: null, kind: 'human_agent' };
  }
  return { code: null, title: message ? message.slice(0, 200) : null, details: null, kind: channel === 'whatsapp' ? 'temporary' : 'other' };
}

/** El estado de WhatsApp en nuestro vocabulario (`played` cuenta como `read`). */
export function normalizeStatus(status: string): DeliveryStatus | null {
  if (status === 'sent' || status === 'delivered' || status === 'read' || status === 'failed') return status;
  if (status === 'played') return 'read';
  return null;
}

function emitStatus(organizationId: string, conversationId: string, messageId: string, state: DeliveryState): void {
  try {
    const payload = { conversationId, messageId, ...state };
    getIO().to(`org:${organizationId}`).to(`conv:${conversationId}`).emit('message:status', payload);
  } catch {
    // WebSocket no inicializado (tests, scripts)
  }
}

/**
 * Guarda el resultado de un envío en una fila que ya existe. Con éxito, aplica el estado que haya llegado
 * antes por el webhook. Con falla, emite `message:status`. Nunca lanza.
 */
export async function recordSendOutcome(messageId: string, outcome: SendOutcome): Promise<DeliveryState> {
  try {
    if (outcome.ok) {
      await query(
        `UPDATE messages SET external_id = $2, delivery_status = COALESCE(delivery_status, 'sent'), delivery_updated_at = NOW()
         WHERE id = $1`,
        [messageId, outcome.externalId]
      );
      if (outcome.externalId) {
        const pending = await takePendingStatus(outcome.externalId);
        if (pending) {
          const applied = await applyWhatsAppStatus(pending.phoneNumberId, pending.status);
          if (applied) return applied;
        }
      }
      return { deliveryStatus: 'sent', deliveryError: null };
    }
    const r = await query<{ conversation_id: string; organization_id: string }>(
      `WITH up AS (
         UPDATE messages SET delivery_status = 'failed', delivery_error = $2::jsonb, delivery_updated_at = NOW()
         WHERE id = $1 AND COALESCE(delivery_status, '') NOT IN ('delivered', 'read')
         RETURNING conversation_id
       )
       SELECT up.conversation_id, c.organization_id FROM up JOIN conversations c ON c.id = up.conversation_id`,
      [messageId, JSON.stringify(outcome.error)]
    );
    const row = r.rows[0];
    const state: DeliveryState = { deliveryStatus: 'failed', deliveryError: outcome.error };
    if (row) emitStatus(row.organization_id, row.conversation_id, messageId, state);
    return state;
  } catch (err) {
    console.error('[delivery] Failed to record send outcome:', (err as Error).message);
    return outcome.ok ? { deliveryStatus: 'sent', deliveryError: null } : { deliveryStatus: 'failed', deliveryError: outcome.error };
  }
}

interface PendingStatus {
  phoneNumberId: string;
  status: WhatsAppStatusUpdate;
}

const RANK: Record<DeliveryStatus, number> = { failed: 0, sent: 1, delivered: 2, read: 3 };

/** Guarda en Redis un estado que llegó antes que el external_id. Se queda con el más avanzado. */
async function storePendingStatus(phoneNumberId: string, status: WhatsAppStatusUpdate): Promise<void> {
  try {
    const key = pendingKey(status.id);
    const prevRaw = await redis.get(key);
    const next = normalizeStatus(status.status);
    if (prevRaw && next) {
      const prev = JSON.parse(prevRaw) as PendingStatus;
      const prevStatus = normalizeStatus(prev.status.status);
      // failed no pisa un delivered/read; sent no pisa nada
      if (prevStatus && (RANK[prevStatus] > RANK[next] || (next === 'failed' && prevStatus !== 'sent'))) return;
    }
    await redis.set(key, JSON.stringify({ phoneNumberId, status }), 'EX', PENDING_STATUS_TTL_SECONDS);
  } catch (err) {
    console.warn('[delivery] Could not store early status:', (err as Error).message);
  }
}

async function takePendingStatus(wamid: string): Promise<PendingStatus | null> {
  try {
    const raw = await redis.getdel(pendingKey(wamid));
    return raw ? (JSON.parse(raw) as PendingStatus) : null;
  } catch {
    return null;
  }
}

/** Texto corto de la razón para la notificación (la Bandeja tiene sus propios textos). */
function reasonText(kind: WhatsAppErrorKind, code: number | null, language: string): string {
  const es: Record<WhatsAppErrorKind, string> = {
    window: 'pasaron más de 24 horas desde su último mensaje',
    undeliverable: 'puede que el número no tenga WhatsApp',
    payment: 'la cuenta de WhatsApp Business tiene un problema de pago en Meta',
    marketing_limit: 'Meta limitó los mensajes de marketing a esta persona',
    unsupported: 'WhatsApp no admite este tipo de mensaje o archivo',
    disconnected: 'el canal se desconectó',
    temporary: 'WhatsApp tuvo un problema temporal',
    human_agent: 'Meta rechazó la respuesta de agente humano (etiqueta HUMAN_AGENT)',
    other: code ? `WhatsApp no lo entregó (código ${code})` : 'WhatsApp no lo entregó',
  };
  const en: Record<WhatsAppErrorKind, string> = {
    window: 'more than 24 hours passed since their last message',
    undeliverable: 'the number may not have WhatsApp',
    payment: 'the WhatsApp Business account has a payment issue in Meta',
    marketing_limit: 'Meta limited marketing messages to this person',
    unsupported: "WhatsApp doesn't support this type of message or file",
    disconnected: 'the channel got disconnected',
    temporary: 'WhatsApp had a temporary problem',
    human_agent: 'Meta rejected the human agent reply (HUMAN_AGENT tag)',
    other: code ? `WhatsApp didn't deliver it (code ${code})` : "WhatsApp didn't deliver it",
  };
  return (language === 'es' ? es : en)[kind];
}

async function notifySender(
  userId: string,
  organizationId: string,
  conversationId: string,
  messageId: string,
  contactName: string | null,
  error: DeliveryError
): Promise<void> {
  const u = await query<{ language: string | null }>('SELECT language FROM users WHERE id = $1', [userId]);
  const language = u.rows[0]?.language === 'es' ? 'es' : 'en';
  const who = contactName?.trim() || (language === 'es' ? 'el cliente' : 'the customer');
  const reason = reasonText(error.kind, error.code, language);
  await createNotification({
    userId,
    organizationId,
    type: 'message_undelivered',
    title: language === 'es' ? `Tu mensaje a ${who} no se entregó` : `Your message to ${who} wasn't delivered`,
    message: reason.charAt(0).toUpperCase() + reason.slice(1),
    data: { conversationId, messageId, kind: error.kind },
    sendEmail: false,
  });
}

/**
 * Aplica un `status` del webhook. Devuelve el estado nuevo si cambió algo, o null (otra organización,
 * retroceso, sin fila todavía).
 */
export async function applyWhatsAppStatus(phoneNumberId: string | undefined, status: WhatsAppStatusUpdate): Promise<DeliveryState | null> {
  const next = normalizeStatus(status.status);
  if (!next || !status.id) return null;

  const found = await query<{
    id: string;
    conversation_id: string;
    organization_id: string;
    role: string;
    sent_by_id: string | null;
    phone_number_id: string | null;
    contact_name: string | null;
  }>(
    `SELECT m.id, m.conversation_id, c.organization_id, m.role, m.metadata->'sentBy'->>'id' AS sent_by_id,
            a.whatsapp_config->>'phone_number_id' AS phone_number_id, co.name AS contact_name
     FROM messages m
     JOIN conversations c ON c.id = m.conversation_id
     JOIN agents a ON a.id = c.agent_id
     LEFT JOIN contacts co ON co.id = c.contact_id
     WHERE m.external_id = $1
     LIMIT 1`,
    [status.id]
  );
  const msg = found.rows[0];
  if (!msg) {
    if (phoneNumberId) await storePendingStatus(phoneNumberId, status);
    return null;
  }
  if (!phoneNumberId || msg.phone_number_id !== phoneNumberId) {
    console.warn('[delivery] Status ignored: phone_number_id does not match the message agent');
    return null;
  }

  let error: DeliveryError | null = null;
  let sql: string;
  let params: unknown[];
  if (next === 'failed') {
    const e = status.errors?.[0];
    const code = typeof e?.code === 'number' ? e.code : null;
    error = {
      code,
      title: e?.title ?? e?.message ?? null,
      details: e?.error_data?.details ?? null,
      kind: whatsappErrorKind(code),
    };
    sql = `UPDATE messages SET delivery_status = 'failed', delivery_error = $2::jsonb, delivery_updated_at = NOW()
           WHERE id = $1 AND COALESCE(delivery_status, '') NOT IN ('delivered', 'read', 'failed')
           RETURNING id`;
    params = [msg.id, JSON.stringify(error)];
  } else if (next === 'sent') {
    sql = `UPDATE messages SET delivery_status = 'sent', delivery_updated_at = NOW()
           WHERE id = $1 AND delivery_status IS NULL RETURNING id`;
    params = [msg.id];
  } else {
    // delivered gana sobre failed (Meta avisa que en casos raros llegan los dos)
    sql = `UPDATE messages m SET delivery_status = $2, delivery_error = NULL, delivery_updated_at = NOW()
           FROM (SELECT id, delivery_status AS prev FROM messages WHERE id = $1 FOR UPDATE) p
           WHERE m.id = p.id
             AND (CASE COALESCE(p.prev, '') WHEN 'read' THEN 3 WHEN 'delivered' THEN 2 ELSE 1 END)
               < (CASE $2::text WHEN 'read' THEN 3 ELSE 2 END)
           RETURNING m.id, p.prev`;
    params = [msg.id, next];
  }
  const updated = await query<{ id: string; prev?: string | null }>(sql, params);
  const row = updated.rows[0];
  if (!row) return null;

  const state: DeliveryState = { deliveryStatus: next, deliveryError: error };
  // Evento solo para failed y para el primer delivered/read; nunca por cada sent
  const firstDelivered = (next === 'delivered' || next === 'read') && row.prev !== 'delivered' && row.prev !== 'read';
  if (next === 'failed' || firstDelivered) emitStatus(msg.organization_id, msg.conversation_id, msg.id, state);

  if (next === 'failed' && error && msg.role === 'human' && msg.sent_by_id) {
    await notifySender(msg.sent_by_id, msg.organization_id, msg.conversation_id, msg.id, msg.contact_name, error).catch((err: unknown) =>
      console.error('[delivery] Failed to notify sender:', (err as Error).message)
    );
  }
  return state;
}
