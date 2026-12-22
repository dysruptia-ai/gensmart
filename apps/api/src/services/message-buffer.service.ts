import { redis } from '../config/redis';
import { messageQueue } from '../config/queues';
import { unsnoozeOnCustomerMessage } from './conversation-events.service';
import { cancelConversationFollowups } from './proactive-followup.service';

const BUFFER_PREFIX = 'buffer:';
const JOB_KEY_PREFIX = 'job_id:';

export interface BufferItem {
  type: 'text' | 'image';
  content: string;           // text content for 'text', caption for 'image'
  mimeType?: string;         // only for 'image': 'image/jpeg', etc.
  data?: string;             // only for 'image': base64 data
  /** Server receipt time (ms epoch), set by pushToBuffer. Absent in entries queued before it existed. */
  receivedAt?: number;
  /** web-104 (WhatsApp): wamid del mensaje al que responde (botón pulsado o cita de un mensaje). */
  replyTo?: string;
}

/**
 * web-77: cuándo llegó el mensaje del cliente que se guarda en este turno. El worker guarda el mensaje
 * del cliente después de que responde el LLM; con NOW() el cliente y el agente quedaban con la misma
 * hora y la "primera respuesta" de Informes daba 0 s. Usa la recepción más antigua del lote (el
 * cliente empezó a escribir ahí), nunca en el futuro. null si ninguna entrada trae receivedAt.
 */
export function earliestReceipt(items: Array<Pick<BufferItem, 'receivedAt'>>, nowMs: number = Date.now()): Date | null {
  const times = items
    .map((i) => i.receivedAt)
    .filter((t): t is number => typeof t === 'number' && Number.isFinite(t) && t > 0);
  if (!times.length) return null;
  return new Date(Math.min(Math.min(...times), nowMs));
}

export async function pushToBuffer(
  conversationId: string,
  agentId: string,
  organizationId: string,
  message: string | BufferItem,
  bufferSeconds: number,
  /**
   * Receipt time (ms) to record instead of now. Only routes/whatsapp.ts passes it: the signed
   * message.timestamp of Meta (when the buyer sent it), clamped to now. Other channels: now.
   */
  receivedAtOverride?: number
): Promise<void> {
  const bufferKey = `${BUFFER_PREFIX}${conversationId}`;
  const jobKey = `${JOB_KEY_PREFIX}${conversationId}`;

  // Bandeja (web-42): todo mensaje del cliente pasa por aquí; si la conversación estaba pospuesta, vuelve ya
  await unsnoozeOnCustomerMessage(conversationId);
  // web-98: el cliente escribió → se cancela el seguimiento proactivo pendiente (nunca lanza)
  await cancelConversationFollowups(conversationId, 'customer_message');

  // Serialize: if string, wrap as text BufferItem for uniform handling
  const item: BufferItem = {
    ...(typeof message === 'string' ? { type: 'text' as const, content: message } : message),
    receivedAt:
      typeof receivedAtOverride === 'number' && Number.isFinite(receivedAtOverride) && receivedAtOverride > 0
        ? Math.min(receivedAtOverride, Date.now())
        : Date.now(),
  };

  // Push JSON to Redis list
  await redis.rpush(bufferKey, JSON.stringify(item));
  // Ensure buffer expires (safety net)
  await redis.expire(bufferKey, Math.max(bufferSeconds * 3, 300));

  // Cancel existing delayed job if present
  const existingJobId = await redis.get(jobKey);
  if (existingJobId) {
    try {
      const existingJob = await messageQueue.getJob(existingJobId);
      if (existingJob) {
        await existingJob.remove();
      }
    } catch {
      // Job may have already executed — ignore
    }
    await redis.del(jobKey);
  }

  // Enqueue new delayed job (resets the timer)
  const job = await messageQueue.add(
    'process-message',
    { conversationId, agentId, organizationId },
    {
      delay: bufferSeconds * 1000,
      jobId: `msg-${conversationId}-${Date.now()}`,
    }
  );

  if (job.id) {
    await redis.set(jobKey, job.id, 'EX', bufferSeconds * 2 + 120);
  }
}

export async function flushBuffer(conversationId: string): Promise<BufferItem[]> {
  const bufferKey = `${BUFFER_PREFIX}${conversationId}`;
  const jobKey = `${JOB_KEY_PREFIX}${conversationId}`;

  // Atomically read and delete
  const pipeline = redis.pipeline();
  pipeline.lrange(bufferKey, 0, -1);
  pipeline.del(bufferKey);
  pipeline.del(jobKey);
  const results = await pipeline.exec();

  const raw = (results?.[0]?.[1] as string[] | null) ?? [];

  // Parse JSON items, with backward compat for plain strings (from old buffer entries)
  return raw.map((str) => {
    try {
      const parsed = JSON.parse(str) as BufferItem;
      if (parsed.type === 'text' || parsed.type === 'image') return parsed;
      return { type: 'text' as const, content: str };
    } catch {
      return { type: 'text' as const, content: str };
    }
  });
}
