/**
 * web-102b: "objetivo cumplido". Si la conversación ya tiene una cita por delante o un pedido reciente, el
 * seguimiento proactivo no vuelve a escribir, aunque haya quedado una pregunta pendiente.
 */
import { query } from '../config/database';
import { DROPI_VOID_STATUS_PATTERN } from './dropi-sales/core';

/** Un pedido deja de frenar el seguimiento a los 7 días. */
export const GOAL_ORDER_DAYS = 7;

/** Pedido de Dropi que vale: confirmado por la API y no cancelado, devuelto ni rechazado. También lo usa la atribución. */
export const liveOrderSql = (alias: string): string =>
  `${alias}.status_local = 'creada' AND COALESCE(${alias}.status_cached, '') !~* '${DROPI_VOID_STATUS_PATTERN}'`;

/** Cita que vale: no cancelada. También lo usa la atribución. */
export const liveAppointmentSql = (alias: string): string => `${alias}.status IS DISTINCT FROM 'cancelled'`;

export interface ReachedGoal {
  kind: 'appointment' | 'order';
  /** Cuándo es la cita, o cuándo se creó el pedido. */
  at: string;
  /** Zona del calendario de la cita. */
  timezone: string | null;
}

/**
 * El objetivo cumplido de una conversación, o null:
 * - una cita no cancelada que no ha terminado, de la conversación o del mismo contacto con el mismo agente
 *   (el de la cita; si no tiene, el de la conversación donde se agendó o el del calendario), o
 * - un pedido de Dropi válido de la conversación creado en los últimos 7 días.
 */
export async function goalReachedFor(conversationId: string, now = new Date()): Promise<ReachedGoal | null> {
  const r = await query<{ kind: ReachedGoal['kind']; at: string | Date; timezone: string | null }>(
    `(SELECT 'appointment' AS kind, ap.start_time AS at, cal.timezone
      FROM conversations c
      JOIN appointments ap ON ap.organization_id = c.organization_id AND (ap.conversation_id = c.id OR ap.contact_id = c.contact_id)
      LEFT JOIN calendars cal ON cal.id = ap.calendar_id
      LEFT JOIN conversations src ON src.id = ap.conversation_id
      WHERE c.id = $1 AND ${liveAppointmentSql('ap')} AND ap.end_time > $2::timestamptz
        AND (ap.conversation_id = c.id OR COALESCE(ap.agent_id, src.agent_id, cal.agent_id) = c.agent_id)
      ORDER BY ap.start_time LIMIT 1)
     UNION ALL
     (SELECT 'order', d.created_at, NULL
      FROM conversations c
      JOIN dropi_orders d ON d.conversation_id = c.id AND d.organization_id = c.organization_id
      WHERE c.id = $1 AND ${liveOrderSql('d')} AND d.created_at > $2::timestamptz - INTERVAL '${GOAL_ORDER_DAYS} days'
      ORDER BY d.created_at DESC LIMIT 1)`,
    [conversationId, now.toISOString()]
  );
  const row = r.rows.find((x) => x.kind === 'appointment') ?? r.rows[0];
  return row ? { kind: row.kind, at: new Date(row.at).toISOString(), timezone: row.timezone } : null;
}
