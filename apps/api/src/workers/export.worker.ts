/**
 * Data Export Worker
 *
 * BullMQ worker for the 'data-export' queue.
 * Assembles all organization data into a ZIP file for GDPR data portability.
 */
import { csvCell } from '../utils/csv';
import path from 'path';
import fs from 'fs';
import { Worker } from 'bullmq';
import archiver from 'archiver';
import { query } from '../config/database';
import { runOrgJob } from '../services/org-lookup.service';
import { createBullConnection } from '../config/queues';

interface ExportJobData {
  exportRequestId: string;
  organizationId: string;
}

async function processExport(exportRequestId: string, organizationId: string): Promise<void> {
  // Mark as processing
  await query(
    `UPDATE data_export_requests SET status = 'processing' WHERE id = $1`,
    [exportRequestId]
  );

  // Ensure exports directory exists
  const exportsDir = path.join(process.cwd(), 'uploads', 'exports');
  if (!fs.existsSync(exportsDir)) fs.mkdirSync(exportsDir, { recursive: true });

  const zipPath = path.join(exportsDir, `${exportRequestId}.zip`);

  // Collect all organization data
  const [orgResult, usersResult, agentsResult, agentToolsResult, knowledgeResult,
    contactsResult, conversationsResult, messagesResult, calendarsResult,
    appointmentsResult, billingResult, notificationsResult, dropiOrdersResult, storeOrdersResult] = await Promise.all([
    query(
      `SELECT id, name, slug, plan, subscription_status, settings, created_at
       FROM organizations WHERE id = $1`,
      [organizationId]
    ),
    query(
      `SELECT u.id, u.name, u.email, uo.role, u.language, u.created_at, u.last_login_at
       FROM user_organizations uo
       JOIN users u ON u.id = uo.user_id
       WHERE uo.organization_id = $1
       ORDER BY uo.created_at`,
      [organizationId]
    ),
    query(
      `SELECT id, name, description, status, channels, llm_provider, llm_model, temperature,
              max_tokens, context_window_messages, system_prompt, web_config, created_at, updated_at
       FROM agents WHERE organization_id = $1`,
      [organizationId]
    ),
    query(
      `SELECT at.id, at.agent_id, at.type, at.name, at.is_enabled, at.created_at
       FROM agent_tools at
       JOIN agents a ON a.id = at.agent_id
       WHERE a.organization_id = $1`,
      [organizationId]
    ),
    query(
      `SELECT kf.id, kf.agent_id, kf.filename, kf.file_type, kf.status,
              kf.chunk_count, kf.source_url, kf.created_at
       FROM knowledge_files kf
       JOIN agents a ON a.id = kf.agent_id
       WHERE a.organization_id = $1`,
      [organizationId]
    ),
    query(
      `SELECT id, name, email, phone, ai_score, ai_service, ai_summary,
              funnel_stage, notes, custom_variables, created_at
       FROM contacts WHERE organization_id = $1 ORDER BY created_at`,
      [organizationId]
    ),
    query(
      `SELECT id, agent_id, contact_id, channel, status, created_at, updated_at
       FROM conversations WHERE organization_id = $1 ORDER BY created_at`,
      [organizationId]
    ),
    query(
      `SELECT m.id, m.conversation_id, m.role, m.content, m.created_at
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE c.organization_id = $1
       ORDER BY m.created_at`,
      [organizationId]
    ),
    query(
      `SELECT id, name, timezone, available_days, available_hours,
              slot_duration, buffer_minutes, max_advance_days, service_label, location, created_at
       FROM calendars WHERE organization_id = $1`,
      [organizationId]
    ),
    query(
      `SELECT a.id, a.calendar_id, a.contact_id, a.title, a.service, a.status,
              a.start_time, a.end_time, a.description, a.created_at
       FROM appointments a
       JOIN calendars cal ON cal.id = a.calendar_id
       WHERE cal.organization_id = $1 ORDER BY a.start_time`,
      [organizationId]
    ),
    query(
      `SELECT id, event_type, stripe_event_id, amount, currency, created_at
       FROM billing_events WHERE organization_id = $1 ORDER BY created_at`,
      [organizationId]
    ),
    query(
      `SELECT id, type, title, message, read, created_at
       FROM notifications WHERE organization_id = $1 ORDER BY created_at DESC LIMIT 500`,
      [organizationId]
    ),
    query(
      `SELECT id, agent_id, conversation_id, contact_id, external_order_id, status_local, status_cached,
              total, currency, items, city_name, buyer_phone_last10, owner_wa_last10, owner_wa_full, preview_session_id, carrier_id,
              created_at, updated_at
       FROM dropi_orders WHERE organization_id = $1 ORDER BY created_at`,
      [organizationId]
    ),
    query(
      `SELECT so.id, so.platform, so.store_id, so.external_order_id, so.conversation_id, so.total, so.currency, so.status, so.paid_at, so.created_at,
              ARRAY(SELECT soc.contact_id FROM store_order_contacts soc WHERE soc.store_order_id = so.id) AS contact_ids
       FROM store_orders so WHERE so.organization_id = $1 ORDER BY so.paid_at`,
      [organizationId]
    ),
  ]);

  // Build contacts CSV
  const csvHeader = 'name,email,phone,score,service,funnel_stage,notes,created_at\n';
  const csvRows = contactsResult.rows.map((c: Record<string, unknown>) => {
    const escape = (v: unknown) => csvCell(v, true);
    return [
      escape(c['name']), escape(c['email']), escape(c['phone']),
      escape(c['ai_score']), escape(c['ai_service']), escape(c['funnel_stage']),
      escape(c['notes']), escape(c['created_at']),
    ].join(',');
  });
  const contactsCsv = csvHeader + csvRows.join('\n');

  // Group messages into conversations
  const messagesByConv: Record<string, unknown[]> = {};
  for (const msg of messagesResult.rows) {
    const convId = String((msg as Record<string, unknown>)['conversation_id']);
    if (!messagesByConv[convId]) messagesByConv[convId] = [];
    messagesByConv[convId].push(msg);
  }

  // Notas internas sin borrar (web-43): son del equipo, pero también son datos de la organización.
  const notesResult = await query<{ id: string; conversation_id: string; author_user_id: string | null; author_name: string | null; body: string; created_at: string }>(
    `SELECT n.id, n.conversation_id, n.author_user_id, app_user_name(n.author_user_id) AS author_name, n.body, n.created_at
     FROM conversation_notes n
     WHERE n.organization_id = $1 AND n.deleted_at IS NULL
     ORDER BY n.created_at`,
    [organizationId]
  );
  const notesByConv: Record<string, unknown[]> = {};
  for (const note of notesResult.rows) {
    (notesByConv[note.conversation_id] ??= []).push(note);
  }

  const conversationsWithMessages = conversationsResult.rows.map((conv: Record<string, unknown>) => ({
    ...conv,
    messages: messagesByConv[String(conv['id'])] ?? [],
    internal_notes: notesByConv[String(conv['id'])] ?? [],
  }));

  // Assemble ZIP
  await new Promise<void>((resolve, reject) => {
    const output = fs.createWriteStream(zipPath);
    const archive = archiver('zip', { zlib: { level: 9 } });

    output.on('close', resolve);
    archive.on('error', reject);
    archive.pipe(output);

    archive.append(JSON.stringify(orgResult.rows[0] ?? {}, null, 2), { name: 'organization.json' });
    archive.append(JSON.stringify(usersResult.rows, null, 2), { name: 'users.json' });
    archive.append(JSON.stringify(agentsResult.rows, null, 2), { name: 'agents.json' });
    archive.append(JSON.stringify(agentToolsResult.rows, null, 2), { name: 'agent_tools.json' });
    archive.append(JSON.stringify(knowledgeResult.rows, null, 2), { name: 'knowledge_files.json' });
    archive.append(contactsCsv, { name: 'contacts.csv' });
    archive.append(JSON.stringify(conversationsWithMessages, null, 2), { name: 'conversations.json' });
    archive.append(JSON.stringify(calendarsResult.rows, null, 2), { name: 'calendars.json' });
    archive.append(JSON.stringify(appointmentsResult.rows, null, 2), { name: 'appointments.json' });
    archive.append(JSON.stringify(billingResult.rows, null, 2), { name: 'billing.json' });
    archive.append(JSON.stringify(notificationsResult.rows, null, 2), { name: 'notifications.json' });
    archive.append(JSON.stringify(dropiOrdersResult.rows, null, 2), { name: 'dropi_orders.json' });
    archive.append(JSON.stringify(storeOrdersResult.rows, null, 2), { name: 'store_orders.json' });
    archive.append(
      JSON.stringify({ exportedAt: new Date().toISOString(), version: '1.0', organizationId }, null, 2),
      { name: 'README.json' }
    );

    archive.finalize().catch(reject);
  });

  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

  await query(
    `UPDATE data_export_requests
     SET status = 'completed', file_path = $1, expires_at = $2
     WHERE id = $3`,
    [zipPath, expiresAt.toISOString(), exportRequestId]
  );

  // In-app notification (web-58): to whoever asked for it, in their language; if they are no longer a
  // member, to the first owner/admin as before.
  try {
    const target = await exportNotificationTarget(organizationId, exportRequestId);
    if (target) {
      const text = exportReadyText(target.language);
      await query(
        `INSERT INTO notifications (id, organization_id, user_id, type, title, message, created_at)
         VALUES (gen_random_uuid(), $1, $2, 'data_export_ready', $3, $4, NOW())`,
        [organizationId, target.id, text.title, text.message]
      );
      try {
        const { getIO } = await import('../config/websocket');
        getIO().to(`org:${organizationId}`).emit('notification:new', {
          type: 'data_export_ready',
          title: text.title,
          message: text.message,
        });
      } catch {
        // WebSocket not available
      }
    }
  } catch (err) {
    console.error('[export-worker] Failed to create notification:', (err as Error).message);
  }

  console.log(`[export-worker] Export completed: ${exportRequestId} (${zipPath})`);
}

export function startExportWorker(): void {
  const worker = new Worker<ExportJobData>(
    'data-export',
    (job) => runOrgJob('export', job.data.organizationId, null, async () => {
      const { exportRequestId, organizationId } = job.data;
      console.log(`[export-worker] Processing export ${exportRequestId} for org ${organizationId}`);

      try {
        await processExport(exportRequestId, organizationId);
      } catch (err) {
        console.error(`[export-worker] Export failed ${exportRequestId}:`, (err as Error).message);
        await query(
          `UPDATE data_export_requests SET status = 'failed' WHERE id = $1`,
          [exportRequestId]
        ).catch(() => null);
        throw err;
      }
    }),
    {
      connection: createBullConnection(),
      concurrency: 2,
    }
  );

  worker.on('completed', (job) => {
    console.log(`[export-worker] Job ${job.id} completed`);
  });

  worker.on('failed', (job, err) => {
    console.error(`[export-worker] Job ${job?.id} failed:`, err.message);
  });

  console.log('[export-worker] Started — listening for data-export jobs');
}

/** web-58: title and message of the "export ready" notification. */
export function exportReadyText(language: string | null | undefined): { title: string; message: string } {
  return language === 'es'
    ? { title: 'Tu exportación está lista', message: 'Descárgala en Ajustes › Datos y cuenta. Está disponible 7 días.' }
    : { title: 'Your data export is ready', message: 'Download it in Settings › Data & account. It is available for 7 days.' };
}

/**
 * web-58: who gets the notification. The person who requested the export while they are still a member
 * of the organization; otherwise the first owner/admin (the old behaviour).
 */
export async function exportNotificationTarget(
  organizationId: string,
  exportRequestId: string
): Promise<{ id: string; language: string | null } | null> {
  const requester = await query<{ id: string; language: string | null }>(
    `SELECT u.id, u.language FROM data_export_requests r
     JOIN user_organizations uo ON uo.user_id = r.requested_by AND uo.organization_id = r.organization_id
     JOIN users u ON u.id = uo.user_id
     WHERE r.id = $1 AND r.organization_id = $2`,
    [exportRequestId, organizationId]
  );
  if (requester.rows[0]) return requester.rows[0];
  const fallback = await query<{ id: string; language: string | null }>(
    `SELECT u.id, u.language FROM user_organizations uo JOIN users u ON u.id = uo.user_id
     WHERE uo.organization_id = $1 AND uo.role IN ('owner', 'admin')
     ORDER BY uo.created_at LIMIT 1`,
    [organizationId]
  );
  return fallback.rows[0] ?? null;
}
