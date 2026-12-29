/**
 * Appointment Reminder Worker
 *
 * Runs every 5 minutes. Checks for appointments starting within the next 30 minutes
 * that haven't had a reminder sent yet. Marks reminder_sent = true and emits an
 * in-app notification via WebSocket.
 *
 * Also runs daily cleanup tasks:
 * - Expire old data exports (after 7 days)
 * - Execute scheduled account deletions (after 30-day grace period)
 * - Delete newsletter subscribers that never confirmed (after 30 days)
 * - Approve partner commissions whose 15-day hold ended (web-64)
 */
import path from 'path';
import fs from 'fs';
import { query } from '../config/database';
import { systemScoped } from '../config/rls-context';
import { notificationLanguage } from '../services/notification.service';
import { deletionNotExecutedText } from '../services/notification-texts';
import { AppError } from '../middleware/errorHandler';
import { purgeStalePending } from '../services/newsletter.service';
import { REMOVED_MEMBER_RETENTION_DAYS } from '../services/removed-member-login.service';
import { approveDueCommissions } from '../services/partner-commissions.service';

interface AppointmentReminder {
  id: string;
  organization_id: string;
  title: string;
  start_time: string;
  contact_name: string | null;
}

/** Barre las citas de todas las organizaciones. */
const checkReminders = systemScoped('cron-appointment-reminders', async (): Promise<void> => {
  const now = new Date();
  const windowEnd = new Date(now.getTime() + 30 * 60 * 1000); // 30 min from now

  const result = await query<AppointmentReminder>(
    `SELECT a.id, a.organization_id, a.title, a.start_time, c.name AS contact_name
     FROM appointments a
     LEFT JOIN contacts c ON c.id = a.contact_id
     WHERE a.status = 'scheduled'
       AND a.reminder_sent = false
       AND a.start_time >= $1::timestamptz
       AND a.start_time <= $2::timestamptz`,
    [now.toISOString(), windowEnd.toISOString()]
  );

  if (!result.rows.length) return;

  for (const appt of result.rows) {
    try {
      // Mark reminder as sent
      await query(
        'UPDATE appointments SET reminder_sent = true, updated_at = NOW() WHERE id = $1',
        [appt.id]
      );

      // Emit in-app WebSocket notification (if available)
      try {
        const { getIO } = await import('../config/websocket');
        const io = getIO();
        const startDate = new Date(appt.start_time);
        const timeStr = startDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        io.to(`org:${appt.organization_id}`).emit('appointment:reminder', {
          appointmentId: appt.id,
          title: appt.title,
          startTime: appt.start_time,
          message: `Reminder: "${appt.title}" is scheduled at ${timeStr}${appt.contact_name ? ` with ${appt.contact_name}` : ''}`,
        });
      } catch {
        // WebSocket not initialized or not available — notification will be skipped
      }

      console.log(`[reminder-worker] Reminder sent for appointment: ${appt.id} (${appt.title})`);
    } catch (err) {
      console.error(`[reminder-worker] Error processing reminder for ${appt.id}:`, (err as Error).message);
    }
  }
});

/** A scheduled deletion that cannot run because the organization has sub-accounts: not retried. */
async function closeBlockedDeletion(requestId: string, orgId: string, userId: string | null): Promise<void> {
  try {
    await query(
      `UPDATE account_deletion_requests SET status = 'cancelled', completed_at = NOW()
       WHERE id = $1 AND status = 'pending'`,
      [requestId]
    );
    let recipient = userId;
    if (!recipient) {
      const owner = await query<{ user_id: string }>(
        `SELECT user_id FROM user_organizations WHERE organization_id = $1 AND role = 'owner' ORDER BY created_at LIMIT 1`,
        [orgId]
      );
      recipient = owner.rows[0]?.user_id ?? null;
    }
    if (recipient) {
      // web-72: en el idioma de quien la recibe
      const lang = await query<{ language: string | null }>('SELECT language FROM users WHERE id = $1', [recipient]);
      const text = deletionNotExecutedText(notificationLanguage(lang.rows[0]?.language));
      await query(
        `INSERT INTO notifications (id, organization_id, user_id, type, title, message, created_at)
         VALUES (gen_random_uuid(), $1, $2, 'account_deletion_cancelled', $3, $4, NOW())`,
        [orgId, recipient, text.title, text.message]
      );
    }
    console.warn('[cleanup] Scheduled deletion closed: the organization has sub-accounts');
  } catch (err) {
    console.error('[cleanup] Failed to close a blocked scheduled deletion:', (err as Error).message);
  }
}

let lastCleanupDate = '';

/** Limpieza diaria de toda la plataforma. */
const runDailyCleanup = systemScoped('cron-daily-cleanup', async (): Promise<void> => {
  const today = new Date().toISOString().split('T')[0];
  if (today === lastCleanupDate) return; // Already ran today
  lastCleanupDate = today;

  // 0. Newsletter (web-63): pendientes sin confirmar en 30 días se borran. Independiente de lo demás
  try {
    const purged = await purgeStalePending();
    if (purged > 0) console.log(`[cleanup] Deleted ${purged} unconfirmed newsletter subscriber(s)`);
  } catch (err) {
    console.error('[cleanup] Failed to purge newsletter pending:', (err as Error).message);
  }

  // web-77: personas quitadas del equipo, recordadas 90 días solo para el aviso del inicio de sesión
  try {
    await query(
      `DELETE FROM removed_member_logins WHERE removed_at < NOW() - ($1 || ' days')::interval`,
      [String(REMOVED_MEMBER_RETENTION_DAYS)]
    );
  } catch (err) {
    console.error('[cleanup] Failed to purge removed member logins:', (err as Error).message);
  }

  // Socios (web-64): comisiones con la retención cumplida pasan a `approved`
  try {
    const approved = await approveDueCommissions();
    if (approved > 0) console.log(`[cleanup] Approved ${approved} partner commission(s)`);
  } catch (err) {
    console.error('[cleanup] Failed to approve partner commissions:', (err as Error).message);
  }

  // 1. Mark expired data exports and delete their files
  try {
    const expired = await query<{ id: string; file_path: string | null }>(
      `UPDATE data_export_requests SET status = 'expired'
       WHERE status = 'completed' AND expires_at < NOW()
       RETURNING id, file_path`
    );
    for (const row of expired.rows) {
      if (row.file_path && fs.existsSync(row.file_path)) {
        try {
          fs.unlinkSync(row.file_path);
          console.log(`[cleanup] Deleted expired export file: ${path.basename(row.file_path)}`);
        } catch {
          // Non-critical
        }
      }
    }
    if (expired.rows.length > 0) {
      console.log(`[cleanup] Expired ${expired.rows.length} data export(s)`);
    }
  } catch (err) {
    console.error('[cleanup] Failed to expire data exports:', (err as Error).message);
  }

  // 2. Execute scheduled account deletions that are past their grace period
  try {
    const due = await query<{ id: string; organization_id: string; user_id: string | null }>(
      `SELECT id, organization_id, user_id FROM account_deletion_requests
       WHERE status = 'pending' AND scheduled_at <= NOW()`
    );

    for (const req of due.rows) {
      try {
        const { performAccountDeletion } = await import('../services/account-deletion.service');
        await performAccountDeletion(req.organization_id);
        await query(
          `UPDATE account_deletion_requests SET status = 'completed', completed_at = NOW() WHERE id = $1`,
          [req.id]
        );
        console.log(`[cleanup] Deleted organization ${req.organization_id} (scheduled deletion)`);
      } catch (deleteErr) {
        if (deleteErr instanceof AppError && deleteErr.code === 'HAS_SUB_ACCOUNTS') {
          // Retrying every 5 minutes would never succeed: close the request and tell the owner
          await closeBlockedDeletion(req.id, req.organization_id, req.user_id);
          continue;
        }
        console.error(`[cleanup] Failed to delete org ${req.organization_id}:`, (deleteErr as Error).message);
      }
    }
  } catch (err) {
    console.error('[cleanup] Failed to process scheduled deletions:', (err as Error).message);
  }
});

let reminderInterval: ReturnType<typeof setInterval> | null = null;

export function startReminderWorker(): void {
  console.log('[reminder-worker] Started — checking every 5 minutes');

  // Run immediately on start
  void checkReminders().catch((err) =>
    console.error('[reminder-worker] Initial check failed:', (err as Error).message)
  );
  void runDailyCleanup().catch((err) =>
    console.error('[reminder-worker] Initial cleanup failed:', (err as Error).message)
  );

  // Then every 5 minutes
  reminderInterval = setInterval(() => {
    void checkReminders().catch((err) =>
      console.error('[reminder-worker] Check failed:', (err as Error).message)
    );
    void runDailyCleanup().catch((err) =>
      console.error('[reminder-worker] Cleanup failed:', (err as Error).message)
    );
  }, 5 * 60 * 1000);
}

export function stopReminderWorker(): void {
  if (reminderInterval) {
    clearInterval(reminderInterval);
    reminderInterval = null;
  }
}
