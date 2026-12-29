import { query, getClient, systemQuery } from '../config/database';
import { billingFamily } from './billing-family.service';
import { PARTNER_PROGRAM, planLimitsOf } from '@gensmart/shared';
import { contactsToCsv } from './contact-export';
import type { ExportLanguage } from './appointment-export.service';

/** El tope de contactos se cuenta sobre toda la familia (madre + subcuentas). */
const familyQuery = systemQuery('plan-limits-family');


export interface ContactFilters {
  search?: string;
  agentId?: string;
  /** Una etapa o varias (web-55); las que no son lead/opportunity/customer se ignoran. */
  funnelStage?: string | string[];
  scoreMin?: number;
  scoreMax?: number;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  page?: number;
  limit?: number;
  /** Tope de `limit` (100 para la lista). Solo la exportación lo sube (web-55b); no viene de la URL. */
  maxLimit?: number;
}

export interface ContactRow {
  id: string;
  organization_id: string;
  agent_id: string | null;
  agent_name?: string | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  avatar_url: string | null;
  ai_summary: string | null;
  ai_score: number | null;
  ai_service: string | null;
  funnel_stage: string;
  funnel_updated_at: string | null;
  /** web-55 (088): cuándo se puntuó por última vez. */
  ai_scored_at?: string | null;
  custom_variables: Record<string, unknown>;
  source_channel: string | null;
  tags: string[];
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface UpdateContactData {
  name?: string;
  phone?: string;
  email?: string;
  funnel_stage?: string;
  tags?: string[];
  notes?: string;
}

export const FUNNEL_STAGES = ['lead', 'opportunity', 'customer'] as const;

/**
 * El filtro de etapa (web-55): `lead`, `lead,opportunity` o un arreglo (`?stage=lead&stage=customer`, o el
 * cuerpo del CSV). Devuelve las etapas válidas sin repetir, en el orden del embudo.
 */
export function parseStages(raw: unknown): string[] {
  const parts = (Array.isArray(raw) ? raw : [raw])
    .filter((v): v is string => typeof v === 'string')
    .flatMap((v) => v.split(','))
    .map((v) => v.trim());
  return FUNNEL_STAGES.filter((s) => parts.includes(s));
}

/**
 * Contactos contra el límite del plan (null = ilimitado), para el aviso de Contactos. web-60: cuenta
 * toda la familia (madre + subcuentas) contra el plan de la madre (que la subcuenta refleja).
 */
export async function getContactUsage(orgId: string, plan: string): Promise<{ used: number; limit: number | null }> {
  const limit = planLimitsOf(plan).contacts;
  const { orgIds } = await billingFamily(orgId);
  // web-65: los contactos del agente de demo de un socio no cuentan en el plan
  const r = await familyQuery<{ count: string }>(
    `SELECT COUNT(*) AS count FROM contacts c
     WHERE c.organization_id = ANY($1::uuid[])
       AND NOT EXISTS (SELECT 1 FROM agents a WHERE a.id = c.agent_id AND a.partner_demo_of IS NOT NULL)`,
    [orgIds]
  );
  return { used: parseInt(r.rows[0]?.count ?? '0', 10), limit: Number.isFinite(limit) ? limit : null };
}

export async function getContacts(
  orgId: string,
  filters: ContactFilters
): Promise<{
  contacts: ContactRow[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> {
  const {
    search,
    agentId,
    funnelStage,
    scoreMin,
    scoreMax,
    sortBy = 'created_at',
    sortOrder = 'desc',
    page = 1,
    limit = 20,
    maxLimit = 100,
  } = filters;

  const pageNum = Math.max(1, page);
  const limitNum = Math.min(maxLimit, Math.max(1, limit));
  const offset = (pageNum - 1) * limitNum;

  const conditions: string[] = ['c.organization_id = $1'];
  const filterParams: unknown[] = [orgId];
  let paramIndex = 2;

  if (search) {
    conditions.push(
      `(c.name ILIKE $${paramIndex} OR c.email ILIKE $${paramIndex} OR c.phone ILIKE $${paramIndex})`
    );
    filterParams.push(`%${search}%`);
    paramIndex++;
  }

  if (agentId) {
    conditions.push(`c.agent_id = $${paramIndex}`);
    filterParams.push(agentId);
    paramIndex++;
  }

  const stages = parseStages(funnelStage);
  if (stages.length > 0) {
    conditions.push(`c.funnel_stage = ANY($${paramIndex}::text[])`);
    filterParams.push(stages);
    paramIndex++;
  } else if (typeof funnelStage === 'string' && funnelStage !== '') {
    // Igual que antes: una etapa desconocida no devuelve nada
    conditions.push(`c.funnel_stage = $${paramIndex}`);
    filterParams.push(funnelStage);
    paramIndex++;
  }

  if (scoreMin !== undefined) {
    conditions.push(`c.ai_score >= $${paramIndex}`);
    filterParams.push(scoreMin);
    paramIndex++;
  }

  if (scoreMax !== undefined) {
    conditions.push(`c.ai_score <= $${paramIndex}`);
    filterParams.push(scoreMax);
    paramIndex++;
  }

  const where = conditions.join(' AND ');

  const allowedSort: Record<string, string> = {
    created_at: 'c.created_at',
    name: 'c.name',
    ai_score: 'c.ai_score',
    funnel_stage: 'c.funnel_stage',
    updated_at: 'c.updated_at',
  };
  const sortColumn = allowedSort[sortBy] ?? 'c.created_at';
  const sortDir = sortOrder === 'asc' ? 'ASC' : 'DESC';

  const countResult = await query<{ count: string }>(
    `SELECT COUNT(*) as count FROM contacts c WHERE ${where}`,
    filterParams
  );
  const total = parseInt(countResult.rows[0]?.count ?? '0', 10);

  const limitIdx = paramIndex;
  const offsetIdx = paramIndex + 1;

  const result = await query<ContactRow>(
    `SELECT c.*, a.name as agent_name
     FROM contacts c
     LEFT JOIN agents a ON c.agent_id = a.id
     WHERE ${where}
     ORDER BY ${sortColumn} ${sortDir}
     LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
    [...filterParams, limitNum, offset]
  );

  return {
    contacts: result.rows,
    total,
    page: pageNum,
    limit: limitNum,
    totalPages: Math.ceil(total / limitNum),
  };
}

export async function getContactById(
  orgId: string,
  contactId: string
): Promise<ContactRow | null> {
  const result = await query<ContactRow>(
    `SELECT c.*, a.name as agent_name
     FROM contacts c
     LEFT JOIN agents a ON c.agent_id = a.id
     WHERE c.id = $1 AND c.organization_id = $2`,
    [contactId, orgId]
  );
  return result.rows[0] ?? null;
}

export async function updateContact(
  orgId: string,
  contactId: string,
  data: UpdateContactData
): Promise<ContactRow | null> {
  const setClauses: string[] = [];
  const params: unknown[] = [];
  let paramIndex = 1;

  if (data.name !== undefined) {
    setClauses.push(`name = $${paramIndex}`);
    params.push(data.name);
    paramIndex++;
  }
  if (data.phone !== undefined) {
    setClauses.push(`phone = $${paramIndex}`);
    params.push(data.phone);
    paramIndex++;
  }
  if (data.email !== undefined) {
    setClauses.push(`email = $${paramIndex}`);
    params.push(data.email);
    paramIndex++;
  }
  if (data.funnel_stage !== undefined) {
    setClauses.push(`funnel_stage = $${paramIndex}`);
    params.push(data.funnel_stage);
    paramIndex++;
    setClauses.push(`funnel_updated_at = NOW()`);
  }
  if (data.tags !== undefined) {
    setClauses.push(`tags = $${paramIndex}`);
    params.push(JSON.stringify(data.tags));
    paramIndex++;
  }
  if (data.notes !== undefined) {
    setClauses.push(`notes = $${paramIndex}`);
    params.push(data.notes);
    paramIndex++;
  }

  if (setClauses.length === 0) {
    return getContactById(orgId, contactId);
  }

  setClauses.push(`updated_at = NOW()`);
  params.push(contactId, orgId);

  const result = await query<ContactRow>(
    `UPDATE contacts SET ${setClauses.join(', ')}
     WHERE id = $${paramIndex} AND organization_id = $${paramIndex + 1}
     RETURNING *`,
    params
  );
  return result.rows[0] ?? null;
}

export async function deleteContact(orgId: string, contactId: string): Promise<boolean> {
  const client = await getClient();
  try {
    await client.query('BEGIN');

    // 0. The contact must belong to the organization before anything is touched
    const owned = await client.query('SELECT 1 FROM contacts WHERE id = $1 AND organization_id = $2', [contactId, orgId]);
    if ((owned.rowCount ?? 0) === 0) {
      await client.query('ROLLBACK');
      return false;
    }

    // 1. Delete messages from this contact's conversations
    await client.query(
      `DELETE FROM messages WHERE conversation_id IN (
        SELECT id FROM conversations WHERE contact_id = $1 AND organization_id = $2
      )`,
      [contactId, orgId]
    );

    // 2. Unlink appointments (keep appointments, remove contact + conversation references)
    await client.query(
      `UPDATE appointments SET contact_id = NULL, conversation_id = NULL
       WHERE organization_id = $2
         AND (contact_id = $1
              OR conversation_id IN (
                SELECT id FROM conversations WHERE contact_id = $1 AND organization_id = $2
              ))`,
      [contactId, orgId]
    );

    // 3. Delete conversations
    await client.query(
      'DELETE FROM conversations WHERE contact_id = $1 AND organization_id = $2',
      [contactId, orgId]
    );

    // 4. Delete the contact
    const result = await client.query(
      'DELETE FROM contacts WHERE id = $1 AND organization_id = $2',
      [contactId, orgId]
    );

    await client.query('COMMIT');
    return (result.rowCount ?? 0) > 0;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function getContactConversations(orgId: string, contactId: string) {
  const result = await query<{
    id: string;
    agent_id: string;
    agent_name: string | null;
    channel: string;
    status: string;
    message_count: number;
    last_message_at: string | null;
    created_at: string;
    closed_outcome: string | null;
  }>(
    `SELECT c.id, c.agent_id, a.name as agent_name, c.channel, c.status,
            c.message_count, c.last_message_at, c.created_at, c.closed_outcome
     FROM conversations c
     LEFT JOIN agents a ON c.agent_id = a.id
     WHERE c.contact_id = $1 AND c.organization_id = $2
     ORDER BY c.created_at DESC`,
    [contactId, orgId]
  );
  return result.rows;
}

export interface TimelineEvent {
  type: string;
  description: string;
  date: string;
  metadata?: Record<string, unknown>;
}

/**
 * La actividad del contacto. Hasta web-54: inicio y cierre de sus conversaciones. web-55 agrega (sin cambiar
 * esos dos): los pedidos de ayuda (`conversation_events`), sus citas, el último cambio de etapa
 * (`funnel_updated_at`; no hay historial de etapas) y el último puntaje (`ai_scored_at`, migración 088).
 */
export async function getContactTimeline(orgId: string, contactId: string): Promise<TimelineEvent[]> {
  const check = await query<{
    id: string;
    funnel_stage: string;
    funnel_updated_at: string | null;
    ai_score: number | null;
    ai_scored_at: string | null;
  }>(
    'SELECT id, funnel_stage, funnel_updated_at, ai_score, ai_scored_at FROM contacts WHERE id = $1 AND organization_id = $2',
    [contactId, orgId]
  );
  const contact = check.rows[0];
  if (!contact) return [];

  const [convResult, handoffs, appts] = await Promise.all([
    query<{
      id: string;
      created_at: string;
      channel: string;
      status: string;
      last_message_at: string | null;
      closed_outcome: string | null;
    }>(
      `SELECT id, created_at, channel, status, last_message_at, closed_outcome
       FROM conversations WHERE contact_id = $1 AND organization_id = $2 ORDER BY created_at DESC`,
      [contactId, orgId]
    ),
    query<{ id: string; conversation_id: string; created_at: string; reason: string | null }>(
      `SELECT e.id, e.conversation_id, e.created_at, e.data->>'reason' AS reason
       FROM conversation_events e
       JOIN conversations c ON c.id = e.conversation_id
       WHERE c.contact_id = $1 AND c.organization_id = $2 AND e.organization_id = $2
         AND e.type = 'handoff_requested'`,
      [contactId, orgId]
    ),
    query<{ id: string; title: string | null; start_time: string; status: string; created_at: string }>(
      `SELECT id, title, start_time, status, created_at FROM appointments
       WHERE contact_id = $1 AND organization_id = $2`,
      [contactId, orgId]
    ),
  ]);

  const events: TimelineEvent[] = [];
  for (const conv of convResult.rows) {
    events.push({
      type: 'conversation_started',
      description: `Conversation started via ${conv.channel}`,
      date: conv.created_at,
      metadata: { conversationId: conv.id, channel: conv.channel },
    });
    if (conv.status === 'closed' && conv.last_message_at) {
      events.push({
        type: 'conversation_closed',
        description: 'Conversation closed',
        date: conv.last_message_at,
        metadata: { conversationId: conv.id, ...(conv.closed_outcome ? { outcome: conv.closed_outcome } : {}) },
      });
    }
  }
  for (const h of handoffs.rows) {
    events.push({
      type: 'handoff_requested',
      description: 'The agent asked for help',
      date: h.created_at,
      metadata: { conversationId: h.conversation_id, ...(h.reason ? { reason: h.reason } : {}) },
    });
  }
  for (const a of appts.rows) {
    events.push({
      type: 'appointment_booked',
      description: `Appointment booked${a.title ? `: ${a.title}` : ''}`,
      date: a.created_at,
      metadata: { appointmentId: a.id, title: a.title, startTime: a.start_time, status: a.status },
    });
  }
  if (contact.funnel_updated_at) {
    events.push({
      type: 'stage_changed',
      description: `Moved to ${contact.funnel_stage}`,
      date: contact.funnel_updated_at,
      metadata: { stage: contact.funnel_stage },
    });
  }
  if (contact.ai_scored_at && contact.ai_score !== null) {
    events.push({
      type: 'scored',
      description: `Scored ${contact.ai_score}/10`,
      date: contact.ai_scored_at,
      metadata: { score: contact.ai_score },
    });
  }

  events.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  return events;
}

export async function updateContactStage(
  orgId: string,
  contactId: string,
  newStage: string
): Promise<ContactRow | null> {
  const validStages = ['lead', 'opportunity', 'customer'];
  if (!validStages.includes(newStage)) {
    throw new Error(`Invalid stage. Must be one of: ${validStages.join(', ')}`);
  }

  const result = await query<ContactRow>(
    `UPDATE contacts
     SET funnel_stage = $1, funnel_updated_at = NOW(), updated_at = NOW()
     WHERE id = $2 AND organization_id = $3
     RETURNING *`,
    [newStage, contactId, orgId]
  );
  return result.rows[0] ?? null;
}

export const EXPORT_MAX_ROWS = 10000;

export async function exportContactsCSV(
  orgId: string,
  filters: ContactFilters,
  lang: ExportLanguage = 'en'
): Promise<string> {
  // web-55b: antes la lista recortaba a 100 filas; la exportación entrega todos (hasta 10.000)
  const { contacts } = await getContacts(orgId, { ...filters, limit: EXPORT_MAX_ROWS, maxLimit: EXPORT_MAX_ROWS, page: 1 });
  // web-76: fecha y hora en la zona de la organización (la de Ajustes), como el CSV de la Agenda
  const tzRes = await query<{ tz: string | null }>(`SELECT settings->>'timezone' AS tz FROM organizations WHERE id = $1`, [orgId]);
  return contactsToCsv(contacts, lang, validExportZone(tzRes.rows[0]?.tz));
}

function validExportZone(tz: string | null | undefined): string {
  if (!tz) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

/**
 * ¿El contacto nuevo cabe en el límite? Es un límite suave: el contacto se crea igual y solo se avisa.
 * web-65: si lo creó el agente de demo de un socio (`agentId`), cuenta contra el tope propio del demo
 * (`PARTNER_PROGRAM.demoAgent.contacts`, solo sus contactos) y `demoAgentId` lo indica para el aviso.
 */
export async function checkContactLimit(
  orgId: string,
  agentId: string | null = null
): Promise<{ allowed: boolean; current: number; limit: number; demoAgentId: string | null }> {
  if (agentId) {
    const demo = await query<{ partner_demo_of: string | null }>('SELECT partner_demo_of FROM agents WHERE id = $1', [agentId]);
    if (demo.rows[0]?.partner_demo_of) {
      const cap = PARTNER_PROGRAM.demoAgent.contacts;
      const r = await query<{ count: string }>('SELECT COUNT(*) AS count FROM contacts WHERE agent_id = $1', [agentId]);
      const current = parseInt(r.rows[0]?.count ?? '0', 10);
      return { allowed: current < cap, current, limit: cap, demoAgentId: agentId };
    }
  }
  // web-60: el plan de la madre contra los contactos de toda la familia
  const { billingOrgId, orgIds } = await billingFamily(orgId);
  const planResult = await familyQuery<{ plan: string }>(
    'SELECT plan FROM organizations WHERE id = $1',
    [billingOrgId]
  );
  const contactLimit = planLimitsOf(planResult.rows[0]?.plan).contacts;

  // web-65: sin los contactos del agente de demo
  const result = await familyQuery<{ count: string }>(
    `SELECT COUNT(*) as count FROM contacts c
     WHERE c.organization_id = ANY($1::uuid[])
       AND NOT EXISTS (SELECT 1 FROM agents a WHERE a.id = c.agent_id AND a.partner_demo_of IS NOT NULL)`,
    [orgIds]
  );
  const current = parseInt(result.rows[0]?.count ?? '0', 10);

  const isAllowed = !isFinite(contactLimit) || current < contactLimit;
  const limitNum = isFinite(contactLimit) ? contactLimit : -1;

  return { allowed: isAllowed, current, limit: limitNum, demoAgentId: null };
}
