/**
 * web-98: worker de la cola `agent-followups` (seguimiento proactivo). Cada job es un intento programado
 * (`{ followupId }`); `runFollowup` aplica las reglas duras, la decisión de la IA y el envío. Cada 15 minutos
 * un barrido ejecuta las filas vencidas que se quedaron sin job (por ejemplo tras un reinicio).
 */
import { Worker, Job } from 'bullmq';
import { createBullConnection, followupQueue } from '../config/queues';
import { withOrigin, withSystemContext } from '../config/rls-context';
import { runFollowup, sweepDueFollowups } from '../services/proactive-followup.service';

interface FollowupJob {
  followupId: string;
}

const SWEEP_INTERVAL_MS = 15 * 60 * 1000;
let started = false;

export function startFollowupWorker(): Worker<FollowupJob> {
  const worker = new Worker<FollowupJob>(
    'agent-followups',
    async (job: Job<FollowupJob>) => {
      const outcome = await withOrigin('worker:followup', () => runFollowup(job.data.followupId));
      console.log(`[proactive] Follow-up ${job.data.followupId}: ${outcome}`);
    },
    { connection: createBullConnection(), concurrency: 3 },
  );
  worker.on('failed', (job, err) => {
    console.error(`[proactive] Job ${job?.id ?? '-'} failed:`, err.message);
  });

  if (!started) {
    started = true;
    const timer = setInterval(() => {
      withSystemContext('sweep-followups', () => sweepDueFollowups(async (jobId) => !!(await followupQueue.getJob(jobId))))
        .then((n) => {
          if (n) console.log(`[proactive] Sweep ran ${n} follow-up(s)`);
        })
        .catch((err: unknown) => console.error('[proactive] Sweep failed:', (err as Error).message));
    }, SWEEP_INTERVAL_MS);
    timer.unref();
  }
  console.log('[proactive] Worker started');
  return worker;
}
