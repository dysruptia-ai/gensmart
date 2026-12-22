import { query, getClient } from '../config/database';
import { AppError } from '../middleware/errorHandler';

export interface AppointmentData {
  calendarId: string;
  contactId?: string | null;
  conversationId?: string | null;
  /** web-77: el agente que agendó la cita (o el elegido en "Nueva cita"). */
  agentId?: string | null;
  title: string;
  description?: string | null;
  startTime: string; // ISO string
  endTime: string;   // ISO string
  status?: string;
  /** web-104: el servicio, para el recordatorio al cliente. */
  service?: string | null;
}

export interface AppointmentRow {
  id: string;
  calendar_id: string;
  contact_id: string | null;
  conversation_id: string | null;
  organization_id: string;
  title: string;
  description: string | null;
  start_time: string;
  end_time: string;
  status: string;
  reminder_sent: boolean;
  created_at: string;
  updated_at: string;
  // JOINed fields
  contact_name?: string | null;
  contact_phone?: string | null;
  contact_email?: string | null;
  calendar_name?: string | null;
  calendar_timezone?: string | null;
  agent_id?: string | null;
  agent_name?: string | null;
  /** web-104: el cliente confirmó su asistencia. */
  confirmed_at?: string | null;
  service?: string | null;
  /** web-104: cuándo se le envió el recordatorio de la hora actual de la cita (null = no se ha enviado). */
  client_reminder_sent_at?: string | null;
}

export interface AppointmentFilters {
  calendarId?: string;
  status?: string;
  fromDate?: string;
  toDate?: string;
  agentId?: string;
}

interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: Array<{ id: string }> }>;
}

async function assertOwned(
  db: Queryable,
  table: 'calendars' | 'contacts' | 'conversations' | 'agents',
  label: string,
  id: string,
  orgId: string
): Promise<void> {
  const result = await db.query(
    `SELECT id FROM ${table} WHERE id = $1 AND organization_id = $2`,
    [id, orgId]
  );
  if (!result.rows[0]) throw new AppError(404, `${label} not found`, 'NOT_FOUND');
}

/** web-102b: con una cita por delante, el seguimiento proactivo ya no escribe (lo programado se cancela). Nunca lanza. */
async function stopFollowups(orgId: string, appointment: AppointmentRow): Promise<void> {
  const { cancelFollowupsForGoal } = await import('./proactive-followup.service');
  await cancelFollowupsForGoal({ organizationId: orgId, conversationId: appointment.conversation_id, contactId: appointment.contact_id });
}

/** web-104: programa, mueve o cancela los recordatorios al cliente según cómo quedó la cita. Nunca lanza. */
async function syncReminders(appointment: AppointmentRow): Promise<void> {
  const { syncAppointmentReminders } = await import('./appointment-reminder.service');
  await syncAppointmentReminders(appointment.id);
}

/** La hora del recordatorio enviado para la hora actual de la cita. */
const SQL_CLIENT_REMINDER_SENT_AT = `(SELECT MAX(r.sent_at) FROM appointment_reminders r
               WHERE r.appointment_id = a.id AND r.status = 'sent') AS client_reminder_sent_at`;

export async function createAppointment(orgId: string, data: AppointmentData): Promise<AppointmentRow> {
  const appointment = await insertAppointment(orgId, data);
  await stopFollowups(orgId, appointment);
  await syncReminders(appointment);
  return appointment;
}

async function insertAppointment(
  orgId: string,
  data: AppointmentData
): Promise<AppointmentRow> {
  const client = await getClient();
  try {
    await client.query('BEGIN');

    // Serialize bookings of the same calendar: the overlap check and the INSERT become atomic.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [data.calendarId]);

    // Every referenced row must belong to the organization
    await assertOwned(client, 'calendars', 'Calendar', data.calendarId, orgId);
    if (data.contactId) await assertOwned(client, 'contacts', 'Contact', data.contactId, orgId);
    if (data.conversationId) await assertOwned(client, 'conversations', 'Conversation', data.conversationId, orgId);
    if (data.agentId) await assertOwned(client, 'agents', 'Agent', data.agentId, orgId);

    const overlapResult = await client.query<{ id: string }>(
      `SELECT id FROM appointments
       WHERE calendar_id = $1
         AND organization_id = $4
         AND status != 'cancelled'
         AND tstzrange(start_time, end_time) && tstzrange($2::timestamptz, $3::timestamptz)`,
      [data.calendarId, data.startTime, data.endTime, orgId]
    );
    if (overlapResult.rows.length > 0) {
      throw new AppError(409, 'This time slot is already booked', 'SLOT_TAKEN');
    }

    const result = await client.query<AppointmentRow>(
      `INSERT INTO appointments
         (organization_id, calendar_id, contact_id, conversation_id, title, description,
          start_time, end_time, status, agent_id, service)
       VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $8::timestamptz, COALESCE($9, 'scheduled'), $10, $11)
       RETURNING *`,
      [
        orgId,
        data.calendarId,
        data.contactId ?? null,
        data.conversationId ?? null,
        data.title,
        data.description ?? null,
        data.startTime,
        data.endTime,
        data.status ?? null,
        data.agentId ?? null,
        data.service?.trim().slice(0, 200) || null,
      ]
    );
    await client.query('COMMIT');
    return result.rows[0]!;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function getAppointments(
  orgId: string,
  filters: AppointmentFilters = {}
): Promise<AppointmentRow[]> {
  const conditions: string[] = ['a.organization_id = $1'];
  const values: unknown[] = [orgId];
  let idx = 2;

  if (filters.calendarId) {
    conditions.push(`a.calendar_id = $${idx++}`);
    values.push(filters.calendarId);
  }
  if (filters.status) {
    conditions.push(`a.status = $${idx++}`);
    values.push(filters.status);
  }
  if (filters.fromDate) {
    conditions.push(`a.start_time >= $${idx++}::timestamptz`);
    values.push(filters.fromDate);
  }
  if (filters.toDate) {
    conditions.push(`a.start_time <= $${idx++}::timestamptz`);
    values.push(filters.toDate);
  }
  if (filters.agentId) {
    conditions.push(`COALESCE(a.agent_id, cal.agent_id) = $${idx++}`);
    values.push(filters.agentId);
  }

  const result = await query<AppointmentRow>(
    `SELECT a.*,
            c.name AS contact_name,
            c.phone AS contact_phone,
            c.email AS contact_email,
            cal.name AS calendar_name,
            COALESCE(cal.timezone, 'UTC') AS calendar_timezone,
            COALESCE(a.agent_id, cal.agent_id) AS agent_id,
            ag.name AS agent_name,
            ${SQL_CLIENT_REMINDER_SENT_AT}
     FROM appointments a
     LEFT JOIN contacts c ON c.id = a.contact_id AND c.organization_id = a.organization_id
     LEFT JOIN calendars cal ON cal.id = a.calendar_id AND cal.organization_id = a.organization_id
     LEFT JOIN agents ag ON ag.id = COALESCE(a.agent_id, cal.agent_id) AND ag.organization_id = a.organization_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY a.start_time ASC`,
    values
  );
  return result.rows;
}

export async function getAppointment(
  orgId: string,
  appointmentId: string
): Promise<AppointmentRow | null> {
  const result = await query<AppointmentRow>(
    `SELECT a.*,
            c.name AS contact_name,
            c.phone AS contact_phone,
            c.email AS contact_email,
            cal.name AS calendar_name,
            COALESCE(cal.timezone, 'UTC') AS calendar_timezone,
            COALESCE(a.agent_id, cal.agent_id) AS agent_id,
            ag.name AS agent_name,
            ${SQL_CLIENT_REMINDER_SENT_AT}
     FROM appointments a
     LEFT JOIN contacts c ON c.id = a.contact_id AND c.organization_id = a.organization_id
     LEFT JOIN calendars cal ON cal.id = a.calendar_id AND cal.organization_id = a.organization_id
     LEFT JOIN agents ag ON ag.id = COALESCE(a.agent_id, cal.agent_id) AND ag.organization_id = a.organization_id
     WHERE a.id = $1 AND a.organization_id = $2`,
    [appointmentId, orgId]
  );
  return result.rows[0] ?? null;
}

export async function updateAppointment(
  orgId: string,
  appointmentId: string,
  data: Partial<AppointmentData>
): Promise<AppointmentRow | null> {
  const appointment = await applyAppointmentUpdate(orgId, appointmentId, data);
  // Reprogramada, reactivada o con otro contacto o agente
  if (appointment) {
    await stopFollowups(orgId, appointment);
    await syncReminders(appointment);
  }
  return appointment;
}

async function applyAppointmentUpdate(
  orgId: string,
  appointmentId: string,
  data: Partial<AppointmentData>
): Promise<AppointmentRow | null> {
  if (data.contactId) await assertOwned({ query }, 'contacts', 'Contact', data.contactId, orgId);
  if (data.agentId) await assertOwned({ query }, 'agents', 'Agent', data.agentId, orgId);

  const setClauses: string[] = ['updated_at = NOW()'];
  const values: unknown[] = [];
  let idx = 1;

  if (data.title !== undefined) {
    setClauses.push(`title = $${idx++}`);
    values.push(data.title);
  }
  if (data.description !== undefined) {
    setClauses.push(`description = $${idx++}`);
    values.push(data.description);
  }
  if (data.startTime !== undefined) {
    // web-104: con otra hora, la confirmación del cliente ya no vale
    setClauses.push(`confirmed_at = CASE WHEN start_time = $${idx}::timestamptz THEN confirmed_at END`);
    setClauses.push(`start_time = $${idx++}::timestamptz`);
    values.push(data.startTime);
  }
  if (data.endTime !== undefined) {
    setClauses.push(`end_time = $${idx++}::timestamptz`);
    values.push(data.endTime);
  }
  if (data.status !== undefined) {
    // web-104: una cita que vuelve a estar activa se puede ofrecer reagendar otra vez si se cancela de nuevo
    setClauses.push(`reschedule_offered_at = CASE WHEN $${idx}::text = 'cancelled' THEN reschedule_offered_at END`);
    setClauses.push(`reschedule_offer_due_at = CASE WHEN $${idx}::text = 'cancelled' THEN reschedule_offer_due_at END`);
    setClauses.push(`status = $${idx++}`);
    values.push(data.status);
  }
  if (data.contactId !== undefined) {
    setClauses.push(`contact_id = $${idx++}`);
    values.push(data.contactId);
  }
  if (data.agentId !== undefined) {
    setClauses.push(`agent_id = $${idx++}`);
    values.push(data.agentId);
  }

  const timesChange = data.startTime !== undefined || data.endTime !== undefined;
  // A status other than "cancelled" may bring a cancelled appointment back: its slot must be free again
  const mayReactivate = data.status !== undefined && data.status !== 'cancelled';

  if (!timesChange && !mayReactivate) {
    values.push(appointmentId, orgId);
    const result = await query<AppointmentRow>(
      `UPDATE appointments SET ${setClauses.join(', ')}
       WHERE id = $${idx++} AND organization_id = $${idx}
       RETURNING *`,
      values
    );
    return result.rows[0] ?? null;
  }

  // Rescheduling: same per-calendar advisory lock as createAppointment, so the overlap check and the
  // UPDATE are atomic with respect to any other booking or rescheduling of that calendar.
  const client = await getClient();
  try {
    await client.query('BEGIN');

    const lookup = await client.query<{ calendar_id: string }>(
      'SELECT calendar_id FROM appointments WHERE id = $1 AND organization_id = $2',
      [appointmentId, orgId]
    );
    if (!lookup.rows[0]) {
      await client.query('ROLLBACK');
      return null;
    }
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [lookup.rows[0].calendar_id]);

    const currentResult = await client.query<{
      calendar_id: string;
      start_time: string | Date;
      end_time: string | Date;
      status: string;
    }>(
      'SELECT calendar_id, start_time, end_time, status FROM appointments WHERE id = $1 AND organization_id = $2 FOR UPDATE',
      [appointmentId, orgId]
    );
    const current = currentResult.rows[0];
    if (!current) {
      await client.query('ROLLBACK');
      return null;
    }

    const effectiveStart = data.startTime ?? new Date(current.start_time).toISOString();
    const effectiveEnd = data.endTime ?? new Date(current.end_time).toISOString();
    const effectiveStatus = data.status ?? current.status;
    const reactivated = current.status === 'cancelled' && effectiveStatus !== 'cancelled';

    if (timesChange && new Date(effectiveEnd).getTime() <= new Date(effectiveStart).getTime()) {
      throw new AppError(400, 'The end time must be after the start time', 'INVALID_TIME_RANGE');
    }

    if (effectiveStatus !== 'cancelled' && (timesChange || reactivated)) {
      const overlap = await client.query<{ id: string }>(
        `SELECT id FROM appointments
         WHERE calendar_id = $1
           AND organization_id = $2
           AND id <> $3
           AND status != 'cancelled'
           AND tstzrange(start_time, end_time) && tstzrange($4::timestamptz, $5::timestamptz)`,
        [current.calendar_id, orgId, appointmentId, effectiveStart, effectiveEnd]
      );
      if (overlap.rows.length > 0) {
        throw new AppError(409, 'This time slot is already booked', 'SLOT_TAKEN');
      }
    }

    values.push(appointmentId, orgId);
    const updated = await client.query<AppointmentRow>(
      `UPDATE appointments SET ${setClauses.join(', ')}
       WHERE id = $${idx++} AND organization_id = $${idx}
       RETURNING *`,
      values
    );
    await client.query('COMMIT');
    return updated.rows[0] ?? null;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function cancelAppointment(
  orgId: string,
  appointmentId: string
): Promise<AppointmentRow | null> {
  const result = await query<AppointmentRow>(
    `UPDATE appointments
     SET status = 'cancelled', updated_at = NOW()
     WHERE id = $1 AND organization_id = $2
     RETURNING *`,
    [appointmentId, orgId]
  );
  const appointment = result.rows[0] ?? null;
  if (appointment) await syncReminders(appointment);
  return appointment;
}
