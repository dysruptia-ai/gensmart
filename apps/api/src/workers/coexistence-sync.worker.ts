/**
 * web-95: worker de la cola `coexistence-sync`. Procesa las filas de coexistence_sync_payloads que web-94
 * guarda crudas (contactos, historial y desconexión; los ecos quedan para web-96).
 *
 * - Concurrencia 1: dos lotes del mismo agente nunca corren a la vez, así no se duplican contactos ni
 *   conversaciones en carreras.
 * - `jobId` = fila + intento: el mismo intento no se encola dos veces (webhook y barrido).
 * - Barrido cada 5 minutos: filas sin procesar de más de 2 minutos y con menos de 3 intentos.
 * - web-106: el mismo barrido cierra las sincronizaciones de las que Meta ya no manda nada.
 */
import { Worker, Job } from 'bullmq';
import { coexistenceSyncQueue, createBullConnection } from '../config/queues';
import { withOrigin, withSystemContext } from '../config/rls-context';
import { withOrgOf } from '../services/org-lookup.service';
import { closeStaleSyncs, pendingPayloads, processCoexistencePayload } from '../services/coexistence-import.service';

interface CoexistenceSyncJob {
  payloadId: string;
}

export const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

/** Nunca falla a quien lo llama (el webhook): si Redis no responde, el barrido lo recoge después. */
export async function enqueueCoexistencePayload(payloadId: string, attempt = 0): Promise<void> {
  try {
    await coexistenceSyncQueue.add('process', { payloadId }, { jobId: `coex-${payloadId}-a${attempt}` });
  } catch (err) {
    console.error(`[coexistence-sync] Could not enqueue payload ${payloadId}:`, (err as Error).message);
  }
}

export async function sweepCoexistencePayloads(): Promise<number> {
  const rows = await withSystemContext('sweep-coexistence', () => pendingPayloads());
  for (const r of rows) await enqueueCoexistencePayload(r.id, r.attempts);
  return rows.length;
}

let started = false;

export function startCoexistenceSyncWorker(): Worker<CoexistenceSyncJob> {
  const worker = new Worker<CoexistenceSyncJob>(
    'coexistence-sync',
    async (job: Job<CoexistenceSyncJob>) => {
      const { payloadId } = job.data;
      await withOrigin('worker:coexistence-sync', () => withOrgOf('coexistencePayload', payloadId, () => processCoexistencePayload(payloadId)));
    },
    { connection: createBullConnection(), concurrency: 1 },
  );
  worker.on('failed', (job, err) => {
    console.error(`[coexistence-sync] Job ${job?.id ?? '-'} failed:`, err.message);
  });

  if (!started) {
    started = true;
    const timer = setInterval(() => {
      withSystemContext('sweep-coexistence', () => closeStaleSyncs()).catch((err: unknown) => console.error('[coexistence-sync] Stale sync check failed:', (err as Error).message));
      sweepCoexistencePayloads().catch((err: unknown) => console.error('[coexistence-sync] Sweep failed:', (err as Error).message));
    }, SWEEP_INTERVAL_MS);
    timer.unref();
  }
  console.log('[coexistence-sync] Worker started');
  return worker;
}
