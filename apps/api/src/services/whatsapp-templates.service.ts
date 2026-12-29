/**
 * Plantillas de WhatsApp (web-48): copia local de las de cada WABA, sincronizada desde Meta, creada y
 * borrada desde GenSmart, seguida con el webhook `message_template_status_update`, y enviada desde la
 * Bandeja cuando la ventana de 24 h está cerrada.
 * El waba_id nunca viene del cliente: sale siempre del whatsapp_config de un agente de la organización.
 */
import {
  WHATSAPP_SUGGESTED_TEMPLATES,
  WHATSAPP_TEMPLATE_LIMITS,
  extractTemplateBody,
  isSuggestedTemplateName,
  suggestedLanguage,
  templateNameFromTitle,
  uniqueTemplateName,
  fillTemplate,
  templateParamNames,
  templateParamValueError,
  templateQuickReplies,
  templateSupport,
  validateTemplateDraft,
  type MetaTemplateComponent,
  type TemplateDraft,
  type SuggestedTemplateKey,
  type TemplateParam,
  type TemplateUnsupportedReason,
} from '@gensmart/shared';
import { query, systemQuery } from '../config/database';
import { redis } from '../config/redis';
import { getIO } from '../config/websocket';
import { AppError } from '../middleware/errorHandler';
import { createNotification } from './notification.service';
import { META_BASE_URL, getPhoneNumberInfo, isWhatsAppFakeSend, resolveAccessToken, sendTemplateMessage } from './whatsapp.service';
import { deliveryErrorFrom, recordSendOutcome, type DeliveryState, type SendOutcome } from './whatsapp-delivery.service';
import { observeSend } from './channel-health.service';
import { incrementDemoMessages, incrementMessages, incrementWhatsAppMessages } from './usage.service';
import { wabaPaymentMissing, wabaPaymentWarning, type WabaPaymentWarning } from './whatsapp-waba-payment.service';

export const TEMPLATE_SYNC_STALE_MS = 10 * 60 * 1000;
export const TEMPLATE_SYNC_WAIT_MS = 5000;
export const TEMPLATE_REFRESH_COOLDOWN_SECONDS = 30;
const META_TIMEOUT_MS = 15000;

/** Errores de permiso de Graph: el token no tiene whatsapp_business_management (o venció). */
const PERMISSION_CODES = new Set([10, 200, 190]);

export interface TemplateRow {
  id: string;
  organization_id: string;
  waba_id: string;
  meta_template_id: string | null;
  name: string;
  language: string;
  category: string | null;
  status: string;
  parameter_format: string;
  components: MetaTemplateComponent[];
  body_text: string;
  params: TemplateParam[];
  rejected_reason: string | null;
  quality: string | null;
  source: 'gensmart' | 'meta';
  created_by: string | null;
  /** web-48c: el nombre legible que escribió la persona (NULL en las que llegan de Meta). */
  title: string | null;
  rejection_info: TemplateRejectionInfo | null;
  /** Solo cuando la consulta hace JOIN con users. */
  created_by_name?: string | null;
  last_synced_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TemplateRejectionInfo {
  reason: string | null;
  recommendation: string | null;
}

export interface PublicTemplate {
  id: string;
  name: string;
  title: string | null;
  language: string;
  category: string | null;
  status: string;
  parameterFormat: 'NAMED' | 'POSITIONAL';
  bodyText: string;
  /** El pie (texto fijo), si tiene. */
  footer: string | null;
  /** web-104: los botones de respuesta rápida. */
  quickReplies: string[];
  params: TemplateParam[];
  rejectedReason: string | null;
  rejectionInfo: TemplateRejectionInfo | null;
  quality: string | null;
  source: 'gensmart' | 'meta';
  createdByName: string | null;
  supported: boolean;
  unsupportedReason: TemplateUnsupportedReason | null;
  updatedAt: string;
}

export function toPublicTemplate(row: TemplateRow): PublicTemplate {
  const support = templateSupport(row.components);
  return {
    id: row.id,
    name: row.name,
    title: row.title ?? null,
    language: row.language,
    category: row.category,
    status: row.status,
    parameterFormat: row.parameter_format === 'NAMED' ? 'NAMED' : 'POSITIONAL',
    bodyText: row.body_text,
    footer: (row.components ?? []).find((c) => c.type?.toUpperCase() === 'FOOTER')?.text ?? null,
    quickReplies: templateQuickReplies(row.components),
    params: row.params ?? [],
    rejectedReason: row.rejected_reason,
    rejectionInfo: row.rejection_info ?? null,
    quality: row.quality,
    source: row.source,
    createdByName: row.created_by_name ?? null,
    supported: support.supported,
    unsupportedReason: support.unsupportedReason,
    updatedAt: row.updated_at,
  };
}

/** Hora del último mensaje del cliente (la ventana de 24 h se mide con esto). */
export async function lastCustomerMessageAt(conversationId: string): Promise<string | null> {
  const r = await query<{ at: string | null }>(
    `SELECT created_at AS at FROM messages WHERE conversation_id = $1 AND role = 'user' ORDER BY created_at DESC LIMIT 1`,
    [conversationId]
  );
  return r.rows[0]?.at ?? null;
}

interface AgentWaba {
  agentId: string;
  wabaId: string;
  waConfig: Record<string, unknown>;
}

/** El WABA del agente, si el agente es de la organización y tiene WhatsApp conectado. */
export async function getAgentWaba(organizationId: string, agentId: string): Promise<AgentWaba> {
  const r = await query<{ id: string; whatsapp_config: Record<string, unknown> | null }>(
    'SELECT id, whatsapp_config FROM agents WHERE id = $1 AND organization_id = $2',
    [agentId, organizationId]
  );
  const agent = r.rows[0];
  if (!agent) throw new AppError(404, 'Agent not found', 'NOT_FOUND');
  const cfg = agent.whatsapp_config ?? {};
  const wabaId = typeof cfg['waba_id'] === 'string' ? cfg['waba_id'] : '';
  if (!wabaId || cfg['connected'] === false) throw new AppError(409, 'WhatsApp is not connected for this agent', 'WHATSAPP_NOT_CONNECTED');
  return { agentId: agent.id, wabaId, waConfig: cfg };
}

/** El token del agente; en el modo falso sin token, null (no se llama a Meta). */
async function tokenFor(waConfig: Record<string, unknown>): Promise<string | null> {
  if (isWhatsAppFakeSend() && !waConfig['access_token_encrypted']) return null;
  return resolveAccessToken(waConfig);
}

interface GraphError {
  code?: number;
  message?: string;
  error_user_msg?: string;
  error_user_title?: string;
}

function permissionError(): AppError {
  return new AppError(403, 'Reconnect WhatsApp to use templates', 'TEMPLATES_PERMISSION');
}

async function graph<T>(url: string, token: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(url, {
    method: init.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(META_TIMEOUT_MS),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: GraphError };
  if (!res.ok || data.error) {
    const err = data.error ?? {};
    if (typeof err.code === 'number' && PERMISSION_CODES.has(err.code)) throw permissionError();
    throw new MetaApiError(res.status, err);
  }
  return data;
}

export class MetaApiError extends Error {
  constructor(
    readonly status: number,
    readonly error: GraphError
  ) {
    super(`Meta API error ${status}: ${error.message ?? 'unknown'}`);
    this.name = 'MetaApiError';
  }
}

interface MetaTemplate {
  id: string;
  name: string;
  language: string;
  status: string;
  category?: string;
  parameter_format?: string;
  components?: MetaTemplateComponent[];
  rejected_reason?: string;
  quality_score?: { score?: string } | string;
}

const FIELDS = 'id,name,language,status,category,parameter_format,components,rejected_reason,quality_score';

/** Trae todas las plantillas del WABA del agente, hace upsert y marca DELETED las que ya no están. */
export async function syncTemplates(organizationId: string, agentId: string): Promise<number> {
  const { wabaId, waConfig } = await getAgentWaba(organizationId, agentId);
  const token = await tokenFor(waConfig);
  if (!token) {
    // Modo falso sin token: no hay Meta a la que preguntar; lo guardado queda como está
    await query('UPDATE whatsapp_templates SET last_synced_at = NOW() WHERE waba_id = $1 AND organization_id = $2', [wabaId, organizationId]);
    return 0;
  }
  const all: MetaTemplate[] = [];
  let url: string | null = `${META_BASE_URL}/${encodeURIComponent(wabaId)}/message_templates?fields=${FIELDS}&limit=100`;
  for (let page = 0; url && page < 50; page++) {
    const data: { data?: MetaTemplate[]; paging?: { next?: string } } = await graph(url, token);
    all.push(...(data.data ?? []));
    url = data.paging?.next ?? null;
  }

  const seen: string[] = [];
  for (const t of all) {
    const format = (t.parameter_format ?? '').toUpperCase() === 'NAMED' ? 'NAMED' : 'POSITIONAL';
    const components = Array.isArray(t.components) ? t.components : [];
    const { bodyText, params } = extractTemplateBody(components, format);
    const quality = typeof t.quality_score === 'string' ? t.quality_score : t.quality_score?.score ?? null;
    // La plantilla es del WABA: si estaba guardada en otra organización, pasa a esta
    const r = await systemQuery('shared-waba')<{ id: string }>(
      `INSERT INTO whatsapp_templates
         (organization_id, waba_id, meta_template_id, name, language, category, status, parameter_format,
          components, body_text, params, rejected_reason, quality, source, last_synced_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11::jsonb, $12, $13, 'meta', NOW())
       ON CONFLICT (waba_id, name, language) DO UPDATE SET
         organization_id = EXCLUDED.organization_id,
         meta_template_id = EXCLUDED.meta_template_id,
         category = EXCLUDED.category,
         status = EXCLUDED.status,
         parameter_format = EXCLUDED.parameter_format,
         components = EXCLUDED.components,
         body_text = EXCLUDED.body_text,
         params = EXCLUDED.params,
         rejected_reason = EXCLUDED.rejected_reason,
         -- La API solo da el código (rejected_reason); el detalle llega por el webhook y se conserva
         rejection_info = CASE WHEN EXCLUDED.status = 'REJECTED' THEN whatsapp_templates.rejection_info ELSE NULL END,
         quality = EXCLUDED.quality,
         last_synced_at = NOW(),
         updated_at = CASE
           WHEN whatsapp_templates.status IS DISTINCT FROM EXCLUDED.status
             OR whatsapp_templates.components IS DISTINCT FROM EXCLUDED.components THEN NOW()
           ELSE whatsapp_templates.updated_at END
       RETURNING id`,
      [
        organizationId,
        wabaId,
        t.id,
        t.name,
        t.language,
        t.category ?? null,
        t.status,
        format,
        JSON.stringify(components),
        bodyText,
        JSON.stringify(params),
        t.rejected_reason && t.rejected_reason !== 'NONE' ? t.rejected_reason : null,
        quality,
      ]
    );
    seen.push(r.rows[0]!.id);
  }
  // Las que ya no aparecen quedan DELETED (pueden estar referenciadas en mensajes)
  await query(
    `UPDATE whatsapp_templates SET status = 'DELETED', updated_at = NOW(), last_synced_at = NOW()
     WHERE waba_id = $1 AND organization_id = $2 AND status <> 'DELETED' AND NOT (id = ANY($3::uuid[]))`,
    [wabaId, organizationId, seen]
  );
  await query('UPDATE whatsapp_templates SET last_synced_at = NOW() WHERE waba_id = $1 AND organization_id = $2', [wabaId, organizationId]);
  return all.length;
}

async function storedTemplates(organizationId: string, wabaId: string): Promise<TemplateRow[]> {
  const r = await query<TemplateRow>(
    `SELECT t.*, app_user_name(t.created_by) AS created_by_name FROM whatsapp_templates t
     WHERE t.organization_id = $1 AND t.waba_id = $2 AND t.status <> 'DELETED'
     ORDER BY t.name, t.language`,
    [organizationId, wabaId]
  );
  return r.rows;
}

const timeout = (ms: number) => new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), ms).unref?.());

/**
 * GET /api/whatsapp/templates: lo guardado, sincronizando antes si tiene más de 10 min (o con refresh,
 * una vez cada 30 s por WABA). Con más de 5 s de espera o con error de Meta: lo guardado y `stale: true`.
 */
export async function listTemplates(
  organizationId: string,
  agentId: string,
  options: { refresh?: boolean; waitMs?: number } = {}
): Promise<{
  templates: PublicTemplate[];
  stale: boolean;
  lastSyncedAt: string | null;
  suggested: SuggestedForOrg[];
  /** web-77: aviso de método de pago del WABA (Meta, o posible causa con plantillas > 48 h en revisión). */
  paymentWarning: WabaPaymentWarning;
}> {
  const { wabaId, waConfig } = await getAgentWaba(organizationId, agentId);
  const last = await query<{ at: string | null }>(
    'SELECT MAX(last_synced_at) AS at FROM whatsapp_templates WHERE organization_id = $1 AND waba_id = $2',
    [organizationId, wabaId]
  );
  const lastSynced = last.rows[0]?.at ?? null;
  const old = !lastSynced || Date.now() - new Date(lastSynced).getTime() > TEMPLATE_SYNC_STALE_MS;
  let shouldSync = old;
  if (options.refresh) {
    const acquired = await redis
      .set(`wa:tpl:refresh:${wabaId}`, '1', 'EX', TEMPLATE_REFRESH_COOLDOWN_SECONDS, 'NX')
      .catch(() => 'OK');
    shouldSync = acquired === 'OK' || old;
  }

  let stale = false;
  if (shouldSync) {
    const sync = syncTemplates(organizationId, agentId).then(
      () => 'ok' as const,
      (err: unknown) => err
    );
    const result = await Promise.race([sync, timeout(options.waitMs ?? TEMPLATE_SYNC_WAIT_MS)]);
    if (result instanceof AppError && result.code === 'TEMPLATES_PERMISSION') throw result;
    if (result !== 'ok') {
      stale = true;
      if (result !== 'timeout') console.warn('[wa-templates] Sync failed:', (result as Error).message);
    }
  }
  const rows = await storedTemplates(organizationId, wabaId);
  const synced = await query<{ at: string | null }>(
    'SELECT MAX(last_synced_at) AS at FROM whatsapp_templates WHERE organization_id = $1 AND waba_id = $2',
    [organizationId, wabaId]
  );
  const lang = suggestedLanguage(await orgLanguage(organizationId));
  const pending = rows.filter((r) => r.status === 'PENDING').map((r) => r.created_at);
  // Meta se consulta como mucho una vez cada 6 h por WABA (caché en Redis).
  const missing = await wabaPaymentMissing(wabaId, await tokenFor(waConfig).catch(() => null));
  return {
    templates: rows.map(toPublicTemplate),
    paymentWarning: wabaPaymentWarning(missing, pending),
    stale,
    lastSyncedAt: synced.rows[0]?.at ?? null,
    suggested: suggestedFor(lang, rows),
  };
}

// ── Crear, editar y borrar (web-48c) ───────────────────────────────────────

export interface CreateTemplateInput extends TemplateDraft {
  agentId: string;
  /** El nombre legible ("Seguimiento de cotización"); si `name` viene vacío, el nombre sale de aquí. */
  title?: string | null;
}

/**
 * Los componentes del cuerpo, el pie y los botones (variables con nombre): los mismos al crear y al editar.
 * Meta reemplaza todos los componentes al editar: los botones siempre van, o se borrarían.
 */
function draftComponents(input: Pick<TemplateDraft, 'body' | 'footer' | 'examples' | 'buttons'>): Record<string, unknown>[] {
  const names = templateParamNames(input.body);
  const body: Record<string, unknown> = { type: 'BODY', text: input.body };
  if (names.length) {
    body['example'] = { body_text_named_params: names.map((n) => ({ param_name: n, example: input.examples[n] ?? '' })) };
  }
  const components: Record<string, unknown>[] = [body];
  if (input.footer && input.footer.trim()) components.push({ type: 'FOOTER', text: input.footer });
  if (input.buttons?.length) {
    components.push({ type: 'BUTTONS', buttons: input.buttons.map((text) => ({ type: 'QUICK_REPLY', text: text.trim() })) });
  }
  return components;
}

/** El payload exacto de creación que va a Meta (variables con nombre). */
export function buildCreatePayload(input: TemplateDraft): Record<string, unknown> {
  return {
    name: input.name,
    language: input.language,
    category: input.category,
    parameter_format: 'named',
    components: draftComponents(input),
  };
}

/**
 * El payload de edición de una rechazada: `POST /{meta_template_id}` con la categoría y los componentes.
 * Meta no deja cambiar el nombre ni el idioma, así que no van.
 */
export function buildEditPayload(input: Pick<TemplateDraft, 'category' | 'body' | 'footer' | 'examples' | 'buttons'>): Record<string, unknown> {
  return {
    category: input.category,
    parameter_format: 'named',
    components: draftComponents(input),
  };
}

function metaRejected(err: MetaApiError, fallback: string): AppError {
  return new AppError(422, err.error.error_user_msg || err.error.message || fallback, 'META_REJECTED', {
    ...(err.error.error_user_title ? { title: err.error.error_user_title } : {}),
    ...(typeof err.error.code === 'number' ? { metaCode: err.error.code } : {}),
  });
}

/** Límite propio: 20 creaciones por hora por organización. Si Redis falla, no bloquea. */
async function consumeCreateQuota(organizationId: string): Promise<void> {
  const hourKey = `wa:tpl:create:${organizationId}:${Math.floor(Date.now() / 3_600_000)}`;
  let count = 0;
  try {
    count = await redis.incr(hourKey);
    if (count === 1) await redis.expire(hourKey, 3600);
  } catch {
    return;
  }
  if (count > WHATSAPP_TEMPLATE_LIMITS.createsPerHourPerOrg) {
    throw new AppError(429, 'Too many templates created in the last hour', 'TEMPLATE_CREATE_LIMIT');
  }
}

async function takenNames(wabaId: string, language: string): Promise<Set<string>> {
  // Las DELETED también cuentan: Meta no deja reusar un nombre borrado durante unas semanas
  const r = await query<{ name: string }>('SELECT name FROM whatsapp_templates WHERE waba_id = $1 AND language = $2', [wabaId, language]);
  return new Set(r.rows.map((x) => x.name));
}

async function withCreatorName(row: TemplateRow): Promise<PublicTemplate> {
  if (!row.created_by) return toPublicTemplate(row);
  const u = await query<{ name: string | null }>('SELECT app_user_name($1) AS name', [row.created_by]);
  return toPublicTemplate({ ...row, created_by_name: u.rows[0]?.name ?? null });
}

export async function createTemplate(organizationId: string, userId: string, input: CreateTemplateInput): Promise<PublicTemplate> {
  const title = input.title?.trim() || null;
  const derived = !input.name?.trim();
  const { wabaId, waConfig } = await getAgentWaba(organizationId, input.agentId);
  let name = input.name?.trim() ?? '';
  if (derived) {
    const base = title ? templateNameFromTitle(title) : '';
    name = base ? uniqueTemplateName(base, await takenNames(wabaId, input.language)) : '';
  } else {
    // web-72: un nombre dado (la sugerida) que ya se usó, aunque esté borrado, pasa a `_2`, `_3`…
    name = uniqueTemplateName(name, await takenNames(wabaId, input.language));
  }
  const draft: TemplateDraft = { ...input, name };
  const check = validateTemplateDraft(draft);
  if (!check.ok) throw new AppError(400, 'Invalid template', 'TEMPLATE_INVALID', { errors: check.errors });

  await consumeCreateQuota(organizationId);

  const payload = buildCreatePayload(draft);
  const token = await tokenFor(waConfig);
  let created: { id?: string; status?: string; category?: string };
  if (!token) {
    // Modo falso (WHATSAPP_FAKE_SEND, fuera de producción): no se llama a Meta
    created = { id: `fake-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, status: 'PENDING', category: input.category };
  } else {
    try {
      created = await graph(`${META_BASE_URL}/${encodeURIComponent(wabaId)}/message_templates`, token, { method: 'POST', body: payload });
    } catch (err) {
      if (err instanceof MetaApiError) throw metaRejected(err, 'Meta rejected the template');
      throw err;
    }
  }

  const components = payload['components'] as MetaTemplateComponent[];
  const { bodyText, params } = extractTemplateBody(components, 'NAMED');
  // La plantilla es del WABA: si estaba guardada en otra organización, pasa a esta
  const r = await systemQuery('shared-waba')<TemplateRow>(
    `INSERT INTO whatsapp_templates
       (organization_id, waba_id, meta_template_id, name, language, category, status, parameter_format,
        components, body_text, params, source, created_by, title, last_synced_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'NAMED', $8::jsonb, $9, $10::jsonb, 'gensmart', $11, $12, NOW())
     ON CONFLICT (waba_id, name, language) DO UPDATE SET
       organization_id = EXCLUDED.organization_id, meta_template_id = EXCLUDED.meta_template_id,
       category = EXCLUDED.category, status = EXCLUDED.status, parameter_format = 'NAMED',
       components = EXCLUDED.components, body_text = EXCLUDED.body_text, params = EXCLUDED.params,
       rejected_reason = NULL, rejection_info = NULL, source = 'gensmart', created_by = EXCLUDED.created_by,
       title = EXCLUDED.title, updated_at = NOW()
     RETURNING *`,
    [
      organizationId,
      wabaId,
      created.id ?? null,
      name,
      input.language,
      created.category ?? input.category,
      created.status ?? 'PENDING',
      JSON.stringify(components),
      bodyText,
      JSON.stringify(params),
      userId,
      title,
    ]
  );
  return withCreatorName(r.rows[0]!);
}

export interface EditTemplateInput {
  title?: string | null;
  category: string;
  body: string;
  footer?: string | null;
  examples: Record<string, string>;
  /** web-104: sin el campo se conservan los que tenía. */
  buttons?: string[] | null;
}

/** El token de un agente de la organización conectado al WABA de la plantilla. */
async function wabaConfig(organizationId: string, wabaId: string): Promise<Record<string, unknown>> {
  const agent = await query<{ whatsapp_config: Record<string, unknown> }>(
    `SELECT whatsapp_config FROM agents WHERE organization_id = $1 AND whatsapp_config->>'waba_id' = $2
     ORDER BY (COALESCE(whatsapp_config->>'connected', 'true') <> 'false') DESC LIMIT 1`,
    [organizationId, wabaId]
  );
  const cfg = agent.rows[0]?.whatsapp_config;
  if (!cfg) throw new AppError(409, 'WhatsApp is not connected for this template', 'WHATSAPP_NOT_CONNECTED');
  return cfg;
}

/** PATCH /:id: corregir una rechazada y volver a mandarla a revisión. El nombre y el idioma no cambian. */
export async function editTemplate(organizationId: string, templateId: string, input: EditTemplateInput): Promise<PublicTemplate> {
  const r = await query<TemplateRow>('SELECT * FROM whatsapp_templates WHERE id = $1 AND organization_id = $2', [templateId, organizationId]);
  const row = r.rows[0];
  if (!row || row.status === 'DELETED') throw new AppError(404, 'Template not found', 'NOT_FOUND');
  if (row.status !== 'REJECTED') throw new AppError(409, 'Only rejected templates can be edited', 'TEMPLATE_NOT_EDITABLE');
  const buttons = input.buttons ?? templateQuickReplies(row.components);
  const draft: TemplateDraft = { name: row.name, language: row.language, ...input, buttons };
  const check = validateTemplateDraft(draft);
  if (!check.ok) throw new AppError(400, 'Invalid template', 'TEMPLATE_INVALID', { errors: check.errors });

  const payload = buildEditPayload(draft);
  const token = await tokenFor(await wabaConfig(organizationId, row.waba_id));
  if (token) {
    if (!row.meta_template_id) throw new AppError(409, 'The template has no Meta id', 'TEMPLATE_NOT_EDITABLE');
    try {
      await graph(`${META_BASE_URL}/${encodeURIComponent(row.meta_template_id)}`, token, { method: 'POST', body: payload });
    } catch (err) {
      if (err instanceof MetaApiError) throw metaRejected(err, 'Meta rejected the template');
      throw err;
    }
  }
  const components = payload['components'] as MetaTemplateComponent[];
  const { bodyText, params } = extractTemplateBody(components, 'NAMED');
  const title = input.title === undefined ? row.title : input.title?.trim() || null;
  const u = await query<TemplateRow>(
    `UPDATE whatsapp_templates SET status = 'PENDING', category = $3, parameter_format = 'NAMED', components = $4::jsonb,
       body_text = $5, params = $6::jsonb, title = $7, rejected_reason = NULL, rejection_info = NULL, updated_at = NOW()
     WHERE id = $1 AND organization_id = $2 RETURNING *`,
    [row.id, organizationId, input.category, JSON.stringify(components), bodyText, JSON.stringify(params), title]
  );
  return withCreatorName(u.rows[0]!);
}

export async function deleteTemplate(organizationId: string, templateId: string): Promise<void> {
  const r = await query<TemplateRow>('SELECT * FROM whatsapp_templates WHERE id = $1 AND organization_id = $2', [templateId, organizationId]);
  const row = r.rows[0];
  if (!row) throw new AppError(404, 'Template not found', 'NOT_FOUND');
  if (row.status === 'DELETED') return;
  const token = await tokenFor(await wabaConfig(organizationId, row.waba_id));
  if (token) {
    const params = new URLSearchParams({ name: row.name });
    if (row.meta_template_id) params.set('hsm_id', row.meta_template_id);
    try {
      await graph(`${META_BASE_URL}/${encodeURIComponent(row.waba_id)}/message_templates?${params.toString()}`, token, { method: 'DELETE' });
    } catch (err) {
      if (err instanceof MetaApiError) {
        throw new AppError(422, err.error.error_user_msg || err.error.message || 'Meta could not delete the template', 'META_REJECTED');
      }
      throw err;
    }
  }
  await query(`UPDATE whatsapp_templates SET status = 'DELETED', updated_at = NOW() WHERE id = $1`, [row.id]);
}

// ── Las sugeridas (web-48c) ─────────────────────────────────────────────────

export interface SuggestedForOrg {
  key: SuggestedTemplateKey;
  category: 'UTILITY';
  language: 'es' | 'en';
  name: string;
  title: string;
  body: string;
  examples: Record<string, string>;
  buttons?: string[];
  exists: boolean;
}

async function orgLanguage(organizationId: string): Promise<string | null> {
  const r = await query<{ language: string | null }>(`SELECT settings->>'language' AS language FROM organizations WHERE id = $1`, [organizationId]);
  return r.rows[0]?.language ?? null;
}

/** "Ya la tienes": hay en el WABA una con su nombre (o el de su título, web-72) e idioma que no está DELETED. */
function suggestedFor(lang: 'es' | 'en', rows: Array<Pick<TemplateRow, 'name' | 'language' | 'status'>>): SuggestedForOrg[] {
  return WHATSAPP_SUGGESTED_TEMPLATES.map((s) => {
    const v = s[lang];
    return {
      key: s.key,
      category: s.category,
      language: lang,
      ...v,
      exists: rows.some((r) => isSuggestedTemplateName(r.name, v) && r.language === lang && r.status !== 'DELETED'),
    };
  });
}

export interface SuggestedCreateResult {
  created: PublicTemplate[];
  skipped: Array<{ key: SuggestedTemplateKey; reason: 'exists' | 'error'; code?: string }>;
}

/** POST /suggested: crea en el WABA del agente las sugeridas que faltan. Si una falla, las demás siguen. */
export async function createSuggestedTemplates(
  organizationId: string,
  userId: string,
  agentId: string,
  keys?: SuggestedTemplateKey[]
): Promise<SuggestedCreateResult> {
  const { wabaId } = await getAgentWaba(organizationId, agentId);
  const lang = suggestedLanguage(await orgLanguage(organizationId));
  const rows = await query<Pick<TemplateRow, 'name' | 'language' | 'status'>>(
    'SELECT name, language, status FROM whatsapp_templates WHERE organization_id = $1 AND waba_id = $2',
    [organizationId, wabaId]
  );
  // web-104: «todas» son las tres de siempre; el recordatorio con botones solo se crea si se pide
  const wanted = suggestedFor(lang, rows.rows).filter((s) => (keys ? keys.includes(s.key) : s.key !== 'appointment_confirm'));
  const result: SuggestedCreateResult = { created: [], skipped: [] };
  for (const s of wanted) {
    if (s.exists) {
      result.skipped.push({ key: s.key, reason: 'exists' });
      continue;
    }
    try {
      result.created.push(
        await createTemplate(organizationId, userId, {
          agentId,
          title: s.title,
          name: s.name,
          language: lang,
          category: s.category,
          body: s.body,
          footer: null,
          examples: s.examples,
          ...(s.buttons ? { buttons: s.buttons } : {}),
        })
      );
    } catch (err) {
      const code = err instanceof AppError ? err.code : 'UNKNOWN';
      result.skipped.push({ key: s.key, reason: 'error', ...(code ? { code } : {}) });
      // Con el límite alcanzado, las siguientes tampoco saldrían
      if (code === 'TEMPLATE_CREATE_LIMIT') {
        for (const rest of wanted.slice(wanted.indexOf(s) + 1)) {
          result.skipped.push(rest.exists ? { key: rest.key, reason: 'exists' } : { key: rest.key, reason: 'error', code });
        }
        break;
      }
    }
  }
  return result;
}

// ── Los números con WhatsApp (web-48c) ──────────────────────────────────────

export interface TemplateNumber {
  agentId: string;
  agentName: string;
  displayPhone: string | null;
  wabaId: string;
  sharesWabaWith: string[];
}

/** web-51: lo que se guarda en whatsapp_config al conectar (solo lo que se conoce). */
export function phoneIdentityConfig(displayPhone: string | null, verifiedName: string | null): Record<string, string> {
  return {
    ...(displayPhone ? { display_phone: displayPhone } : {}),
    ...(verifiedName ? { verified_name: verifiedName } : {}),
  };
}

export interface PhoneIdentity {
  displayPhone: string | null;
  verifiedName: string | null;
}

/**
 * El número visible y el nombre verificado. Se usa lo guardado al conectar (web-51); si falta el número
 * (conexiones anteriores), se pide a Meta una vez (como mucho cada hora por agente) y se guarda en
 * whatsapp_config. Si falla o no hay token, lo que haya: la web muestra solo el agente.
 */
export async function resolvePhoneIdentity(agentId: string, cfg: Record<string, unknown>): Promise<PhoneIdentity> {
  const savedPhone = typeof cfg['display_phone'] === 'string' && cfg['display_phone'] ? cfg['display_phone'] : null;
  const savedName = typeof cfg['verified_name'] === 'string' && cfg['verified_name'] ? cfg['verified_name'] : null;
  if (savedPhone) return { displayPhone: savedPhone, verifiedName: savedName };
  const phoneId = typeof cfg['phone_number_id'] === 'string' ? cfg['phone_number_id'] : '';
  if (!phoneId || !cfg['access_token_encrypted']) return { displayPhone: null, verifiedName: savedName };
  const lock = await redis.set(`wa:display-phone:${agentId}`, '1', 'EX', 3600, 'NX').catch(() => null);
  if (lock !== 'OK') return { displayPhone: null, verifiedName: savedName };
  try {
    const token = await resolveAccessToken(cfg);
    const info = await getPhoneNumberInfo(phoneId, token);
    const identity: PhoneIdentity = {
      displayPhone: info.display_phone_number || null,
      verifiedName: info.verified_name || savedName,
    };
    const patch = phoneIdentityConfig(identity.displayPhone, identity.verifiedName);
    if (Object.keys(patch).length > 0) {
      await query(`UPDATE agents SET whatsapp_config = whatsapp_config || $2::jsonb WHERE id = $1`, [agentId, JSON.stringify(patch)]);
    }
    return identity;
  } catch {
    return { displayPhone: null, verifiedName: savedName };
  }
}

async function resolveDisplayPhone(agentId: string, cfg: Record<string, unknown>): Promise<string | null> {
  return (await resolvePhoneIdentity(agentId, cfg)).displayPhone;
}

export async function listTemplateNumbers(organizationId: string): Promise<TemplateNumber[]> {
  const r = await query<{ id: string; name: string; whatsapp_config: Record<string, unknown> }>(
    `SELECT id, name, whatsapp_config FROM agents
     WHERE organization_id = $1 AND COALESCE(whatsapp_config->>'waba_id', '') <> ''
       AND COALESCE(whatsapp_config->>'connected', 'true') <> 'false'
     ORDER BY name`,
    [organizationId]
  );
  const out: TemplateNumber[] = [];
  for (const a of r.rows) {
    out.push({
      agentId: a.id,
      agentName: a.name,
      displayPhone: await resolveDisplayPhone(a.id, a.whatsapp_config),
      wabaId: String(a.whatsapp_config['waba_id']),
      sharesWabaWith: [],
    });
  }
  for (const n of out) n.sharesWabaWith = out.filter((o) => o.wabaId === n.wabaId && o.agentId !== n.agentId).map((o) => o.agentName);
  return out;
}

// ── Webhook message_template_status_update ──────────────────────────────────

export interface TemplateStatusValue {
  event?: string;
  message_template_id?: number | string;
  message_template_name?: string;
  message_template_language?: string;
  message_template_category?: string;
  reason?: string | null;
  rejection_info?: { reason?: string; recommendation?: string } | null;
}

/** Programa una sincronización del WABA, una cada 30 s como máximo. */
export async function scheduleWabaSync(wabaId: string): Promise<boolean> {
  const acquired = await redis.set(`wa:tpl:sync:${wabaId}`, '1', 'EX', 30, 'NX').catch(() => null);
  if (acquired !== 'OK') return false;
  const agents = await query<{ id: string; organization_id: string }>(
    `SELECT id, organization_id FROM agents
     WHERE whatsapp_config->>'waba_id' = $1 AND COALESCE(whatsapp_config->>'connected', 'true') <> 'false'
     LIMIT 1`,
    [wabaId]
  );
  const agent = agents.rows[0];
  if (!agent) return false;
  void syncTemplates(agent.organization_id, agent.id).catch((err: unknown) =>
    console.warn('[wa-templates] Scheduled sync failed:', (err as Error).message)
  );
  return true;
}

export async function handleTemplateStatusUpdate(wabaId: string, value: TemplateStatusValue): Promise<void> {
  const metaId = value.message_template_id !== undefined ? String(value.message_template_id) : '';
  const event = typeof value.event === 'string' ? value.event.toUpperCase() : '';
  if (!metaId || !event) return;
  const reasons = [value.reason, value.rejection_info?.reason].filter(
    (x): x is string => typeof x === 'string' && !!x.trim() && x !== 'NONE'
  );
  const reason = reasons.length ? [...new Set(reasons)].join(' — ') : null;
  // web-48c: { reason, recommendation } tal cual (texto libre de Meta, en inglés)
  const info = value.rejection_info;
  const str = (x: unknown) => (typeof x === 'string' && x.trim() && x !== 'NONE' ? x : null);
  const rejectionInfo =
    info && (str(info.reason) || str(info.recommendation)) ? { reason: str(info.reason), recommendation: str(info.recommendation) } : null;
  const r = await query<TemplateRow>(
    `UPDATE whatsapp_templates SET status = $3,
       category = COALESCE($4, category),
       rejected_reason = CASE WHEN $3 = 'REJECTED' THEN COALESCE($5, rejected_reason) ELSE $5 END,
       rejection_info = CASE WHEN $3 = 'REJECTED' THEN COALESCE($6::jsonb, rejection_info) ELSE NULL END,
       updated_at = NOW()
     WHERE meta_template_id = $1 AND waba_id = $2
     RETURNING *`,
    [metaId, wabaId, event, value.message_template_category ?? null, reason, rejectionInfo ? JSON.stringify(rejectionInfo) : null]
  );
  const row = r.rows[0];
  if (!row) {
    // Se creó en Meta directamente (o es de otro WABA): se sincroniza ese WABA
    await scheduleWabaSync(wabaId);
    return;
  }
  if (row.source === 'gensmart' && row.created_by && (event === 'APPROVED' || event === 'REJECTED')) {
    const u = await query<{ language: string | null }>('SELECT language FROM users WHERE id = $1', [row.created_by]);
    const es = u.rows[0]?.language === 'es';
    const approved = event === 'APPROVED';
    const label = row.title || row.name;
    // El enlace abre Ajustes › Plantillas de WhatsApp con el agente de ese WABA (web-48c)
    const agent = await query<{ id: string }>(
      `SELECT id FROM agents WHERE organization_id = $1 AND whatsapp_config->>'waba_id' = $2
       ORDER BY (COALESCE(whatsapp_config->>'connected', 'true') <> 'false') DESC, created_at LIMIT 1`,
      [row.organization_id, row.waba_id]
    );
    const title = approved
      ? es
        ? `Meta aprobó tu plantilla «${label}»`
        : `Meta approved your template “${label}”`
      : es
        ? `Meta rechazó tu plantilla «${label}»${reason ? `: ${reason}` : ''}`
        : `Meta rejected your template “${label}”${reason ? `: ${reason}` : ''}`;
    const message = approved
      ? es
        ? 'Ya puedes enviarla desde la Bandeja.'
        : 'You can now send it from the Inbox.'
      : es
        ? 'Revisa el texto y vuelve a enviarla a revisión.'
        : 'Review the text and submit it again.';
    await createNotification({
      userId: row.created_by,
      organizationId: row.organization_id,
      type: 'template_status',
      title,
      message,
      data: { templateId: row.id, status: event, ...(agent.rows[0] ? { agentId: agent.rows[0].id } : {}), ...(reason ? { reason } : {}) },
      sendEmail: false,
    }).catch((err: unknown) => console.error('[wa-templates] Failed to notify:', (err as Error).message));
  }
}

// ── Enviar una plantilla (Bandeja y seguimiento proactivo) ────────────────────

export interface SendTemplateResult {
  message: {
    id: string;
    role: 'human';
    content: string;
    metadata: Record<string, unknown>;
    createdAt: string;
  } & DeliveryState;
}

/**
 * web-99: quién envía la plantilla.
 * - `user`: una persona desde la Bandeja (`role='human'`, `metadata.sentBy`).
 * - `agent`: el seguimiento proactivo (`role='assistant'`, `metadata.proactive`). Cuenta el uso como el paso 12
 *   del worker: 1 mensaje del plan (o del demo; nada si la clave BYO lo cubre) + el contador de WhatsApp.
 */
export type TemplateActor =
  | { type: 'user'; userId: string }
  | { type: 'agent'; followupId: string; attempt: number; cycle?: number; purchaseLink?: boolean; countPlanMessage?: boolean }
  /** web-104: el recordatorio de una cita (`metadata.appointmentReminder`). Cuenta el uso igual que `agent`. */
  | { type: 'reminder'; reminder: Record<string, unknown>; countPlanMessage?: boolean };

export interface DeliverTemplateInput {
  organizationId: string;
  conversationId: string;
  templateId: unknown;
  params: unknown;
  actor: TemplateActor;
}

export interface DeliverTemplateResult {
  message: {
    id: string;
    role: 'human' | 'assistant';
    content: string;
    metadata: Record<string, unknown>;
    createdAt: string;
  } & DeliveryState;
  outcome: SendOutcome;
}

/** Plantillas enviadas en las últimas 24 h mientras el cliente no responde (las que fallaron no cuentan). */
export async function templatesSentSinceCustomer(conversationId: string): Promise<number> {
  const sentCount = await query<{ n: string }>(
    `SELECT COUNT(*) AS n FROM messages
     WHERE conversation_id = $1 AND role IN ('human', 'assistant') AND metadata ? 'template'
       AND created_at > NOW() - interval '24 hours'
       AND created_at > COALESCE((SELECT MAX(created_at) FROM messages WHERE conversation_id = $1 AND role = 'user'), '-infinity'::timestamptz)
       AND COALESCE(delivery_status, '') <> 'failed'`,
    [conversationId]
  );
  return Number(sentCount.rows[0]?.n ?? 0);
}

/**
 * El núcleo del envío de una plantilla: valida la plantilla (aprobada y compatible) y sus variables, aplica
 * el límite de 3 por conversación en 24 h, envía (la función central registra el wamid propio), guarda el
 * resultado, actualiza la conversación y emite los sockets. Lanza AppError con los mismos códigos de siempre.
 */
export async function deliverTemplate(input: DeliverTemplateInput): Promise<DeliverTemplateResult> {
  const { organizationId, conversationId, actor } = input;
  const conv = (
    await query<{ id: string; channel: string; agent_id: string; contact_id: string | null }>(
      'SELECT id, channel, agent_id, contact_id FROM conversations WHERE id = $1 AND organization_id = $2',
      [conversationId, organizationId]
    )
  ).rows[0];
  if (!conv) throw new AppError(404, 'Conversation not found', 'NOT_FOUND');
  if (conv.channel !== 'whatsapp') throw new AppError(400, 'Templates are only for WhatsApp', 'NOT_WHATSAPP');

  const agent = (
    await query<{ whatsapp_config: Record<string, unknown> | null; partner_demo_of: string | null }>(
      'SELECT whatsapp_config, partner_demo_of FROM agents WHERE id = $1',
      [conv.agent_id]
    )
  ).rows[0];
  const cfg = agent?.whatsapp_config ?? {};
  const fake = isWhatsAppFakeSend();
  if (!cfg['connected'] || !cfg['phone_number_id'] || !(cfg['access_token_encrypted'] || fake)) {
    throw new AppError(409, 'WhatsApp is not connected for this agent', 'WHATSAPP_NOT_CONNECTED');
  }
  const wabaId = typeof cfg['waba_id'] === 'string' ? cfg['waba_id'] : '';

  const templateId = typeof input.templateId === 'string' ? input.templateId : '';
  if (!/^[0-9a-f-]{36}$/i.test(templateId)) throw new AppError(400, 'templateId is required', 'VALIDATION_ERROR');
  const row = (await query<TemplateRow>('SELECT * FROM whatsapp_templates WHERE id = $1 AND organization_id = $2', [templateId, organizationId]))
    .rows[0];
  if (!row) throw new AppError(404, 'Template not found', 'TEMPLATE_NOT_FOUND');
  if (!wabaId || row.waba_id !== wabaId) throw new AppError(409, 'The template belongs to another WhatsApp number', 'TEMPLATE_WRONG_NUMBER');
  if (row.status !== 'APPROVED') throw new AppError(409, 'The template is not approved by Meta', 'TEMPLATE_NOT_APPROVED');
  if (!templateSupport(row.components).supported) throw new AppError(409, 'This template cannot be sent from GenSmart yet', 'TEMPLATE_UNSUPPORTED');

  // Variables: todas, sin vacíos ni saltos de línea, y ninguna de más
  const raw = input.params && typeof input.params === 'object' && !Array.isArray(input.params) ? (input.params as Record<string, unknown>) : {};
  const names = (row.params ?? []).map((p) => p.name);
  const extra = Object.keys(raw).filter((k) => !names.includes(k));
  if (extra.length) throw new AppError(400, 'Unknown template variables', 'TEMPLATE_PARAMS', { param: extra[0]!, reason: 'param_unknown' });
  const values: Record<string, string> = {};
  for (const name of names) {
    const value = typeof raw[name] === 'string' ? (raw[name] as string) : '';
    const problem = templateParamValueError(value);
    if (problem) throw new AppError(400, 'Invalid template variable', 'TEMPLATE_PARAMS', { param: name, reason: problem });
    values[name] = value;
  }

  // Límite por conversación: 3 en 24 h mientras el cliente no responde (las que fallaron no cuentan)
  if ((await templatesSentSinceCustomer(conversationId)) >= WHATSAPP_TEMPLATE_LIMITS.perConversationPerDay) {
    throw new AppError(429, 'Template limit reached for this conversation', 'TEMPLATE_LIMIT');
  }

  const phone = conv.contact_id
    ? (await query<{ phone: string | null }>('SELECT phone FROM contacts WHERE id = $1', [conv.contact_id])).rows[0]?.phone ?? null
    : null;
  if (!phone) throw new AppError(409, 'The contact has no phone number', 'NO_PHONE');

  const content = fillTemplate(row.body_text, values);
  const template = { id: row.id, name: row.name, language: row.language, category: row.category, params: values };
  let role: 'human' | 'assistant';
  let metadata: Record<string, unknown>;
  if (actor.type === 'user') {
    const sender = await query<{ name: string | null }>('SELECT name FROM users WHERE id = $1', [actor.userId]);
    role = 'human';
    metadata = { sentBy: { id: actor.userId, name: sender.rows[0]?.name ?? null }, template };
  } else if (actor.type === 'reminder') {
    role = 'assistant';
    metadata = { appointmentReminder: actor.reminder, template };
  } else {
    role = 'assistant';
    metadata = {
      proactive: {
        attempt: actor.attempt,
        followupId: actor.followupId,
        ...(actor.cycle && actor.cycle > 1 ? { cycle: actor.cycle } : {}),
        ...(actor.purchaseLink ? { purchaseLink: true } : {}),
      },
      template,
    };
  }
  const saved = await query<{ id: string; created_at: string }>(
    `INSERT INTO messages (conversation_id, role, content, metadata, created_at) VALUES ($1, $2, $3, $4, NOW()) RETURNING id, created_at`,
    [conversationId, role, content, JSON.stringify(metadata)]
  );
  const messageId = saved.rows[0]!.id;

  let outcome: SendOutcome;
  try {
    const token = cfg['access_token_encrypted'] ? await resolveAccessToken(cfg) : 'fake';
    const sent = await sendTemplateMessage(String(cfg['phone_number_id']), token, phone, {
      name: row.name,
      language: row.language,
      parameterFormat: row.parameter_format === 'NAMED' ? 'NAMED' : 'POSITIONAL',
      params: names.map((name) => ({ name, value: values[name]! })),
    });
    outcome = { ok: true, externalId: sent.messageId };
    observeSend(conv.agent_id, 'whatsapp', null);
  } catch (err) {
    outcome = { ok: false, error: deliveryErrorFrom(err, 'whatsapp') };
    observeSend(conv.agent_id, 'whatsapp', err);
    console.error('[wa-templates] Template send error:', (err as Error).message);
  }
  const delivery = await recordSendOutcome(messageId, outcome);

  await query(`UPDATE conversations SET last_message_at = NOW(), message_count = message_count + 1, updated_at = NOW() WHERE id = $1`, [
    conversationId,
  ]);

  // Uso del seguimiento proactivo: la misma regla del paso 12 del worker
  if (actor.type !== 'user') {
    if (agent?.partner_demo_of) await incrementDemoMessages(conv.agent_id);
    else if (actor.countPlanMessage !== false) await incrementMessages(organizationId);
    await incrementWhatsAppMessages(organizationId);
  }

  const message = { id: messageId, role, content, metadata, createdAt: saved.rows[0]!.created_at, ...delivery };
  try {
    const io = getIO();
    io.to(`org:${organizationId}`).emit('message:new', { conversationId, messages: [message] });
    io.to(`conv:${conversationId}`).emit('message:new', { conversationId, messages: [message] });
    io.to(`org:${organizationId}`).emit('conversation:update', {
      conversationId,
      lastMessage: content.slice(0, 100),
      updatedAt: new Date().toISOString(),
    });
  } catch {
    // WebSocket no inicializado
  }
  return { message, outcome };
}

/** Desde la Bandeja: exige el control de la conversación y la persona que lo tiene. */
export async function sendTemplateToConversation(
  organizationId: string,
  userId: string,
  conversationId: string,
  body: { templateId?: unknown; params?: unknown }
): Promise<SendTemplateResult> {
  const conv = (
    await query<{ id: string; status: string; taken_over_by: string | null }>(
      'SELECT id, status, taken_over_by FROM conversations WHERE id = $1 AND organization_id = $2',
      [conversationId, organizationId]
    )
  ).rows[0];
  if (!conv) throw new AppError(404, 'Conversation not found', 'NOT_FOUND');
  if (conv.status !== 'human_takeover') throw new AppError(400, 'Conversation is not in takeover mode', 'NOT_IN_TAKEOVER');
  if (conv.taken_over_by !== userId) throw new AppError(403, 'You are not the active agent for this conversation', 'FORBIDDEN');
  const { message } = await deliverTemplate({
    organizationId,
    conversationId,
    templateId: body.templateId,
    params: body.params,
    actor: { type: 'user', userId },
  });
  return { message: { ...message, role: 'human' } };
}
