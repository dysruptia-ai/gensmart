/**
 * web-65: agente de demo del socio (`agents.partner_demo_of`). Uno por socio aprobado, en la organización
 * de su usuario (de la que es dueño), con las funciones de Pro y sus propios topes
 * (`PARTNER_PROGRAM.demoAgent`, ver `limitsForAgent`).
 * - `resolveDemoCreation`: ¿puede este usuario crear su demo en esta organización? (Crear agente con `?partnerDemo=1`).
 * - `getDemoAgentView`: lo que muestra Socios.
 * - `resetDemoData`: "Limpiar datos de la demo" (una vez al día).
 */
import { PARTNER_PROGRAM, type PartnerDemoAgentView } from '@gensmart/shared';
import { getClient, query } from '../config/database';
import { AppError } from '../middleware/errorHandler';
import { getDemoMessageUsage } from './usage.service';

/** "Limpiar datos de la demo": como máximo una vez cada 24 horas. */
export const DEMO_RESET_INTERVAL_MS = 24 * 60 * 60 * 1000;

/**
 * El socio aprobado de este usuario, si puede crear su agente de demo en `orgId`: tiene que ser el dueño
 * de esa organización (la de su usuario) y no tener ya uno. Lanza 403/409 si no.
 */
export async function resolveDemoCreation(userId: string, orgId: string): Promise<string> {
  const r = await query<{ id: string; status: string; is_owner: boolean; has_demo: boolean }>(
    `SELECT p.id, p.status,
            EXISTS (SELECT 1 FROM users u JOIN user_organizations uo ON uo.user_id = u.id AND uo.organization_id = u.organization_id
                    WHERE u.id = p.user_id AND u.organization_id = $2 AND uo.role = 'owner') AS is_owner,
            EXISTS (SELECT 1 FROM agents a WHERE a.partner_demo_of = p.id) AS has_demo
     FROM partners p WHERE p.user_id = $1`,
    [userId, orgId]
  );
  const p = r.rows[0];
  if (!p || p.status !== 'approved') throw new AppError(403, 'Only an approved partner can create a demo agent', 'NOT_APPROVED_PARTNER');
  if (!p.is_owner) throw new AppError(403, 'The demo agent is created in the organization you own', 'NOT_PARTNER_ORG');
  if (p.has_demo) throw new AppError(409, 'You already have a demo agent', 'DEMO_AGENT_EXISTS');
  return p.id;
}

/** El agente de demo de un socio, para Socios (null si todavía no lo creó). */
export async function getDemoAgentView(partnerId: string): Promise<PartnerDemoAgentView | null> {
  const r = await query<{ id: string; name: string; status: string; demo_reset_at: Date | null; contacts: string }>(
    `SELECT a.id, a.name, a.status, a.demo_reset_at,
            (SELECT COUNT(*) FROM contacts c WHERE c.agent_id = a.id) AS contacts
     FROM agents a WHERE a.partner_demo_of = $1`,
    [partnerId]
  );
  const a = r.rows[0];
  if (!a) return null;
  const usage = await getDemoMessageUsage(a.id).catch(() => ({ used: 0, limit: PARTNER_PROGRAM.demoAgent.messagesPerMonth }));
  return {
    id: a.id,
    name: a.name,
    status: a.status,
    resetAt: a.demo_reset_at ? a.demo_reset_at.toISOString() : null,
    messagesUsed: usage.used,
    messagesLimit: usage.limit,
    contacts: Number(a.contacts),
    contactsLimit: PARTNER_PROGRAM.demoAgent.contacts,
  };
}

export interface DemoResetResult {
  conversations: number;
  contacts: number;
  appointments: number;
  resetAt: string;
}

/**
 * "Limpiar datos de la demo": borra las conversaciones (con sus mensajes, notas y datos capturados), los
 * contactos y las citas de ESE agente. Deja su configuración, base de conocimiento, herramientas y canales.
 * Una vez al día (409 `DEMO_RESET_TOO_SOON` con `nextAt`). Solo el socio dueño, en su organización.
 */
export async function resetDemoData(userId: string, orgId: string, agentId: string, now: Date = new Date()): Promise<DemoResetResult> {
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const a = (
      await client.query<{ id: string; demo_reset_at: Date | null }>(
        `SELECT a.id, a.demo_reset_at FROM agents a JOIN partners p ON p.id = a.partner_demo_of
         WHERE a.id = $1 AND a.organization_id = $2 AND p.user_id = $3 FOR UPDATE OF a`,
        [agentId, orgId, userId]
      )
    ).rows[0];
    if (!a) throw new AppError(404, 'Demo agent not found', 'NOT_FOUND');
    if (a.demo_reset_at && now.getTime() - a.demo_reset_at.getTime() < DEMO_RESET_INTERVAL_MS) {
      const nextAt = new Date(a.demo_reset_at.getTime() + DEMO_RESET_INTERVAL_MS).toISOString();
      throw new AppError(409, 'Demo data can be cleared once a day', 'DEMO_RESET_TOO_SOON', { nextAt });
    }

    // Citas: las de sus conversaciones o sus contactos (la FK las dejaría huérfanas en la Agenda)
    const appts = await client.query(
      `DELETE FROM appointments
       WHERE conversation_id IN (SELECT id FROM conversations WHERE agent_id = $1)
          OR contact_id IN (SELECT id FROM contacts WHERE agent_id = $1)`,
      [agentId]
    );
    // Conversaciones: mensajes, notas, etiquetas, eventos y lo generado por IA van en cascada
    const convs = await client.query('DELETE FROM conversations WHERE agent_id = $1', [agentId]);
    // Contactos del agente (con sus datos capturados). Una conversación de otro agente con ese contacto
    // impide borrarlo (FK RESTRICT): ese contacto también es de otro agente y se queda.
    const contacts = await client.query(
      `DELETE FROM contacts c WHERE c.agent_id = $1
         AND NOT EXISTS (SELECT 1 FROM conversations cv WHERE cv.contact_id = c.id)`,
      [agentId]
    );
    await client.query('UPDATE agents SET demo_reset_at = $2, updated_at = NOW() WHERE id = $1', [agentId, now.toISOString()]);
    await client.query('COMMIT');
    return {
      conversations: convs.rowCount ?? 0,
      contacts: contacts.rowCount ?? 0,
      appointments: appts.rowCount ?? 0,
      resetAt: now.toISOString(),
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
