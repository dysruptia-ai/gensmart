/**
 * web-96: worker de la cola `coexistence-human-idle`. Cada eco del dueño (coexistencia) reprograma el job
 * `human-idle:{conversationId}`; al vencer, `handleHumanIdle` decide si el agente responde lo pendiente y,
 * si sí, encola el trabajo en la cola de mensajes (`processMessage` con `pendingReply`).
 */
import { Worker, Job } from 'bullmq';
import { createBullConnection, humanIdleQueue, messageQueue } from '../config/queues';
import { query } from '../config/database';
import { runOrgJob } from '../services/org-lookup.service';
import { redis } from '../config/redis';
import { handleHumanIdle, HUMAN_IDLE_JOB_PREFIX, type HumanIdleDeps, type HumanIdleJob } from '../services/coexistence-echo.service';

export function humanIdleJobId(conversationId: string): string {
  return `${HUMAN_IDLE_JOB_PREFIX}${conversationId}`;
}

/** Quita el job anterior (si sigue esperando) y programa uno nuevo para `at`. */
export async function scheduleHumanIdleJob(job: HumanIdleJob, at: Date): Promise<void> {
  const jobId = humanIdleJobId(job.conversationId);
  const previous = await humanIdleQueue.getJob(jobId);
  if (previous) {
    try {
      await previous.remove();
    } catch {
      // Está corriendo ahora: verá la ventana alargada y no hará nada. Igual se agenda el nuevo abajo.
    }
  }
  const delay = Math.max(at.getTime() - Date.now(), 0) + 1000;
  try {
    await humanIdleQueue.add('human-idle', job, { jobId, delay });
  } catch (err) {
    // Mismo id todavía activo (el anterior corriendo): un id con hora evita perder el vencimiento
    console.warn('[human-idle] Rescheduling with a unique id:', (err as Error).message);
    await humanIdleQueue.add('human-idle', job, { jobId: `${jobId}-${at.getTime()}`, delay });
  }
}

/**
 * La respuesta a lo pendiente va a la cola de mensajes. El jobId usa el último mensaje pendiente: si el job
 * `human-idle` corre dos veces, BullMQ no encola dos respuestas (y el worker vuelve a comprobar que sigan
 * sin respuesta).
 */
export async function enqueuePendingReply(job: HumanIdleJob, messageIds: string[]): Promise<void> {
  const last = messageIds[messageIds.length - 1]!;
  await messageQueue.add(
    'process-message',
    { ...job, pendingReply: { messageIds } },
    { jobId: `pending-reply-${job.conversationId}-${last}` }
  );
}

/** web-97: quita el vencimiento programado (el agente retomó antes). Si está corriendo, no hace falta. */
export async function cancelHumanIdleJob(conversationId: string): Promise<void> {
  const previous = await humanIdleQueue.getJob(humanIdleJobId(conversationId));
  if (!previous) return;
  try {
    await previous.remove();
  } catch {
    // Corriendo ahora: verá la ventana limpia y aplicará la misma lógica (sin duplicar: jobId de la respuesta)
  }
}

export const humanIdleDeps: HumanIdleDeps = {
  query,
  hasBufferedJob: async (conversationId) => (await redis.exists(`job_id:${conversationId}`)) === 1,
  enqueuePendingReply,
};

export function startHumanIdleWorker(): Worker<HumanIdleJob> {
  const worker = new Worker<HumanIdleJob>(
    'coexistence-human-idle',
    async (job: Job<HumanIdleJob>) => {
      const { organizationId, conversationId } = job.data;
      const outcome = await runOrgJob('human-idle', organizationId, conversationId, () => handleHumanIdle(job.data, humanIdleDeps));
      console.log(`[human-idle] Conversation ${job.data.conversationId}: ${outcome}`);
    },
    { connection: createBullConnection(), concurrency: 5 },
  );
  worker.on('failed', (job, err) => {
    console.error(`[human-idle] Job ${job?.id ?? '-'} failed:`, err.message);
  });
  console.log('[human-idle] Worker started');
  return worker;
}
