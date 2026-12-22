/**
 * web-104: worker de la cola `appointment-reminders` (recordatorio de cita al cliente). Cola aparte de
 * `reminder.worker`: ese barre cada 5 minutos para avisar al negocio 30 min antes, y aquí hay que salir a la
 * hora exacta (el último minuto antes del horario silencioso) y con idempotencia por cita y momento. Cada 5
 * minutos un barrido ejecuta los vencidos que se quedaron sin job.
 */
import { Worker, Job } from 'bullmq';
import { appointmentReminderQueue, createBullConnection } from '../config/queues';
import { runAppointmentReminder, sweepDueReminders } from '../services/appointment-reminder.service';

interface ReminderJob {
  reminderId: string;
}

const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

export function startAppointmentReminderWorker(): Worker<ReminderJob> {
  const worker = new Worker<ReminderJob>(
    'appointment-reminders',
    async (job: Job<ReminderJob>) => {
      const outcome = await runAppointmentReminder(job.data.reminderId);
      console.log(`[appt-reminder] Reminder ${job.data.reminderId}: ${outcome}`);
    },
    // Los que se adelantan por el horario silencioso caen juntos en el mismo minuto
    { connection: createBullConnection(), concurrency: 10 }
  );
  worker.on('failed', (job, err) => {
    console.error(`[appt-reminder] Job ${job?.id ?? '-'} failed:`, err.message);
  });

  const timer = setInterval(() => {
    sweepDueReminders(async (jobId) => !!(await appointmentReminderQueue.getJob(jobId)))
      .then((n) => {
        if (n) console.log(`[appt-reminder] Sweep ran ${n} reminder(s)`);
      })
      .catch((err: unknown) => console.error('[appt-reminder] Sweep failed:', (err as Error).message));
  }, SWEEP_INTERVAL_MS);
  timer.unref();
  console.log('[appt-reminder] Worker started');
  return worker;
}
