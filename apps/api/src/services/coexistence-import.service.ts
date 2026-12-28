/**
 * web-95: coexistencia de WhatsApp (A3). Convierte lo que web-94 guardó crudo en `coexistence_sync_payloads`
 * en contactos, conversaciones y mensajes, y maneja la desconexión del número.
 *
 * - `smb_app_state_sync` → contactos (respeta el límite del plan).
 * - `history` → conversaciones y mensajes importados.
 * - `account_update` → desconexión (solo agentes en coexistencia).
 * - `smb_message_echoes` NO se procesa aquí (web-96).
 *
 * Lo importado nunca llama al agente, no cuenta uso, no deja no leídos ni "necesita a alguien" y no emite un
 * socket por mensaje (uno por conversación al terminar el payload). Todo es idempotente: los mensajes se
 * identifican por `external_id` (id de Meta) dentro del agente, y los contactos por `organization_id + phone`.
 *
 * Intentos: no hay columna; `error` guarda `"<n>|<código>"` y el barrido deja de reintentar con n ≥ 3.
 * Nunca se guardan ni registran datos personales (teléfonos, nombres, textos).
 */
import { query as dbQuery } from '../config/database';
import { getIO } from '../config/websocket';
import { recordChannelAuthFailure } from './channel-health.service';
import { sanitizeCustomerName, sanitizePhone } from './contact-identity';
import { checkContactLimit } from './contact.service';
import { notifyContactLimitReached } from './usage.service';
import { orgSummaryLanguage, type SummaryLang } from './summary-language';
import { HISTORY_SHARING_OFF_CODE } from './whatsapp-coexistence.service';

export const MAX_ATTEMPTS = 3;
export const RECENT_THREAD_MS = 7 * 24 * 60 * 60 * 1000;
export const PROCESSABLE_FIELDS = ['smb_app_state_sync', 'history', 'account_update'] as const;
export const DISCONNECT_EVENTS = ['PARTNER_REMOVED', 'ACCOUNT_OFFBOARDED'] as const;

type QueryFn = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<{ rows: T[]; rowCount: number | null }>;

export interface ImportDeps {
  query: QueryFn;
  checkContactLimit: typeof checkContactLimit;
  notifyContactLimitReached: typeof notifyContactLimitReached;
  recordChannelAuthFailure: typeof recordChannelAuthFailure;
  emit: (orgId: string, event: string, payload: Record<string, unknown>) => void;
  now: () => Date;
}

export const defaultImportDeps: ImportDeps = {
  query: dbQuery,
  checkContactLimit,
  notifyContactLimitReached,
  recordChannelAuthFailure,
  emit: (orgId, event, payload) => {
    try {
      getIO().to(`org:${orgId}`).emit(event, payload);
    } catch {
      // WebSocket sin iniciar (pruebas, scripts)
    }
  },
  now: () => new Date(),
};

interface PayloadRow {
  id: string;
  organization_id: string;
  agent_id: string;
  field: string;
  payload: Record<string, unknown>;
  processed_at: string | null;
  error: string | null;
}

interface AgentRow {
  id: string;
  organization_id: string;
  whatsapp_config: Record<string, unknown> | null;
}

// ── Contactos ────────────────────────────────────────────────────────────────

/**
 * Busca o crea contactos con el límite del plan: consulta el límite una vez por payload, deja de crear al
 * llegar y avisa una sola vez. Los existentes se siguen actualizando (solo el nombre vacío).
 */
class ContactResolver {
  private room: number | null = null; // contactos nuevos que aún caben; null = sin consultar; -1 = sin límite
  private notified = false;
  private limitInfo: { current: number; limit: number; demoAgentId: string | null } | null = null;
  public limitReached = false;

  constructor(private deps: ImportDeps, private orgId: string, private agentId: string) {}

  private async hasRoom(): Promise<boolean> {
    if (this.room === null) {
      const r = await this.deps.checkContactLimit(this.orgId, this.agentId);
      this.limitInfo = { current: r.current, limit: r.limit, demoAgentId: r.demoAgentId };
      this.room = r.limit < 0 ? -1 : Math.max(r.limit - r.current, 0);
    }
    if (this.room === -1 || this.room > 0) return true;
    this.limitReached = true;
    if (!this.notified && this.limitInfo) {
      this.notified = true;
      await this.deps
        .notifyContactLimitReached(this.orgId, this.limitInfo.current, this.limitInfo.limit, this.limitInfo.demoAgentId)
        .catch((err: unknown) => console.error('[coexistence-import] Failed to notify contact limit:', (err as Error).message));
    }
    return false;
  }

  /** `created` | `updated` | `unchanged` con su id; `limit` si no cabe uno nuevo. */
  async resolve(phone: string, name: string | null): Promise<{ id: string | null; outcome: 'created' | 'updated' | 'unchanged' | 'limit' }> {
    const existing = await this.deps.query<{ id: string; name: string | null }>(
      'SELECT id, name FROM contacts WHERE organization_id = $1 AND phone = $2 LIMIT 1',
      [this.orgId, phone],
    );
    const row = existing.rows[0];
    if (row) {
      if (name && !(row.name ?? '').trim()) {
        const upd = await this.deps.query(
          `UPDATE contacts SET name = $1, updated_at = NOW() WHERE id = $2 AND COALESCE(btrim(name), '') = ''`,
          [name, row.id],
        );
        if ((upd.rowCount ?? 0) > 0) return { id: row.id, outcome: 'updated' };
      }
      return { id: row.id, outcome: 'unchanged' };
    }
    if (!(await this.hasRoom())) return { id: null, outcome: 'limit' };
    const created = await this.deps.query<{ id: string }>(
      `INSERT INTO contacts (organization_id, agent_id, phone, name, source_channel, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'whatsapp', NOW(), NOW()) RETURNING id`,
      [this.orgId, this.agentId, phone, name],
    );
    if (this.room !== null && this.room > 0) this.room -= 1;
    return { id: created.rows[0]!.id, outcome: 'created' };
  }
}

/** El nombre del contacto de la app: `full_name` o `first_name`, con la misma validación que el resto. */
export function contactNameFrom(contact: { full_name?: unknown; first_name?: unknown } | undefined): string | null {
  return sanitizeCustomerName(contact?.full_name) ?? sanitizeCustomerName(contact?.first_name);
}

/** Teléfono como lo guarda el flujo entrante (`message.from`): solo dígitos, con código de país. */
export function normalizeWaPhone(raw: unknown): string | null {
  const p = sanitizePhone(raw);
  return p ? p.replace(/^\+/, '') : null;
}

export interface ContactCounts {
  created: number;
  updated: number;
  skipped: number;
  no_phone: number;
  limit: number;
}

type StateSyncItem = {
  type?: unknown;
  action?: unknown;
  contact?: { full_name?: unknown; first_name?: unknown; phone_number?: unknown };
};

export async function processContactsPayload(row: PayloadRow, deps: ImportDeps): Promise<ContactCounts> {
  const items = Array.isArray(row.payload['state_sync']) ? (row.payload['state_sync'] as StateSyncItem[]) : [];
  const counts: ContactCounts = { created: 0, updated: 0, skipped: 0, no_phone: 0, limit: 0 };
  const resolver = new ContactResolver(deps, row.organization_id, row.agent_id);
  for (const item of items) {
    // `remove` no borra nada; otros tipos se ignoran
    if (item?.type !== 'contact' || item.action !== 'add') {
      counts.skipped += 1;
      continue;
    }
    const phone = normalizeWaPhone(item.contact?.phone_number);
    if (!phone) {
      counts.no_phone += 1; // usuarios con nombre de usuario: fuera de v1
      continue;
    }
    const r = await resolver.resolve(phone, contactNameFrom(item.contact));
    if (r.outcome === 'created') counts.created += 1;
    else if (r.outcome === 'updated') counts.updated += 1;
    else if (r.outcome === 'limit') counts.limit += 1;
    else counts.skipped += 1;
  }
  await addSyncCounts(deps, row.agent_id, 'contacts', counts as unknown as Record<string, number>, {
    status: 'completed',
    completed_at: deps.now().toISOString(),
    ...(items.length === 0 ? { note: 'no_data' } : {}),
  });
  return counts;
}

// ── Historial ────────────────────────────────────────────────────────────────

type HistoryMessage = {
  from?: unknown;
  from_user_id?: unknown;
  id?: unknown;
  timestamp?: unknown;
  type?: unknown;
  text?: { body?: unknown };
  [key: string]: unknown;
};
type HistoryThread = { id?: unknown; context?: { wa_id?: unknown }; messages?: HistoryMessage[] };
type HistoryChunk = {
  metadata?: { phase?: unknown; chunk_order?: unknown; progress?: unknown };
  threads?: HistoryThread[];
  errors?: Array<{ code?: unknown }>;
};

export interface HistoryCounts {
  threads: number;
  messages: number;
  duplicates: number;
  media_placeholders: number;
  skipped_no_phone: number;
  skipped_limit: number;
  /** web-106: hilos que solo traían mensajes que Meta no pudo sincronizar (no se crea la conversación). */
  skipped_errors: number;
}

/**
 * web-106: elementos del historial que Meta no pudo sincronizar. La documentación del webhook `history` no
 * describe este caso; en la práctica llega `type: "errors"`. `unsupported` (con `errors[]`) es el formato
 * documentado del webhook `messages`, y se trata igual.
 */
export function isHistoryErrorMessage(msg: HistoryMessage): boolean {
  return msg.type === 'errors' || msg.type === 'unsupported' || (Array.isArray(msg['errors']) && msg['errors'].length > 0);
}

export const HISTORY_ERROR_TEXT: Record<SummaryLang, string> = {
  es: '[Mensaje que Meta no pudo importar]',
  en: '[Message that Meta could not import]',
};

const CAPTION_TYPES = ['image', 'video', 'document'];

/** Texto y metadatos de un mensaje del historial. */
export function historyMessageContent(msg: HistoryMessage, lang: SummaryLang = 'es'): { content: string; mediaPlaceholder: boolean } {
  if (isHistoryErrorMessage(msg)) return { content: HISTORY_ERROR_TEXT[lang], mediaPlaceholder: false };
  const type = typeof msg.type === 'string' ? msg.type : 'unknown';
  if (type === 'text') {
    const body = typeof msg.text?.body === 'string' ? msg.text.body : '';
    if (body) return { content: body, mediaPlaceholder: false };
    return { content: '[Archivo]', mediaPlaceholder: true };
  }
  if (CAPTION_TYPES.includes(type)) {
    const obj = msg[type] as { caption?: unknown } | undefined;
    const caption = typeof obj?.caption === 'string' ? obj.caption.trim() : '';
    return caption ? { content: caption, mediaPlaceholder: false } : { content: '[Archivo]', mediaPlaceholder: true };
  }
  if (type === 'media_placeholder' || type === 'audio' || type === 'sticker') {
    return { content: '[Archivo]', mediaPlaceholder: true };
  }
  return { content: `[Mensaje no compatible: ${type.replace(/[^a-z_]/gi, '').slice(0, 40)}]`, mediaPlaceholder: false };
}

/** Lotes en orden: fase y `chunk_order` (Meta puede mandarlos desordenados). */
export function sortHistoryChunks(chunks: HistoryChunk[]): HistoryChunk[] {
  const n = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return [...chunks].sort(
    (a, b) => n(a.metadata?.phase) - n(b.metadata?.phase) || n(a.metadata?.chunk_order) - n(b.metadata?.chunk_order),
  );
}

function tsToDate(raw: unknown): Date | null {
  const sec = Number(raw);
  if (!Number.isFinite(sec) || sec <= 0) return null;
  return new Date(sec * 1000);
}

interface ConvRef {
  id: string;
  touched: boolean;
  lastPreview: string;
}

/**
 * La conversación del hilo: primero la abierta con el criterio del flujo entrante (agente, contacto,
 * canal, `wa_from`); si no, una importada antes (cualquier estado, para que todas las fases caigan en la
 * misma); si no, una nueva sin no leídos ni pedido de ayuda.
 */
async function conversationForThread(
  deps: ImportDeps,
  agent: AgentRow,
  contactId: string,
  waFrom: string,
  oldest: Date,
  newest: Date,
): Promise<string> {
  const open = await deps.query<{ id: string }>(
    `SELECT id FROM conversations
     WHERE agent_id = $1 AND contact_id = $2 AND channel = 'whatsapp' AND status != 'closed'
       AND (channel_metadata->>'wa_from' IS NULL OR channel_metadata->>'wa_from' = $3)
     ORDER BY created_at DESC LIMIT 1`,
    [agent.id, contactId, waFrom],
  );
  if (open.rows[0]) return open.rows[0].id;

  const recent = deps.now().getTime() - newest.getTime() < RECENT_THREAD_MS;
  const imported = await deps.query<{ id: string; status: string; closed_by: string | null }>(
    `SELECT id, status, closed_by FROM conversations
     WHERE agent_id = $1 AND contact_id = $2 AND channel = 'whatsapp'
       AND channel_metadata->>'wa_from' = $3 AND (channel_metadata->>'imported_history') = 'true'
     ORDER BY created_at DESC LIMIT 1`,
    [agent.id, contactId, waFrom],
  );
  const prev = imported.rows[0];
  if (prev) {
    // Cerrada por la importación (nadie la cerró) y ahora llega un mensaje reciente → vuelve a quedar activa
    if (prev.status === 'closed' && !prev.closed_by && recent) {
      await deps.query(
        `UPDATE conversations SET status = 'active', closed_at = NULL, updated_at = NOW()
         WHERE id = $1 AND status = 'closed' AND closed_by IS NULL`,
        [prev.id],
      );
    }
    return prev.id;
  }

  const created = await deps.query<{ id: string }>(
    `INSERT INTO conversations (organization_id, agent_id, contact_id, channel, status, channel_metadata,
                                message_count, last_message_at, closed_at, created_at, updated_at)
     VALUES ($1, $2, $3, 'whatsapp', $4, jsonb_build_object('wa_from', $5::text, 'imported_history', true),
             0, $6, $7, $8, NOW())
     RETURNING id`,
    [agent.organization_id, agent.id, contactId, recent ? 'active' : 'closed', waFrom, newest, recent ? null : newest, oldest],
  );
  return created.rows[0]!.id;
}

async function importThread(
  deps: ImportDeps,
  agent: AgentRow,
  businessPhone: string | null,
  thread: HistoryThread,
  resolver: ContactResolver,
  counts: HistoryCounts,
  touched: Map<string, ConvRef>,
  lang: SummaryLang,
): Promise<void> {
  const phone = normalizeWaPhone(thread.id) ?? normalizeWaPhone(thread.context?.wa_id);
  if (!phone) {
    counts.skipped_no_phone += 1;
    return;
  }
  const msgs = (Array.isArray(thread.messages) ? thread.messages : [])
    .map((m) => ({ m, at: tsToDate(m.timestamp), extId: typeof m.id === 'string' && m.id ? m.id : null }))
    .filter((x): x is { m: HistoryMessage; at: Date; extId: string } => x.at !== null && x.extId !== null)
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  if (msgs.length === 0) return;
  if (msgs.every((x) => isHistoryErrorMessage(x.m))) {
    counts.skipped_errors += 1;
    return;
  }

  const contact = await resolver.resolve(phone, null);
  if (!contact.id) {
    counts.skipped_limit += 1;
    return;
  }
  counts.threads += 1;

  const oldest = msgs[0]!.at;
  const newest = msgs[msgs.length - 1]!.at;
  const convId = await conversationForThread(deps, agent, contact.id, phone, oldest, newest);

  // Ya importados en cualquier conversación del agente (reproceso, o una fase en otra conversación)
  const existing = await deps.query<{ external_id: string }>(
    `SELECT m.external_id FROM messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE c.agent_id = $1 AND m.external_id = ANY($2::text[])`,
    [agent.id, msgs.map((x) => x.extId)],
  );
  const seen = new Set(existing.rows.map((r) => r.external_id));

  const roles: string[] = [];
  const contents: string[] = [];
  const metas: string[] = [];
  const dates: string[] = [];
  const extIds: string[] = [];
  let lastPreview = '';
  for (const { m, at, extId } of msgs) {
    if (seen.has(extId)) {
      counts.duplicates += 1;
      continue;
    }
    seen.add(extId);
    const from = normalizeWaPhone(m.from);
    const fromCustomer = (typeof m.from_user_id === 'string' && m.from_user_id !== '') || (from !== null && from !== businessPhone);
    const { content, mediaPlaceholder } = historyMessageContent(m, lang);
    if (mediaPlaceholder) counts.media_placeholders += 1;
    const meta: Record<string, unknown> = { imported: true, ...(mediaPlaceholder ? { media_placeholder: true } : {}) };
    if (isHistoryErrorMessage(m)) meta['import_error'] = true;
    if (!fromCustomer) meta['source'] = 'business_app';
    roles.push(fromCustomer ? 'user' : 'human');
    contents.push(content);
    metas.push(JSON.stringify(meta));
    dates.push(at.toISOString());
    extIds.push(extId);
    lastPreview = content;
  }

  if (extIds.length > 0) {
    await deps.query(
      `INSERT INTO messages (conversation_id, role, content, metadata, created_at, external_id)
       SELECT $1, r, c, m::jsonb, d::timestamptz, e
       FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[]) AS t(r, c, m, d, e)`,
      [convId, roles, contents, metas, dates, extIds],
    );
    counts.messages += extIds.length;
  }

  // Al final del hilo: conteo real, último mensaje y creación (lo más antiguo). Sin socket por mensaje.
  await deps.query(
    `UPDATE conversations c SET
       message_count = (SELECT COUNT(*) FROM messages WHERE conversation_id = c.id AND role IN ('user', 'assistant', 'human')),
       last_message_at = GREATEST(c.last_message_at, $2::timestamptz),
       created_at = LEAST(c.created_at, $3::timestamptz),
       updated_at = NOW()
     WHERE c.id = $1`,
    [convId, newest, oldest],
  );

  // Sin no leídos: lo importado queda leído para todo el equipo (solo hasta el último importado, así un
  // mensaje real posterior sigue apareciendo como no leído)
  await deps.query(
    `INSERT INTO conversation_reads (conversation_id, user_id, organization_id, last_read_at)
     SELECT $1, uo.user_id, $2, $3 FROM user_organizations uo WHERE uo.organization_id = $2
     ON CONFLICT (conversation_id, user_id) DO UPDATE
       SET last_read_at = GREATEST(conversation_reads.last_read_at, EXCLUDED.last_read_at)`,
    [convId, agent.organization_id, newest],
  );

  const ref = touched.get(convId) ?? { id: convId, touched: true, lastPreview: '' };
  if (lastPreview) ref.lastPreview = lastPreview;
  touched.set(convId, ref);
}

export interface HistoryResult {
  counts: HistoryCounts;
  declined: boolean;
  completed: boolean;
  progress: Record<string, number>;
}

export async function processHistoryPayload(row: PayloadRow, deps: ImportDeps): Promise<HistoryResult> {
  const chunks = sortHistoryChunks(Array.isArray(row.payload['history']) ? (row.payload['history'] as HistoryChunk[]) : []);
  const counts: HistoryCounts = { threads: 0, messages: 0, duplicates: 0, media_placeholders: 0, skipped_no_phone: 0, skipped_limit: 0, skipped_errors: 0 };
  const progress: Record<string, number> = {};
  let declined = false;
  let completed = false;

  const agentRes = await deps.query<AgentRow>('SELECT id, organization_id, whatsapp_config FROM agents WHERE id = $1', [row.agent_id]);
  const agent = agentRes.rows[0];
  if (!agent) return { counts, declined, completed, progress };

  const meta = row.payload['metadata'] as { display_phone_number?: unknown } | undefined;
  const cfg = agent.whatsapp_config ?? {};
  const businessPhone =
    normalizeWaPhone(meta?.display_phone_number) ??
    normalizeWaPhone(cfg['display_phone_number']) ??
    normalizeWaPhone(cfg['phone_number']);

  const resolver = new ContactResolver(deps, agent.organization_id, agent.id);
  const touched = new Map<string, ConvRef>();
  const lang = await orgSummaryLanguage(agent.organization_id);

  for (const chunk of chunks) {
    if ((chunk.errors ?? []).some((e) => Number(e?.code) === HISTORY_SHARING_OFF_CODE)) {
      declined = true;
      continue;
    }
    const phase = Number(chunk.metadata?.phase);
    const prog = Number(chunk.metadata?.progress);
    if (Number.isFinite(phase) && Number.isFinite(prog)) progress[String(phase)] = Math.max(progress[String(phase)] ?? 0, prog);
    if (Number.isFinite(prog) && prog >= 100) completed = true;
    for (const thread of Array.isArray(chunk.threads) ? chunk.threads : []) {
      await importThread(deps, agent, businessPhone, thread, resolver, counts, touched, lang);
    }
  }

  // Un socket por conversación al terminar el payload
  for (const ref of touched.values()) {
    deps.emit(agent.organization_id, 'conversation:update', {
      conversationId: ref.id,
      lastMessage: ref.lastPreview.slice(0, 100),
      updatedAt: deps.now().toISOString(),
    });
  }

  const statusPatch: Record<string, unknown> = declined
    ? { status: 'declined', error: 'HISTORY_SHARING_OFF' }
    : completed
      ? { status: 'completed', completed_at: deps.now().toISOString() }
      : {};
  await addSyncCounts(deps, row.agent_id, 'history', counts as unknown as Record<string, number>, statusPatch, progress);
  return { counts, declined, completed, progress };
}

// ── Estado de la sincronización ──────────────────────────────────────────────

/**
 * Suma los conteos en `coexistence_sync.<type>.counts`, guarda el mayor `progress` por fase y aplica el
 * cambio de estado. Un estado `completed` o `declined` nunca vuelve atrás.
 */
async function addSyncCounts(
  deps: ImportDeps,
  agentId: string,
  type: 'contacts' | 'history',
  counts: Record<string, number>,
  statusPatch: Record<string, unknown>,
  progress: Record<string, number> = {},
): Promise<void> {
  await deps.query(
    `UPDATE agents a SET whatsapp_config = jsonb_set(
       jsonb_set(a.whatsapp_config, '{coexistence_sync}', COALESCE(a.whatsapp_config->'coexistence_sync', '{}'::jsonb)),
       ARRAY['coexistence_sync', $2::text],
       COALESCE(a.whatsapp_config->'coexistence_sync'->$2, '{}'::jsonb)
         || jsonb_build_object('counts', (
              SELECT COALESCE(jsonb_object_agg(k, COALESCE((a.whatsapp_config->'coexistence_sync'->$2->'counts'->>k)::int, 0) + v::int), '{}'::jsonb)
              FROM jsonb_each_text($3::jsonb) AS t(k, v)))
         || CASE WHEN $5::jsonb = '{}'::jsonb THEN '{}'::jsonb ELSE jsonb_build_object('progress', (
              SELECT jsonb_object_agg(k, GREATEST(COALESCE((a.whatsapp_config->'coexistence_sync'->$2->'progress'->>k)::numeric, 0), v::numeric))
              FROM jsonb_each_text(COALESCE(a.whatsapp_config->'coexistence_sync'->$2->'progress', '{}'::jsonb) || $5::jsonb) AS p(k, v)))
            END
         || CASE WHEN COALESCE(a.whatsapp_config->'coexistence_sync'->$2->>'status', '') IN ('completed', 'declined')
                   AND $4::jsonb->>'status' IS DISTINCT FROM 'declined'
                 THEN '{}'::jsonb ELSE $4::jsonb END)
     WHERE a.id = $1 AND a.whatsapp_config IS NOT NULL`,
    [agentId, type, JSON.stringify(counts), JSON.stringify(statusPatch), JSON.stringify(progress)],
  );
}

/** Plazo sin noticias de Meta para dar una sincronización por terminada, y el tope (la ventana de Meta es de 24 h). */
export const SYNC_QUIET_HOURS = 6;
export const SYNC_MAX_HOURS = 23;

/**
 * web-106: Meta no avisa cuando no hay nada que importar (una fase sin historial no manda webhooks, y de los
 * contactos no hay señal de fin). Cierra las sincronizaciones pedidas que llevan 6 h sin recibir nada, o 23 h
 * en total. `no_data` si no llegó ninguna fila. Si algo llega después, se importa igual y suma sus conteos.
 */
export async function closeStaleSyncs(deps: Pick<ImportDeps, 'query' | 'now'> = defaultImportDeps): Promise<number> {
  let closed = 0;
  for (const [type, field] of [['contacts', 'smb_app_state_sync'], ['history', 'history']] as const) {
    const r = await deps.query(
      `WITH stale AS (
         SELECT a.id, p.last_at
         FROM agents a
         CROSS JOIN LATERAL (SELECT (a.whatsapp_config->'coexistence_sync'->$1->>'requested_at')::timestamptz AS at) req
         LEFT JOIN LATERAL (
           SELECT MAX(received_at) AS last_at FROM coexistence_sync_payloads
           WHERE agent_id = a.id AND field = $2 AND received_at >= req.at - interval '1 minute') p ON true
         WHERE a.whatsapp_config->>'connection_mode' = 'coexistence'
           AND a.whatsapp_config->'coexistence_sync'->$1->>'status' = 'requested'
           AND (GREATEST(req.at, p.last_at) < $3::timestamptz - make_interval(hours => $4)
             OR req.at < $3::timestamptz - make_interval(hours => $5))
       )
       UPDATE agents a
       SET whatsapp_config = jsonb_set(a.whatsapp_config, ARRAY['coexistence_sync', $1::text],
             (a.whatsapp_config->'coexistence_sync'->$1)
               || jsonb_build_object('status', 'completed', 'completed_at', $6::text)
               || CASE WHEN s.last_at IS NULL THEN '{"note":"no_data"}'::jsonb ELSE '{"note":"timeout"}'::jsonb END)
       FROM stale s
       WHERE a.id = s.id AND a.whatsapp_config->'coexistence_sync'->$1->>'status' = 'requested'`,
      [type, field, deps.now().toISOString(), SYNC_QUIET_HOURS, SYNC_MAX_HOURS, deps.now().toISOString()],
    );
    closed += r.rowCount ?? 0;
  }
  return closed;
}

// ── Desconexión ──────────────────────────────────────────────────────────────

export type AccountUpdateOutcome = 'disconnected' | 'reconnected_logged' | 'ignored';

export async function processAccountUpdatePayload(row: PayloadRow, deps: ImportDeps): Promise<AccountUpdateOutcome> {
  const event = typeof row.payload['event'] === 'string' ? row.payload['event'] : '';
  const agentRes = await deps.query<AgentRow>('SELECT id, organization_id, whatsapp_config FROM agents WHERE id = $1', [row.agent_id]);
  const cfg = agentRes.rows[0]?.whatsapp_config;
  // También llega para WABAs normales: solo coexistencia
  if (!cfg || cfg['connection_mode'] !== 'coexistence') return 'ignored';

  if (event === 'ACCOUNT_RECONNECTED') {
    console.log(`[coexistence-import] Agent ${row.agent_id}: ACCOUNT_RECONNECTED received (reconnect from the card)`);
    return 'reconnected_logged';
  }
  if (!(DISCONNECT_EVENTS as readonly string[]).includes(event)) return 'ignored';

  const info = (row.payload['disconnection_info'] ?? {}) as { reason?: unknown; initiated_by?: unknown };
  const clean = (v: unknown): string | null => (typeof v === 'string' && v ? v.replace(/[^A-Z_]/gi, '').slice(0, 60) : null);
  const reason = clean(info.reason) ?? event;
  const initiatedBy = clean(info.initiated_by);

  await deps.query(
    `UPDATE agents SET whatsapp_config = whatsapp_config || jsonb_build_object(
       'connected', false,
       'coexistence_disconnected_at', $2::text,
       'disconnection_reason', $3::text,
       'initiated_by', $4::text,
       'disconnection_event', $5::text), updated_at = NOW()
     WHERE id = $1`,
    [row.agent_id, deps.now().toISOString(), reason, initiatedBy, event],
  );
  await deps.recordChannelAuthFailure(row.agent_id, 'whatsapp', `COEXISTENCE_${reason}`.slice(0, 80));
  console.warn(
    `[coexistence-import] Agent ${row.agent_id} disconnected from WhatsApp coexistence: ${event} (reason ${reason}, by ${initiatedBy ?? '-'})`,
  );
  return 'disconnected';
}

// ── Una fila ─────────────────────────────────────────────────────────────────

export function attemptsOf(error: string | null): number {
  const m = /^(\d+)\|/.exec(error ?? '');
  return m ? Number(m[1]) : 0;
}

/** Procesa una fila; marca `processed_at` o guarda el error sin datos personales. */
export async function processCoexistencePayload(
  payloadId: string,
  deps: ImportDeps = defaultImportDeps,
): Promise<'processed' | 'failed' | 'skipped'> {
  const res = await deps.query<PayloadRow>(
    `SELECT id, organization_id, agent_id, field, payload, processed_at, error FROM coexistence_sync_payloads WHERE id = $1`,
    [payloadId],
  );
  const row = res.rows[0];
  if (!row || row.processed_at) return 'skipped';
  if (!(PROCESSABLE_FIELDS as readonly string[]).includes(row.field)) return 'skipped'; // ecos: web-96
  if (attemptsOf(row.error) >= MAX_ATTEMPTS) return 'skipped';

  try {
    if (row.field === 'smb_app_state_sync') await processContactsPayload(row, deps);
    else if (row.field === 'history') await processHistoryPayload(row, deps);
    else await processAccountUpdatePayload(row, deps);
    await deps.query(`UPDATE coexistence_sync_payloads SET processed_at = NOW(), error = NULL WHERE id = $1`, [row.id]);
    return 'processed';
  } catch (err) {
    const pgCode = (err as { code?: unknown }).code;
    const code = typeof pgCode === 'string' ? `PG_${pgCode}` : (err as Error).name || 'Error';
    const attempts = attemptsOf(row.error) + 1;
    await deps.query(`UPDATE coexistence_sync_payloads SET error = $2 WHERE id = $1`, [row.id, `${attempts}|${code}`.slice(0, 200)]);
    console.error(`[coexistence-import] Payload ${row.id} (${row.field}) failed, attempt ${attempts}/${MAX_ATTEMPTS}: ${code}`);
    return 'failed';
  }
}

/** Barrido: filas sin procesar, de más de 2 minutos y con intentos pendientes (sin ecos). */
export async function pendingPayloads(deps: Pick<ImportDeps, 'query'> = defaultImportDeps, limit = 200): Promise<Array<{ id: string; attempts: number }>> {
  const r = await deps.query<{ id: string; error: string | null }>(
    `SELECT id, error FROM coexistence_sync_payloads
     WHERE processed_at IS NULL AND received_at < NOW() - interval '2 minutes'
       AND field = ANY($1::text[])
       AND COALESCE(substring(error from '^(\\d+)\\|')::int, 0) < $2
     ORDER BY received_at LIMIT $3`,
    [[...PROCESSABLE_FIELDS], MAX_ATTEMPTS, limit],
  );
  return r.rows.map((x) => ({ id: x.id, attempts: attemptsOf(x.error) }));
}
