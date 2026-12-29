/**
 * web-104: worker de la cola `appointment-reminders` (recordatorio de cita al cliente). Cola aparte de
 * `reminder.worker`: ese barre cada 5 minutos para avisar al negocio 30 min antes, y aquí hay que salir a la
 * hora exacta (el último minuto antes del horario silencioso) y con idempotencia por cita y momento. Cada 5
 * minutos un barrido ejecuta los vencidos que se quedaron sin job.
 */
import { Worker, Job } from 'bullmq';
import { appointmentReminderQueue, createBullConnection } from '../config/queues';
import { withOrigin, withSystemContext } from '../config/rls-context';
import { runPendingOffer, sweepDueOffers } from '../services/appointment-replies.service';
import { runAppointmentReminder, sweepDueReminders, type AppointmentJobKind } from '../services/appointment-reminder.service';

interface ReminderJob {
  /** El recordatorio o, con `kind` = 'offer', la cita cancelada. */
  reminderId: string;
  kind?: AppointmentJobKind;
}

const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

export function startAppointmentReminderWorker(): Worker<ReminderJob> {
  const worker = new Worker<ReminderJob>(
    'appointment-reminders',
    (job: Job<ReminderJob>) => withOrigin('worker:appointment-reminder', async () => {
      if (job.data.kind === 'offer') {
        const offer = await runPendingOffer(job.data.reminderId);
        console.log(`[appt-reminder] Offer ${job.data.reminderId}: ${offer.status}`);
        return;
      }
      const outcome = await runAppointmentReminder(job.data.reminderId);
      console.log(`[appt-reminder] Reminder ${job.data.reminderId}: ${outcome}`);
    }),
    // Los que se adelantan por el horario silencioso caen juntos en el mismo minuto
    { connection: createBullConnection(), concurrency: 10 }
  );
  worker.on('failed', (job, err) => {
    console.error(`[appt-reminder] Job ${job?.id ?? '-'} failed:`, err.message);
  });

  const timer = setInterval(() => {
    const hasJob = async (jobId: string) => !!(await appointmentReminderQueue.getJob(jobId));
    withSystemContext('sweep-appointment-reminders', () => Promise.all([sweepDueReminders(hasJob), sweepDueOffers(hasJob)]))
      .then(([reminders, offers]) => {
        const n = reminders + offers;
        if (n) console.log(`[appt-reminder] Sweep ran ${n} job(s)`);
      })
      .catch((err: unknown) => console.error('[appt-reminder] Sweep failed:', (err as Error).message));
  }, SWEEP_INTERVAL_MS);
  timer.unref();
  console.log('[appt-reminder] Worker started');
  return worker;
}
