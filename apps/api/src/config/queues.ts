import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { env } from './env';

function createBullConnection(): IORedis {
  return new IORedis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    retryStrategy(times) {
      if (times > 10) return null;
      return Math.min(times * 100, 3000);
    },
  });
}

export const messageQueue = new Queue('message-processing', {
  connection: createBullConnection(),
  defaultJobOptions: {
    removeOnComplete: 100,
    removeOnFail: 50,
  },
});

export const ragQueue = new Queue('rag-processing', {
  connection: createBullConnection(),
  defaultJobOptions: {
    removeOnComplete: 100,
    removeOnFail: 50,
  },
});

export const scrapingQueue = new Queue('scraping-processing', {
  connection: createBullConnection(),
  defaultJobOptions: {
    removeOnComplete: 100,
    removeOnFail: 50,
  },
});

export const scoringQueue = new Queue('ai-scoring', {
  connection: createBullConnection(),
  defaultJobOptions: {
    removeOnComplete: 100,
    removeOnFail: 50,
  },
});

export const exportQueue = new Queue('data-export', {
  connection: createBullConnection(),
  defaultJobOptions: {
    removeOnComplete: 50,
    removeOnFail: 25,
    attempts: 2,
    backoff: { type: 'exponential', delay: 5000 },
  },
});

// Inbound MCP webhook processing (signature already verified by the endpoint;
// the worker fetches the conversation, formats the message and notifies the
// channel). 3 attempts with exponential backoff so a transient WhatsApp/DB
// failure doesn't drop the event.
export const mcpWebhookQueue = new Queue('mcp-webhook-processing', {
  connection: createBullConnection(),
  defaultJobOptions: {
    removeOnComplete: 200,
    removeOnFail: 100,
    attempts: 3,
    backoff: { type: 'exponential', delay: 2000 },
  },
});

// Newsletter del blog (web-63): un trabajo por campaña. El ritmo y los reintentos por correo los
// lleva el worker; los intentos de BullMQ cubren caídas (base o Redis) y nunca reenvían (deliveries).
export const newsletterQueue = new Queue('newsletter-sending', {
  connection: createBullConnection(),
  defaultJobOptions: {
    removeOnComplete: 50,
    removeOnFail: 50,
    attempts: 3,
    backoff: { type: 'exponential', delay: 10000 },
  },
});

// web-95: coexistencia de WhatsApp. Un trabajo por fila de coexistence_sync_payloads ({ payloadId }).
// Sin reintentos de BullMQ: el worker guarda el intento en la fila y el barrido de 5 min reintenta.
export const coexistenceSyncQueue = new Queue('coexistence-sync', {
  connection: createBullConnection(),
  defaultJobOptions: {
    removeOnComplete: 200,
    removeOnFail: 100,
    attempts: 1,
  },
});

// web-96: coexistencia de WhatsApp. Un job retrasado por conversación (`human-idle:{conversationId}`) para
// cuando vence la ventana del dueño; se reprograma con cada eco. 3 intentos: la respuesta es idempotente.
export const humanIdleQueue = new Queue('coexistence-human-idle', {
  connection: createBullConnection(),
  defaultJobOptions: {
    removeOnComplete: true,
    removeOnFail: 100,
    attempts: 3,
    backoff: { type: 'exponential', delay: 5000 },
  },
});

// web-98: seguimiento proactivo. Un job retrasado por intento (`agent-followup-{conversationId}-{attempt}`,
// sin `:`). Sin reintentos de BullMQ: el worker reclama la fila y el barrido de 15 min es la red de seguridad.
export const followupQueue = new Queue('agent-followups', {
  connection: createBullConnection(),
  defaultJobOptions: {
    removeOnComplete: true,
    removeOnFail: 100,
    attempts: 1,
  },
});

// web-104: recordatorios de citas al cliente. Un job retrasado por cita y momento
// (`appt-reminder-{appointmentId}-{horas}`). Igual que el seguimiento: la fila manda y el barrido es la red.
export const appointmentReminderQueue = new Queue('appointment-reminders', {
  connection: createBullConnection(),
  defaultJobOptions: {
    removeOnComplete: true,
    removeOnFail: 100,
    attempts: 1,
  },
});

export { createBullConnection };
