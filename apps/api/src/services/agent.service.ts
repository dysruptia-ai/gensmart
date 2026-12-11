import crypto from 'crypto';
import path from 'path';
import type { PoolClient } from 'pg';
import { query, getClient, pool } from '../config/database';
import { AppError } from '../middleware/errorHandler';
import { isAgentLlmModelAllowed, resolveAgentLlmModel } from '@gensmart/shared';
import { resolveCalendarIds } from './calendar.service';
import { unlinkInside } from './upload-paths';
import { prepareWebConfigAiNotice } from './widget-config';
import { TEMPLATE_VISIBLE_TO_ORG_SQL } from './agent-template-visibility';
import {
  replacePlaceholders,
  applyCustomFunctionAuth,
  appendArgumentsAsQuery,
  buildRequestBody,
} from './custom-function-auth';
import { safeFetch, UnsafeUrlError } from './safe-url';
import { revokeToolOAuthBeforeDelete } from './mcp-oauth-revoke.service';
import { loadAgentConfigForDeepInject } from './agent-config.service';
import { billingFamily } from './billing-family.service';
import {
  protectCustomFunctionConfig,
  revealCustomFunctionConfig,
  maskCustomFunctionConfig,
} from './secret-fields';
import {
  planLimitsOf,
  limitsForAgent,
  PARTNER_PROGRAM,
  injectConfigVariablesDeep,
  findMissingRequiredConfigVariables,
  initialConfigVariableValues,
  mergeConfigVariablesSchema,
  resolveHandoffConfig,
  validateConfigVariableSchema,
  defaultContactVariables,
  withDefaultContactVariables,
  LINK_BUTTON_TOOL_TYPE,
  linkButtonConfigErrors,
  readLinkButtonConfig,
  type ConfigVariableSchema,
  type HandoffConfig,
  type HandoffContact,
  type ConfigVariableValues,
} from '@gensmart/shared';


interface AgentRow {
  id: string;
  organization_id: string;
  name: string;
  description: string | null;
  avatar_url: string | null;
  inbox_paused_at?: string | null;
  inbox_paused_by_name?: string | null;
  partner_demo_of?: string | null;
  demo_reset_at?: string | null;
  avatar_initials: string | null;
  system_prompt: string;
  llm_provider: string;
  llm_model: string;
  temperature: string;
  max_tokens: number;
  context_window_messages: number;
  status: string;
  channels: string[];
  message_buffer_seconds: number;
  variables: unknown[];
  web_config: Record<string, unknown>;
  whatsapp_config: Record<string, unknown>;
  facebook_config: Record<string, unknown> | null;
  handoff_config: unknown;
  template_id: string | null;
  config_variables_values: unknown;
  config_variables_schema_overrides: unknown;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

interface VersionRow {
  id: string;
  agent_id: string;
  version: number;
  system_prompt: string;
  llm_provider: string;
  llm_model: string;
  temperature: string;
  max_tokens: number;
  context_window_messages: number;
  variables: unknown[];
  tools: unknown[];
  published_by: string | null;
  published_at: string;
  publisher_name: string | null;
  restored_from_version: number | null;
}

interface ToolRow {
  id: string;
  agent_id: string;
  type: string;
  name: string;
  description: string | null;
  config: Record<string, unknown>;
  is_enabled: boolean;
  created_at: string;
  updated_at: string;
}

/** Credentials of custom_function tools never leave the API: they are returned masked. */
export function clientToolConfig(type: string, config: ToolRow['config']): ToolRow['config'] {
  if (typeof config !== 'object' || config === null) return config;
  if (type === 'custom_function') {
    return maskCustomFunctionConfig(config as Record<string, unknown>) as ToolRow['config'];
  }
  return stripOAuthFromConfig(config);
}

/**
 * MCP OAuth tokens (`config.oauth.*_encrypted`) never go to the frontend: the block is removed and
 * only `oauth_status` ('connected' | 'needs_reconnect') is exposed.
 */
export function stripOAuthFromConfig<T extends Record<string, unknown>>(config: T): T {
  if (!('oauth' in config)) return config;
  const { oauth, ...rest } = config as Record<string, unknown> & { oauth?: { status?: unknown } };
  const status = oauth && typeof oauth === 'object' && oauth.status === 'needs_reconnect' ? 'needs_reconnect' : 'connected';
  return { ...rest, oauth_status: status } as unknown as T;
}

function formatTool(row: ToolRow) {
  return {
    id: row.id,
    agentId: row.agent_id,
    type: row.type,
    name: row.name,
    description: row.description,
    config: clientToolConfig(row.type, row.config),
    isEnabled: row.is_enabled,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface TemplateRow {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  system_prompt: string;
  variables: unknown[];
  tools: unknown[];
  language: string;
  config_variables_schema?: unknown;
  vertical?: string | null;
  capabilities?: string[];
  integrations?: string[];
  default_llm_provider: string;
  default_llm_model: string;
  /** Beta gating (migration 072). Never sent to clients (see toPublicTemplate). */
  allowed_org_ids?: unknown;
}

/** Template as returned to clients: the beta list (other organizations' ids) is never exposed. */
function toPublicTemplate(row: TemplateRow): Omit<TemplateRow, 'allowed_org_ids'> {
  const { allowed_org_ids: _hidden, ...rest } = row;
  void _hidden;
  return rest;
}

function makeInitials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
}

function formatAgent(row: AgentRow) {
  return {
    id: row.id,
    organizationId: row.organization_id,
    name: row.name,
    description: row.description,
    avatarUrl: row.avatar_url,
    avatarInitials: row.avatar_initials ?? makeInitials(row.name),
    systemPrompt: row.system_prompt,
    llmProvider: row.llm_provider,
    llmModel: row.llm_model,
    temperature: parseFloat(row.temperature),
    maxTokens: row.max_tokens,
    contextWindowMessages: row.context_window_messages,
    status: row.status,
    channels: row.channels ?? [],
    messageBufferSeconds: row.message_buffer_seconds,
    variables: row.variables ?? [],
    webConfig: row.web_config,
    whatsappConfig: row.whatsapp_config,
    // Read-only and without the encrypted Page token: written only by /api/messenger/*
    facebookConfig: {
      pageId: row.facebook_config?.['page_id'] ?? null,
      pageName: row.facebook_config?.['page_name'] ?? null,
      connected: !!row.facebook_config?.['connected'],
    },
    handoffConfig: resolveHandoffConfig(row.handoff_config),
    /** web-53b: el traspaso se guardó alguna vez (encendido o apagado); `{}` = nunca se configuró. */
    handoffConfigured:
      !!row.handoff_config && typeof row.handoff_config === 'object' && typeof (row.handoff_config as { enabled?: unknown }).enabled === 'boolean',
    templateId: row.template_id,
    configVariablesValues:
      row.config_variables_values && typeof row.config_variables_values === 'object'
        ? (row.config_variables_values as Record<string, unknown>)
        : {},
    configVariablesSchemaOverrides: Array.isArray(row.config_variables_schema_overrides)
      ? (row.config_variables_schema_overrides as unknown[])
      : [],
    publishedAt: row.published_at,
    // Bandeja (web-45): pausado en la Bandeja (sigue publicado)
    inboxPausedAt: row.inbox_paused_at ?? null,
    inboxPausedByName: row.inbox_paused_by_name ?? null,
    // web-65: agente de demo de un socio (id del socio) y última vez que se limpiaron sus datos
    partnerDemoOf: row.partner_demo_of ?? null,
    demoResetAt: row.demo_reset_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function getAgents(
  orgId: string,
  filters?: {
    search?: string;
    status?: string;
    channel?: string;
    page?: number;
    limit?: number;
  }
) {
  const page = filters?.page ?? 1;
  const limit = Math.min(filters?.limit ?? 20, 100);
  const offset = (page - 1) * limit;
  const params: unknown[] = [orgId];
  const conditions: string[] = ['a.organization_id = $1'];

  if (filters?.search) {
    params.push(`%${filters.search}%`);
    conditions.push(`(a.name ILIKE $${params.length} OR a.description ILIKE $${params.length})`);
  }
  if (filters?.status) {
    params.push(filters.status);
    conditions.push(`a.status = $${params.length}`);
  }
  if (filters?.channel) {
    params.push(JSON.stringify([filters.channel]));
    conditions.push(`a.channels @> $${params.length}::jsonb`);
  }

  const whereClause = conditions.join(' AND ');

  const countResult = await query<{ count: string }>(
    `SELECT COUNT(*) as count FROM agents a WHERE ${whereClause}`,
    params
  );

  params.push(limit, offset);
  const result = await query<AgentRow>(
    `SELECT a.*, pu.name AS inbox_paused_by_name
     FROM agents a LEFT JOIN users pu ON pu.id = a.inbox_paused_by
     WHERE ${whereClause}
     ORDER BY a.updated_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return {
    agents: result.rows.map(formatAgent),
    total: parseInt(countResult.rows[0]?.count ?? '0', 10),
    page,
    limit,
  };
}

export async function getAgentById(orgId: string, agentId: string) {
  const result = await query<AgentRow>(
    'SELECT * FROM agents WHERE id = $1 AND organization_id = $2',
    [agentId, orgId]
  );
  const agent = result.rows[0];
  if (!agent) throw new AppError(404, 'Agent not found', 'AGENT_NOT_FOUND');

  const toolsResult = await query<ToolRow>(
    'SELECT * FROM agent_tools WHERE agent_id = $1 ORDER BY created_at ASC',
    [agentId]
  );

  return { ...formatAgent(agent), tools: toolsResult.rows.map(formatTool) };
}

/** web-80: el modelo tiene que estar en la lista de GenSmart (la misma en todos los planes y con clave propia). */
export function assertAgentModelAllowed(model: string): void {
  if (!isAgentLlmModelAllowed(model)) {
    throw new AppError(400, 'This model is not available on your plan', 'MODEL_NOT_ALLOWED');
  }
}

export async function createAgent(
  orgId: string,
  plan: string,
  data: {
    name: string;
    description?: string;
    systemPrompt: string;
    llmProvider: string;
    llmModel: string;
    temperature?: number;
    maxTokens?: number;
    contextWindowMessages?: number;
    channels?: string[];
    messageBufferSeconds?: number;
    variables?: unknown[];
  },
  /** web-65: el agente de demo de este socio (no cuenta en el límite de agentes del plan). */
  options: { partnerDemoOf?: string } = {}
) {
  const partnerDemoOf = options.partnerDemoOf ?? null;
  if (!partnerDemoOf) {
    const planLimits = planLimitsOf(plan);
    // web-60: los agentes de toda la familia (madre + subcuentas) contra el plan de la madre.
    // web-65: el agente de demo no cuenta (misma consulta que checkAgentLimit).
    const { orgIds } = await billingFamily(orgId);
    const countResult = await query<{ count: string }>(
      'SELECT COUNT(*) as count FROM agents WHERE organization_id = ANY($1::uuid[]) AND partner_demo_of IS NULL',
      [orgIds]
    );
    const currentCount = parseInt(countResult.rows[0]?.count ?? '0', 10);
    const agentLimit = planLimits.agents;
    if (agentLimit !== Infinity && currentCount >= agentLimit) {
      throw new AppError(
        403,
        `Your plan allows a maximum of ${agentLimit} agent(s). Upgrade to create more.`,
        'PLAN_LIMIT_REACHED'
      );
    }
  }

  // web-78: un agente nuevo sin datos a capturar indicados nace con nombre, correo y teléfono (opcionales y
  // editables), en el idioma de la organización. Si vienen datos (plantilla, duplicar, API), se usan tal cual.
  let variables = data.variables;
  if (variables === undefined) {
    const langRes = await query<{ language: string | null }>(
      `SELECT settings->>'language' AS language FROM organizations WHERE id = $1`,
      [orgId]
    );
    variables = defaultContactVariables(langRes.rows[0]?.language ?? null);
  }

  assertAgentModelAllowed(data.llmModel);
  const initials = makeInitials(data.name);
  const result = await query<AgentRow>(
    `INSERT INTO agents (
      organization_id, name, description, avatar_initials, system_prompt,
      llm_provider, llm_model, temperature, max_tokens, context_window_messages,
      status, channels, message_buffer_seconds, variables, partner_demo_of, created_at, updated_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'draft',$11,$12,$13,$14,NOW(),NOW())
    RETURNING *`,
    [
      orgId,
      data.name,
      data.description ?? null,
      initials,
      data.systemPrompt,
      data.llmProvider,
      data.llmModel,
      data.temperature ?? 0.7,
      data.maxTokens ?? 1024,
      data.contextWindowMessages ?? 15,
      JSON.stringify(data.channels ?? []),
      data.messageBufferSeconds ?? 5,
      JSON.stringify(variables),
      partnerDemoOf,
    ]
  ).catch((err: { code?: string; constraint?: string }) => {
    // web-65: dos pedidos a la vez para el mismo socio: el índice único deja uno solo
    if (err.code === '23505' && err.constraint === 'agents_partner_demo_of_key') {
      throw new AppError(409, 'You already have a demo agent', 'DEMO_AGENT_EXISTS');
    }
    throw err;
  });
  if (partnerDemoOf) {
    // "Funciona con GenSmart" siempre encendido en el agente de demo
    await query(
      `UPDATE agents SET web_config = COALESCE(web_config, '{}'::jsonb) || '{"show_powered_by": true}'::jsonb WHERE id = $1`,
      [result.rows[0]!.id]
    );
    result.rows[0]!.web_config = { ...(result.rows[0]!.web_config ?? {}), show_powered_by: true };
  }
  return formatAgent(result.rows[0]!);
}

/**
 * Merges a partial handoffConfig update into the stored one and enforces the rules that
 * Zod cannot (plan, calendar ownership, at least one contact when enabled).
 */
async function prepareHandoffConfig(
  orgId: string,
  storedRaw: unknown,
  partialRaw: unknown,
  agent: { partner_demo_of?: string | null }
): Promise<HandoffConfig> {
  const partial = (partialRaw && typeof partialRaw === 'object' ? partialRaw : {}) as Partial<HandoffConfig> & {
    contacts?: Array<Partial<HandoffContact>>;
  };
  const stored = resolveHandoffConfig(storedRaw);

  const contacts: HandoffContact[] = partial.contacts
    ? partial.contacts.map((c) => ({
        id: c.id ?? crypto.randomUUID(),
        name: String(c.name ?? ''),
        phone: String(c.phone ?? ''),
        calendarIds: c.calendarIds ?? [],
      }))
    : stored.contacts;

  const merged: HandoffConfig = {
    enabled: partial.enabled ?? stored.enabled,
    buttonText: partial.buttonText ?? stored.buttonText,
    cooldownMinutes: partial.cooldownMinutes ?? stored.cooldownMinutes,
    labelTtlHours: partial.labelTtlHours ?? stored.labelTtlHours,
    contacts,
  };

  if (partial.enabled === true) {
    const org = await query<{ plan: string }>('SELECT plan FROM organizations WHERE id = $1', [orgId]);
    // web-65: el traspaso sale de los límites del agente (el de demo tiene los de Pro)
    if (!limitsForAgent(org.rows[0]?.plan, agent).humanTakeover) {
      throw new AppError(403, 'Human handoff requires Starter plan or higher', 'PLAN_LIMIT');
    }
  }

  if (merged.enabled && merged.contacts.length === 0) {
    throw new AppError(400, 'At least one support contact is required to enable human handoff', 'VALIDATION_ERROR');
  }

  if (partial.contacts) {
    const calendarIds = [...new Set(merged.contacts.flatMap((c) => c.calendarIds))];
    if (calendarIds.length > 0) {
      const owned = await query<{ id: string }>(
        'SELECT id FROM calendars WHERE id = ANY($1::uuid[]) AND organization_id = $2',
        [calendarIds, orgId]
      );
      if (owned.rows.length !== calendarIds.length) {
        throw new AppError(400, 'One or more calendars do not belong to your organization', 'VALIDATION_ERROR');
      }
    }
  }

  return merged;
}

export async function updateAgent(
  orgId: string,
  agentId: string,
  data: Record<string, unknown>,
  opts: { userId?: string | null } = {}
) {
  const existing = await query<AgentRow>(
    'SELECT * FROM agents WHERE id = $1 AND organization_id = $2',
    [agentId, orgId]
  );
  if (!existing.rows[0]) throw new AppError(404, 'Agent not found', 'AGENT_NOT_FOUND');

  const fieldMap: Record<string, string> = {
    name: 'name',
    description: 'description',
    avatarUrl: 'avatar_url',
    avatarInitials: 'avatar_initials',
    systemPrompt: 'system_prompt',
    llmProvider: 'llm_provider',
    llmModel: 'llm_model',
    temperature: 'temperature',
    maxTokens: 'max_tokens',
    contextWindowMessages: 'context_window_messages',
    channels: 'channels',
    messageBufferSeconds: 'message_buffer_seconds',
    variables: 'variables',
    webConfig: 'web_config',
    whatsappConfig: 'whatsapp_config',
    handoffConfig: 'handoff_config',
    status: 'status',
  };

  // web-65: en el agente de demo "Funciona con GenSmart" va siempre encendido
  if ('webConfig' in data && existing.rows[0]!.partner_demo_of && PARTNER_PROGRAM.demoAgent.poweredByLocked) {
    const wc = data['webConfig'];
    data = { ...data, webConfig: { ...(wc && typeof wc === 'object' ? (wc as Record<string, unknown>) : {}), show_powered_by: true } };
  }

  // web-75: `show_ai_notice` y quién/cuándo lo apagó (solo el servidor escribe `ai_notice_hidden_by/at`)
  if ('webConfig' in data) {
    const wc = data['webConfig'];
    data = {
      ...data,
      webConfig: prepareWebConfigAiNotice(existing.rows[0]!.web_config, wc && typeof wc === 'object' ? (wc as Record<string, unknown>) : {}, {
        userId: opts.userId ?? null,
        locked: !!existing.rows[0]!.partner_demo_of && PARTNER_PROGRAM.demoAgent.aiNoticeLocked,
      }),
    };
  }

  if ('handoffConfig' in data) {
    data = {
      ...data,
      handoffConfig: await prepareHandoffConfig(orgId, existing.rows[0]!.handoff_config, data['handoffConfig'], existing.rows[0]!),
    };
  }

  const jsonFields = new Set(['channels', 'variables', 'webConfig', 'whatsappConfig', 'handoffConfig']);
  const setClauses: string[] = [];
  const params: unknown[] = [];

  for (const [jsKey, sqlCol] of Object.entries(fieldMap)) {
    if (jsKey in data) {
      params.push(jsonFields.has(jsKey) ? JSON.stringify(data[jsKey]) : data[jsKey]);
      setClauses.push(`${sqlCol} = $${params.length}`);
    }
  }

  if (setClauses.length === 0) return formatAgent(existing.rows[0]!);

  params.push(agentId, orgId);
  const result = await query<AgentRow>(
    `UPDATE agents SET ${setClauses.join(', ')}, updated_at = NOW()
     WHERE id = $${params.length - 1} AND organization_id = $${params.length}
     RETURNING *`,
    params
  );
  return formatAgent(result.rows[0]!);
}

export interface AgentDeleteImpact {
  /** Calendarios del agente que nadie más usa: se borran con sus citas (calendars.agent_id ON DELETE CASCADE). */
  deletedCalendars: Array<{ id: string; name: string; appointments: number }>;
  /** Calendarios del agente que otro agente de la organización usa en su herramienta Agenda: quedan con agent_id NULL. */
  keptCalendars: Array<{ id: string; name: string; usedBy: Array<{ id: string; name: string }> }>;
  /** Conversaciones del agente (se borran en cascada). */
  conversations: number;
}

type Queryable = Pick<PoolClient, 'query'>;

/**
 * web-59: qué pasa al borrar el agente. Un calendario "lo usa otro agente" si aparece en la
 * herramienta Agenda (type 'scheduling', activa o no) de otro agente de la misma organización,
 * por `calendar_ids` o por el `calendar_id` heredado (`resolveCalendarIds`).
 */
async function computeDeleteImpact(db: Queryable, orgId: string, agentId: string): Promise<AgentDeleteImpact> {
  const cals = await db.query<{ id: string; name: string; appointments: string }>(
    `SELECT c.id, c.name, (SELECT COUNT(*) FROM appointments a WHERE a.calendar_id = c.id) AS appointments
     FROM calendars c WHERE c.agent_id = $1 AND c.organization_id = $2 ORDER BY c.name`,
    [agentId, orgId]
  );
  const tools = await db.query<{ agent_id: string; agent_name: string; config: Record<string, unknown> | null }>(
    `SELECT t.agent_id, a.name AS agent_name, t.config
     FROM agent_tools t JOIN agents a ON a.id = t.agent_id
     WHERE a.organization_id = $1 AND t.agent_id <> $2 AND t.type = 'scheduling'
     ORDER BY a.name`,
    [orgId, agentId]
  );
  const usedBy = new Map<string, Array<{ id: string; name: string }>>();
  for (const t of tools.rows) {
    for (const calId of resolveCalendarIds(t.config ?? {})) {
      const list = usedBy.get(calId) ?? [];
      if (!list.some((u) => u.id === t.agent_id)) list.push({ id: t.agent_id, name: t.agent_name });
      usedBy.set(calId, list);
    }
  }
  const convs = await db.query<{ count: string }>(
    'SELECT COUNT(*) AS count FROM conversations WHERE agent_id = $1 AND organization_id = $2',
    [agentId, orgId]
  );
  const impact: AgentDeleteImpact = {
    deletedCalendars: [],
    keptCalendars: [],
    conversations: parseInt(convs.rows[0]?.count ?? '0', 10),
  };
  for (const c of cals.rows) {
    const users = usedBy.get(c.id);
    if (users?.length) impact.keptCalendars.push({ id: c.id, name: c.name, usedBy: users });
    else impact.deletedCalendars.push({ id: c.id, name: c.name, appointments: parseInt(c.appointments, 10) });
  }
  return impact;
}

async function assertAgentInOrgForDelete(orgId: string, agentId: string): Promise<void> {
  const existing = await query<{ id: string }>(
    'SELECT id FROM agents WHERE id = $1 AND organization_id = $2',
    [agentId, orgId]
  );
  if (!existing.rows[0]) throw new AppError(404, 'Agent not found', 'AGENT_NOT_FOUND');
}

/** web-59: GET /api/agents/:id/delete-impact. Solo lee. */
export async function getAgentDeleteImpact(orgId: string, agentId: string): Promise<AgentDeleteImpact> {
  await assertAgentInOrgForDelete(orgId, agentId);
  return computeDeleteImpact(pool, orgId, agentId);
}

export async function deleteAgent(orgId: string, agentId: string) {
  await assertAgentInOrgForDelete(orgId, agentId);

  const activeConvs = await query<{ count: string }>(
    `SELECT COUNT(*) as count FROM conversations
     WHERE agent_id = $1 AND status IN ('active', 'human_takeover')`,
    [agentId]
  );
  if (parseInt(activeConvs.rows[0]?.count ?? '0', 10) > 0) {
    throw new AppError(
      409,
      'Cannot delete agent with active conversations',
      'AGENT_HAS_ACTIVE_CONVERSATIONS'
    );
  }

  // web-59: los calendarios que otro agente usa se quedan (agent_id NULL) con sus citas; los demás
  // se borran como antes (CASCADE). En una transacción para que el cálculo y el borrado vayan juntos.
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const impact = await computeDeleteImpact(client, orgId, agentId);
    const keep = impact.keptCalendars.map((c) => c.id);
    if (keep.length > 0) {
      await client.query(
        'UPDATE calendars SET agent_id = NULL, updated_at = NOW() WHERE id = ANY($1::uuid[]) AND organization_id = $2',
        [keep, orgId]
      );
    }
    await client.query('DELETE FROM agents WHERE id = $1 AND organization_id = $2', [agentId, orgId]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Publica el agente: guarda lo que tiene ahora como una versión nueva (vN+1).
 * web-50b: con `restoreVersionId`, antes copia esa versión al agente en la misma transacción y la
 * versión nueva queda con `restored_from_version` (volver a una versión = publicar de nuevo).
 */
export async function publishAgent(
  orgId: string,
  agentId: string,
  userId: string,
  opts: { restoreVersionId?: string } = {}
) {
  const agentResult = await query<AgentRow>(
    'SELECT * FROM agents WHERE id = $1 AND organization_id = $2',
    [agentId, orgId]
  );
  if (!agentResult.rows[0]) throw new AppError(404, 'Agent not found', 'AGENT_NOT_FOUND');
  // web-65: el agente de demo solo se publica mientras el socio esté aprobado (suspendido: queda en pausa)
  if (agentResult.rows[0].partner_demo_of) {
    const p = await query<{ status: string }>('SELECT status FROM partners WHERE id = $1', [agentResult.rows[0].partner_demo_of]);
    if (p.rows[0]?.status !== 'approved') {
      throw new AppError(403, 'The demo agent is paused while your partner account is not active', 'DEMO_AGENT_PAUSED');
    }
  }

  let restored: VersionRow | null = null;
  if (opts.restoreVersionId) {
    const v = await query<VersionRow>('SELECT * FROM agent_versions WHERE id = $1 AND agent_id = $2', [
      opts.restoreVersionId,
      agentId,
    ]);
    restored = v.rows[0] ?? null;
    if (!restored) throw new AppError(404, 'Version not found', 'VERSION_NOT_FOUND');
    // web-80: una versión vieja con un modelo retirado vuelve con Haiku 5.5
    const m = resolveAgentLlmModel(restored.llm_provider, restored.llm_model);
    restored = { ...restored, llm_provider: m.provider, llm_model: m.model };
  } else {
    // web-80: no se publica un agente con un modelo que ya no está permitido
    assertAgentModelAllowed(agentResult.rows[0].llm_model);
  }

  // Day 21: block publish when required config variables are empty. The
  // frontend turns this into a modal pointing the user to the Configuration
  // tab. The check happens BEFORE creating the version snapshot.
  const missingKeys = await getMissingRequiredConfig(orgId, agentId);
  if (missingKeys.length > 0) {
    throw new AppError(
      400,
      'Required configuration variables are missing',
      'config_variables_required_missing',
      { missing_keys: missingKeys }
    );
  }

  const toolsResult = await query<ToolRow>(
    'SELECT * FROM agent_tools WHERE agent_id = $1',
    [agentId]
  );

  const client = await getClient();
  try {
    await client.query('BEGIN');

    if (restored) {
      await client.query(
        `UPDATE agents SET
          system_prompt = $1, llm_provider = $2, llm_model = $3,
          temperature = $4, max_tokens = $5, context_window_messages = $6,
          variables = $7, updated_at = NOW()
         WHERE id = $8 AND organization_id = $9`,
        [
          restored.system_prompt,
          restored.llm_provider,
          restored.llm_model,
          restored.temperature,
          restored.max_tokens,
          restored.context_window_messages,
          JSON.stringify(restored.variables ?? []),
          agentId,
          orgId,
        ]
      );
    }

    // La fila bloqueada evita dos publicaciones con el mismo número
    const locked = await client.query<AgentRow>(
      'SELECT * FROM agents WHERE id = $1 AND organization_id = $2 FOR UPDATE',
      [agentId, orgId]
    );
    const agent = locked.rows[0]!;
    const versionResult = await client.query<{ max_version: number | null }>(
      'SELECT MAX(version) as max_version FROM agent_versions WHERE agent_id = $1',
      [agentId]
    );
    const nextVersion = (versionResult.rows[0]?.max_version ?? 0) + 1;

    await client.query(
      `INSERT INTO agent_versions (
        agent_id, version, system_prompt, llm_provider, llm_model,
        temperature, max_tokens, context_window_messages, variables, tools,
        published_by, published_at, restored_from_version
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW(),$12)`,
      [
        agentId,
        nextVersion,
        agent.system_prompt,
        agent.llm_provider,
        agent.llm_model,
        agent.temperature,
        agent.max_tokens,
        agent.context_window_messages,
        JSON.stringify(agent.variables ?? []),
        // OAuth sessions are never snapshotted: the stored refresh token would be stale after rotation.
        JSON.stringify(
          toolsResult.rows.map((t) => {
            if (typeof t.config !== 'object' || t.config === null || !('oauth' in t.config)) return t;
            const { oauth: _omit, ...rest } = t.config as Record<string, unknown>;
            void _omit;
            return { ...t, config: rest };
          })
        ),
        userId,
        restored ? restored.version : null,
      ]
    );

    const updated = await client.query<AgentRow>(
      `UPDATE agents SET status = 'active', published_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND organization_id = $2 RETURNING *`,
      [agentId, orgId]
    );

    await client.query('COMMIT');
    return {
      agent: formatAgent(updated.rows[0]!),
      version: nextVersion,
      restoredFromVersion: restored ? restored.version : null,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function getVersions(orgId: string, agentId: string) {
  await verifyAgentOwnership(orgId, agentId);

  const result = await query<VersionRow>(
    `SELECT av.*, u.name as publisher_name
     FROM agent_versions av
     LEFT JOIN users u ON av.published_by = u.id
     WHERE av.agent_id = $1
     ORDER BY av.version DESC`,
    [agentId]
  );
  // The snapshot of the tools is a copy of agent_tools rows: credentials go out masked here too
  return result.rows.map((version) => ({
    ...version,
    tools: Array.isArray(version.tools)
      ? version.tools.map((tool) => {
          const t = tool as { type?: unknown; config?: unknown };
          if (t && t.type === 'custom_function' && typeof t.config === 'object' && t.config !== null) {
            return { ...t, config: maskCustomFunctionConfig(t.config as Record<string, unknown>) };
          }
          if (t && typeof t.config === 'object' && t.config !== null) {
            return { ...t, config: stripOAuthFromConfig(t.config as Record<string, unknown>) };
          }
          return tool;
        })
      : version.tools,
  }));
}

/** web-50b: volver a una versión publica una versión nueva con su contenido (ver publishAgent). */
export async function rollbackAgent(orgId: string, agentId: string, versionId: string, userId: string) {
  await verifyAgentOwnership(orgId, agentId);
  return publishAgent(orgId, agentId, userId, { restoreVersionId: versionId });
}

export async function getTemplates(orgId: string) {
  const result = await query<TemplateRow>(
    `SELECT * FROM agent_templates WHERE is_active = true AND ${TEMPLATE_VISIBLE_TO_ORG_SQL} ORDER BY category, name`,
    [orgId]
  );
  return result.rows.map(toPublicTemplate);
}

export async function createFromTemplate(orgId: string, plan: string, templateId: string, options: { partnerDemoOf?: string } = {}) {
  // A template hidden by the beta gating answers exactly like a nonexistent one (same 404).
  const templateResult = await query<TemplateRow>(
    `SELECT * FROM agent_templates WHERE id = $2 AND is_active = true AND ${TEMPLATE_VISIBLE_TO_ORG_SQL}`,
    [orgId, templateId]
  );
  const template = templateResult.rows[0];
  if (!template) throw new AppError(404, 'Template not found', 'TEMPLATE_NOT_FOUND');

  // Build the agent via createAgent first, then back-fill template_id and
  // initial config values from the template's schema defaults so the editor
  // shows defaults pre-populated.
  const agent = await createAgent(orgId, plan, {
    name: template.name,
    description: template.description ?? undefined,
    systemPrompt: template.system_prompt,
    // web-80: una plantilla con un modelo retirado crea el agente en Haiku 5.5
    ...(() => {
      const m = resolveAgentLlmModel(template.default_llm_provider ?? 'anthropic', template.default_llm_model ?? 'claude-haiku-5-5');
      return { llmProvider: m.provider, llmModel: m.model };
    })(),
    // web-78: la plantilla trae nombre, correo y teléfono (sin duplicar los que ya tenga).
    variables: withDefaultContactVariables(Array.isArray(template.variables) ? (template.variables as unknown[]) : [], template.language),
  }, options);

  const templateSchema: ConfigVariableSchema[] = Array.isArray(template.config_variables_schema)
    ? (template.config_variables_schema as ConfigVariableSchema[])
    : [];
  const initialValues = initialConfigVariableValues(templateSchema);

  // agents.web_config defaults to English texts (migration 007). Spanish templates
  // start with Spanish widget texts; everything else in web_config is untouched.
  const spanishWebTexts =
    template.language === 'es'
      ? { welcome_message: '¡Hola! ¿En qué te puedo ayudar?', bubble_text: 'Chatea con nosotros' }
      : {};

  const updated = await query<AgentRow>(
    `UPDATE agents
     SET template_id = $1,
         config_variables_values = $2::jsonb,
         web_config = COALESCE(web_config, '{}'::jsonb) || $5::jsonb,
         updated_at = NOW()
     WHERE id = $3 AND organization_id = $4
     RETURNING *`,
    [template.id, JSON.stringify(initialValues), agent.id, orgId, JSON.stringify(spanishWebTexts)]
  );
  return updated.rows[0] ? formatAgent(updated.rows[0]) : agent;
}

// ── Config Variables ─────────────────────────────────────────────────────────

interface AgentConfigDbRow {
  template_id: string | null;
  config_variables_values: unknown;
  config_variables_schema_overrides: unknown;
}

async function loadAgentConfigForAgent(orgId: string, agentId: string): Promise<{
  agent: AgentConfigDbRow;
  templateSchema: ConfigVariableSchema[];
  overrides: ConfigVariableSchema[];
  effectiveSchema: ConfigVariableSchema[];
  values: ConfigVariableValues;
}> {
  const agentRes = await query<AgentConfigDbRow>(
    `SELECT template_id, config_variables_values, config_variables_schema_overrides
     FROM agents WHERE id = $1 AND organization_id = $2`,
    [agentId, orgId]
  );
  const agent = agentRes.rows[0];
  if (!agent) throw new AppError(404, 'Agent not found', 'AGENT_NOT_FOUND');

  let templateSchema: ConfigVariableSchema[] = [];
  if (agent.template_id) {
    const tplRes = await query<{ config_variables_schema: unknown }>(
      'SELECT config_variables_schema FROM agent_templates WHERE id = $1',
      [agent.template_id]
    );
    const raw = tplRes.rows[0]?.config_variables_schema;
    if (Array.isArray(raw)) templateSchema = raw as ConfigVariableSchema[];
  }
  const overrides: ConfigVariableSchema[] = Array.isArray(agent.config_variables_schema_overrides)
    ? (agent.config_variables_schema_overrides as ConfigVariableSchema[])
    : [];
  const effectiveSchema = mergeConfigVariablesSchema(templateSchema, overrides);
  const values: ConfigVariableValues =
    agent.config_variables_values && typeof agent.config_variables_values === 'object'
      ? (agent.config_variables_values as ConfigVariableValues)
      : {};

  return { agent, templateSchema, overrides, effectiveSchema, values };
}

export async function getConfigSchema(orgId: string, agentId: string) {
  const { effectiveSchema, values, agent } = await loadAgentConfigForAgent(orgId, agentId);
  return {
    schema: effectiveSchema,
    values,
    templateId: agent.template_id,
  };
}

/**
 * Partial update: merges the new values into the existing JSONB column so
 * unmodified keys are preserved. Validates each provided key against the
 * effective schema; rejects unknown keys.
 */
export async function patchConfigValues(
  orgId: string,
  agentId: string,
  newValues: Record<string, unknown>
): Promise<{ values: ConfigVariableValues }> {
  if (!newValues || typeof newValues !== 'object') {
    throw new AppError(400, 'values must be an object', 'INVALID_INPUT');
  }
  const { effectiveSchema } = await loadAgentConfigForAgent(orgId, agentId);
  const schemaByKey = new Map(effectiveSchema.map((s) => [s.key, s]));

  const errors: Record<string, string> = {};
  const sanitized: ConfigVariableValues = {};

  for (const [key, raw] of Object.entries(newValues)) {
    const schema = schemaByKey.get(key);
    if (!schema) {
      errors[key] = 'errors.configVariables.unknownVariable';
      continue;
    }
    // Coerce common cases: number strings → number; empty → null.
    let value: string | number | boolean | null = raw as string | number | boolean | null;
    if (value === undefined) value = null;
    if (schema.type === 'number' && typeof value === 'string' && value !== '') {
      const n = Number(value);
      if (!Number.isNaN(n)) value = n;
    }
    if (schema.type === 'boolean' && typeof value === 'string') {
      if (value === 'true') value = true;
      else if (value === 'false') value = false;
    }

    // Use shared validator
    const { validateConfigVariableValue } = await import('@gensmart/shared');
    const err = validateConfigVariableValue(schema, value);
    if (err) {
      errors[key] = err;
      continue;
    }
    sanitized[key] = value;
  }

  if (Object.keys(errors).length > 0) {
    throw new AppError(400, 'Validation failed', 'CONFIG_VARIABLES_INVALID', { errors });
  }

  const result = await query<{ config_variables_values: unknown }>(
    `UPDATE agents
     SET config_variables_values = config_variables_values || $1::jsonb,
         updated_at = NOW()
     WHERE id = $2 AND organization_id = $3
     RETURNING config_variables_values`,
    [JSON.stringify(sanitized), agentId, orgId]
  );
  const merged: ConfigVariableValues =
    result.rows[0]?.config_variables_values && typeof result.rows[0].config_variables_values === 'object'
      ? (result.rows[0].config_variables_values as ConfigVariableValues)
      : {};
  return { values: merged };
}

export async function replaceConfigOverrides(
  orgId: string,
  agentId: string,
  overrides: unknown
): Promise<{
  overrides: ConfigVariableSchema[];
  schema: ConfigVariableSchema[];
  values: ConfigVariableValues;
}> {
  if (!Array.isArray(overrides)) {
    throw new AppError(400, 'overrides must be an array', 'INVALID_INPUT');
  }

  // Validate schema entries + de-dup keys within the overrides array
  const seen = new Set<string>();
  const errors: Record<string, string> = {};
  const validated: ConfigVariableSchema[] = [];
  for (const entry of overrides) {
    const err = validateConfigVariableSchema(entry);
    if (err) {
      const key = (entry as { key?: string })?.key ?? `__index_${validated.length}`;
      errors[key] = err;
      continue;
    }
    const e = entry as ConfigVariableSchema;
    if (seen.has(e.key)) {
      errors[e.key] = 'errors.configVariables.duplicateKey';
      continue;
    }
    seen.add(e.key);
    validated.push(e);
  }
  if (Object.keys(errors).length > 0) {
    throw new AppError(400, 'Override schema invalid', 'CONFIG_OVERRIDES_INVALID', { errors });
  }

  // Compute the new effective schema BEFORE writing so we can filter out
  // values whose keys no longer exist. Without this step, deleting an override
  // leaves its value behind in config_variables_values as a ghost — invisible
  // in UI, persisted in DB, unreachable.
  const beforeCtx = await loadAgentConfigForAgent(orgId, agentId);
  const newEffective = mergeConfigVariablesSchema(beforeCtx.templateSchema, validated);
  const validKeys = new Set(newEffective.map((s) => s.key));

  const cleanedValues: ConfigVariableValues = {};
  for (const [k, v] of Object.entries(beforeCtx.values)) {
    if (validKeys.has(k)) cleanedValues[k] = v as string | number | boolean | null;
  }

  // Single atomic UPDATE keeps schema and values consistent — no window where
  // a concurrent worker could read the new schema with stale orphan values.
  const result = await query<{
    config_variables_values: unknown;
  }>(
    `UPDATE agents
     SET config_variables_schema_overrides = $1::jsonb,
         config_variables_values = $2::jsonb,
         updated_at = NOW()
     WHERE id = $3 AND organization_id = $4
     RETURNING config_variables_values`,
    [JSON.stringify(validated), JSON.stringify(cleanedValues), agentId, orgId]
  );

  const finalValues: ConfigVariableValues =
    result.rows[0]?.config_variables_values &&
    typeof result.rows[0].config_variables_values === 'object'
      ? (result.rows[0].config_variables_values as ConfigVariableValues)
      : {};

  return { overrides: validated, schema: newEffective, values: finalValues };
}

export async function getMissingRequiredConfig(
  orgId: string,
  agentId: string
): Promise<string[]> {
  const { effectiveSchema, values } = await loadAgentConfigForAgent(orgId, agentId);
  return findMissingRequiredConfigVariables(effectiveSchema, values);
}

// ── Agent Tools ──────────────────────────────────────────────────────────────

export async function getTools(orgId: string, agentId: string) {
  await verifyAgentOwnership(orgId, agentId);
  const result = await query<ToolRow>(
    'SELECT * FROM agent_tools WHERE agent_id = $1 ORDER BY created_at ASC',
    [agentId]
  );
  return result.rows.map(formatTool);
}

/** Every calendar of a scheduling tool (calendar_ids and legacy calendar_id) must belong to the organization. */
async function assertSchedulingCalendars(orgId: string, config: Record<string, unknown>): Promise<void> {
  const ids = [...new Set(resolveCalendarIds(config).filter((id) => typeof id === 'string' && id.length > 0))];
  if (ids.length === 0) return;
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!ids.every((id) => uuidRe.test(id))) {
    throw new AppError(400, 'Invalid calendar', 'INVALID_CALENDAR');
  }
  const result = await query<{ id: string }>(
    'SELECT id FROM calendars WHERE id = ANY($1::uuid[]) AND organization_id = $2',
    [ids, orgId]
  );
  if (result.rows.length !== ids.length) {
    throw new AppError(400, 'One or more calendars do not belong to your organization', 'INVALID_CALENDAR');
  }
}

/**
 * web-78: configuración de "Botón con enlace": texto por defecto (1–20) y lista de enlaces permitidos
 * (dominios o URL https). Se guarda limpia (sin espacios ni entradas vacías o repetidas); 400 si no sirve.
 */
export function normalizeLinkButtonConfig(config: unknown): Record<string, unknown> {
  const cfg = readLinkButtonConfig(config);
  const clean = {
    defaultButtonText: cfg.defaultButtonText.replace(/\s+/g, ' ').trim(),
    allowedLinks: [...new Set(cfg.allowedLinks.map((l) => l.trim()).filter(Boolean))],
  };
  const errors = linkButtonConfigErrors(clean);
  if (errors.length > 0) {
    throw new AppError(400, `Invalid link button configuration: ${errors.join(', ')}`, 'INVALID_LINK_BUTTON_CONFIG');
  }
  return clean;
}

export async function createTool(
  orgId: string,
  agentId: string,
  data: { type: string; name: string; description?: string; config: Record<string, unknown> }
) {
  await verifyAgentOwnership(orgId, agentId);
  if (data.type === 'scheduling') await assertSchedulingCalendars(orgId, data.config);
  if (data.type === LINK_BUTTON_TOOL_TYPE) {
    // web-78: una sola por agente (el modelo ve una sola herramienta `send_link_button`)
    if ((await countToolsByType(agentId, LINK_BUTTON_TOOL_TYPE)) > 0) {
      throw new AppError(409, 'This agent already has a link button tool', 'LINK_BUTTON_EXISTS');
    }
  }
  // Credentials of custom functions are stored encrypted (a mask without a stored value is dropped)
  const storedConfig =
    data.type === 'custom_function'
      ? protectCustomFunctionConfig(data.config)
      : data.type === LINK_BUTTON_TOOL_TYPE
        ? normalizeLinkButtonConfig(data.config)
        : data.config;
  const result = await query<ToolRow>(
    `INSERT INTO agent_tools (agent_id, type, name, description, config, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,NOW(),NOW()) RETURNING *`,
    [agentId, data.type, data.name, data.description ?? null, JSON.stringify(storedConfig)]
  );
  return formatTool(result.rows[0]!);
}

export async function updateTool(
  orgId: string,
  agentId: string,
  toolId: string,
  data: {
    name?: string;
    description?: string;
    config?: Record<string, unknown>;
    isEnabled?: boolean;
  }
) {
  await verifyAgentOwnership(orgId, agentId);

  let configToStore = data.config;
  if (data.config !== undefined) {
    const typeRes = await query<{ type: string; config: Record<string, unknown> }>(
      'SELECT type, config FROM agent_tools WHERE id = $1 AND agent_id = $2',
      [toolId, agentId]
    );
    if (typeRes.rows[0]?.type === 'scheduling') await assertSchedulingCalendars(orgId, data.config);
    if (typeRes.rows[0]?.type === 'custom_function') {
      // Masked values mean "unchanged": they are resolved against the stored config of this same tool
      configToStore = protectCustomFunctionConfig(data.config, typeRes.rows[0].config);
    }
    if (typeRes.rows[0]?.type === LINK_BUTTON_TOOL_TYPE) configToStore = normalizeLinkButtonConfig(data.config);
  }

  const setClauses: string[] = [];
  const params: unknown[] = [];

  if (data.name !== undefined) {
    params.push(data.name);
    setClauses.push(`name = $${params.length}`);
  }
  if (data.description !== undefined) {
    params.push(data.description);
    setClauses.push(`description = $${params.length}`);
  }
  if (configToStore !== undefined) {
    params.push(JSON.stringify(configToStore));
    const n = params.length;
    // `config.oauth` is written ONLY by the MCP OAuth service. Any `oauth` in the incoming object is
    // ignored and the one stored in the DB AT THIS MOMENT is kept (a stale copy would restore an
    // already-rotated refresh token and make the provider revoke the session).
    setClauses.push(
      `config = CASE WHEN config ? 'oauth'
                     THEN ($${n}::jsonb - 'oauth') || jsonb_build_object('oauth', config->'oauth')
                     ELSE ($${n}::jsonb - 'oauth') END`
    );
  }
  if (data.isEnabled !== undefined) {
    params.push(data.isEnabled);
    setClauses.push(`is_enabled = $${params.length}`);
  }

  if (setClauses.length === 0) {
    const existing = await query<ToolRow>('SELECT * FROM agent_tools WHERE id = $1 AND agent_id = $2', [toolId, agentId]);
    return existing.rows[0] ? formatTool(existing.rows[0]) : undefined;
  }

  params.push(toolId, agentId);
  const result = await query<ToolRow>(
    `UPDATE agent_tools SET ${setClauses.join(', ')}, updated_at = NOW()
     WHERE id = $${params.length - 1} AND agent_id = $${params.length}
     RETURNING *`,
    params
  );
  return formatTool(result.rows[0]!);
}

export async function deleteTool(orgId: string, agentId: string, toolId: string) {
  await verifyAgentOwnership(orgId, agentId);
  // MCP OAuth tools: best-effort revocation of the provider session before the row (and its tokens)
  // disappears. Never throws. Worst case ~20 s: endpoint resolution (cached → no request; cold cache
  // or Redis down → up to 2 metadata GETs x 5 s, DNS included) + the revocation POST (10 s timeout).
  // Agent/account deletion: documented debt.
  await revokeToolOAuthBeforeDelete(toolId, agentId);
  await query('DELETE FROM agent_tools WHERE id = $1 AND agent_id = $2', [toolId, agentId]);
}

export async function duplicateAgent(orgId: string, agentId: string, plan: string) {
  const source = await getAgentById(orgId, agentId);

  const newAgent = await createAgent(orgId, plan, {
    name: `Copy of ${source.name}`,
    description: source.description ?? undefined,
    systemPrompt: source.systemPrompt,
    llmProvider: source.llmProvider,
    llmModel: source.llmModel,
    temperature: source.temperature,
    maxTokens: source.maxTokens,
    contextWindowMessages: source.contextWindowMessages,
    channels: source.channels as string[],
    messageBufferSeconds: source.messageBufferSeconds,
    variables: source.variables as unknown[],
  });

  // Copy tools from the source agent straight from the database: source.tools carries masked
  // credentials, and the stored (already encrypted) text must be copied as it is.
  const sourceTools = await query<ToolRow>(
    'SELECT * FROM agent_tools WHERE agent_id = $1 ORDER BY created_at ASC',
    [agentId]
  );
  for (const tool of sourceTools.rows) {
    // MCP OAuth sessions are NOT cloned: the refresh token rotates and reusing it from a second tool
    // would make the provider revoke the original session. The copy must be reconnected (disabled).
    const hasOAuth = typeof tool.config === 'object' && tool.config !== null && 'oauth' in tool.config;
    const { oauth: _omit, ...configWithoutOAuth } = (tool.config ?? {}) as Record<string, unknown>;
    void _omit;
    await query(
      `INSERT INTO agent_tools (agent_id, type, name, description, config, is_enabled, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,NOW(),NOW())`,
      [
        newAgent.id, tool.type, tool.name, tool.description,
        JSON.stringify(hasOAuth ? configWithoutOAuth : tool.config),
        hasOAuth ? false : tool.is_enabled,
      ]
    );
  }

  return newAgent;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

export async function verifyAgentOwnership(orgId: string, agentId: string) {
  const result = await query<{ id: string }>(
    'SELECT id FROM agents WHERE id = $1 AND organization_id = $2',
    [agentId, orgId]
  );
  if (!result.rows[0]) throw new AppError(404, 'Agent not found', 'AGENT_NOT_FOUND');
}

// ── Plan enforcement for tools ────────────────────────────────────────────────

export async function countToolsByType(agentId: string, type: string): Promise<number> {
  const result = await query<{ count: string }>(
    'SELECT COUNT(*) as count FROM agent_tools WHERE agent_id = $1 AND type = $2',
    [agentId, type]
  );
  return parseInt(result.rows[0]?.count ?? '0', 10);
}

// ── Knowledge Files ───────────────────────────────────────────────────────────

interface KnowledgeFileRow {
  id: string;
  agent_id: string;
  filename: string;
  file_type: string;
  source_url: string | null;
  file_path: string | null;
  file_size: number | null;
  status: string;
  error_message: string | null;
  chunk_count: number;
  last_processed_at: string | null;
  created_at: string;
  updated_at: string;
}

function formatKnowledgeFile(row: KnowledgeFileRow) {
  return {
    id: row.id,
    agentId: row.agent_id,
    filename: row.filename,
    fileType: row.file_type,
    sourceUrl: row.source_url,
    fileSize: row.file_size,
    status: row.status,
    errorMessage: row.error_message,
    chunkCount: row.chunk_count,
    lastProcessedAt: row.last_processed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function getKnowledgeFiles(orgId: string, agentId: string) {
  await verifyAgentOwnership(orgId, agentId);
  const result = await query<KnowledgeFileRow>(
    'SELECT * FROM knowledge_files WHERE agent_id = $1 ORDER BY created_at DESC',
    [agentId]
  );
  return result.rows.map(formatKnowledgeFile);
}

/** The stored file of one knowledge source (path and type), only for an agent of this organization. */
export async function getKnowledgeFileForText(orgId: string, agentId: string, fileId: string) {
  await verifyAgentOwnership(orgId, agentId);
  const result = await query<Pick<KnowledgeFileRow, 'file_type' | 'file_path'>>(
    'SELECT file_type, file_path FROM knowledge_files WHERE id = $1 AND agent_id = $2',
    [fileId, agentId]
  );
  const row = result.rows[0];
  if (!row) throw new AppError(404, 'File not found', 'FILE_NOT_FOUND');
  return row;
}

export async function createKnowledgeFile(
  orgId: string,
  agentId: string,
  data: { filename: string; fileType: string; filePath?: string; fileSize?: number }
) {
  await verifyAgentOwnership(orgId, agentId);
  const result = await query<KnowledgeFileRow>(
    `INSERT INTO knowledge_files (agent_id, filename, file_type, file_path, file_size, status, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,'processing',NOW(),NOW()) RETURNING *`,
    [agentId, data.filename, data.fileType, data.filePath ?? null, data.fileSize ?? null]
  );
  return formatKnowledgeFile(result.rows[0]!);
}

export async function createKnowledgeFileFromUrl(orgId: string, agentId: string, url: string) {
  await verifyAgentOwnership(orgId, agentId);
  // Extract filename from URL
  const urlObj = new URL(url);
  const filename = urlObj.pathname.split('/').pop() ?? 'web-page';
  const result = await query<KnowledgeFileRow>(
    `INSERT INTO knowledge_files (agent_id, filename, file_type, source_url, status, created_at, updated_at)
     VALUES ($1,$2,'web',$3,'processing',NOW(),NOW()) RETURNING *`,
    [agentId, filename || url, url]
  );
  return formatKnowledgeFile(result.rows[0]!);
}

export async function reprocessKnowledgeFile(orgId: string, agentId: string, fileId: string) {
  await verifyAgentOwnership(orgId, agentId);
  const result = await query<KnowledgeFileRow>(
    `UPDATE knowledge_files SET status = 'processing', error_message = NULL, updated_at = NOW()
     WHERE id = $1 AND agent_id = $2 RETURNING *`,
    [fileId, agentId]
  );
  if (!result.rows[0]) throw new AppError(404, 'Knowledge file not found', 'FILE_NOT_FOUND');
  return formatKnowledgeFile(result.rows[0]);
}

export async function deleteKnowledgeFile(orgId: string, agentId: string, fileId: string) {
  await verifyAgentOwnership(orgId, agentId);
  const existing = await query<{ file_path: string | null }>(
    'SELECT file_path FROM knowledge_files WHERE id = $1 AND agent_id = $2',
    [fileId, agentId]
  );
  await query('DELETE FROM knowledge_files WHERE id = $1 AND agent_id = $2', [fileId, agentId]);

  // Best effort: remove the uploaded document from disk unless another row still points to it.
  const filePath = existing.rows[0]?.file_path;
  if (filePath) {
    const stillUsed = await query('SELECT 1 FROM knowledge_files WHERE file_path = $1 LIMIT 1', [filePath]);
    if ((stillUsed.rowCount ?? 0) === 0) {
      await unlinkInside(filePath, path.join(process.cwd(), 'uploads', 'knowledge'));
    }
  }
}

// ── Preview agent ─────────────────────────────────────────────────────────────

export async function previewAgent(
  orgId: string,
  agentId: string,
  message: string,
  history: { role: string; content: string }[],
  draftSystemPrompt?: string
) {
  const agentResult = await query<AgentRow>(
    'SELECT * FROM agents WHERE id = $1 AND organization_id = $2',
    [agentId, orgId]
  );
  const agent = agentResult.rows[0];
  if (!agent) throw new AppError(404, 'Agent not found', 'AGENT_NOT_FOUND');

  const { chat } = await import('./llm.service');

  const systemPrompt = draftSystemPrompt ?? agent.system_prompt;
  const messages = [
    ...history.map((h) => ({ role: h.role as 'user' | 'assistant', content: h.content })),
    { role: 'user' as const, content: message },
  ];

  const m = resolveAgentLlmModel(agent.llm_provider, agent.llm_model);
  const response = await chat({
    provider: m.provider as 'openai' | 'anthropic' | 'openrouter',
    model: m.model,
    system: systemPrompt,
    messages,
    temperature: parseFloat(agent.temperature),
    maxTokens: Math.min(agent.max_tokens, 512), // limit preview to 512 tokens
  });

  return { message: response.content };
}

// ── Test tool ─────────────────────────────────────────────────────────────────

export async function testTool(
  orgId: string,
  agentId: string,
  toolId: string,
  params: Record<string, unknown>
) {
  await verifyAgentOwnership(orgId, agentId);
  const toolResult = await query<ToolRow>(
    'SELECT * FROM agent_tools WHERE id = $1 AND agent_id = $2',
    [toolId, agentId]
  );
  const tool = toolResult.rows[0];
  if (!tool) throw new AppError(404, 'Tool not found', 'TOOL_NOT_FOUND');
  if (tool.type !== 'custom_function') {
    throw new AppError(400, 'Only custom functions can be tested', 'INVALID_TOOL_TYPE');
  }

  // The config comes from the database (the request only carries the test params); credentials are decrypted here
  // and {{config.*}} placeholders are resolved with the agent's config values, as the production engine does
  const { schema, values } = await loadAgentConfigForDeepInject(agentId);
  const cfg = injectConfigVariablesDeep(
    revealCustomFunctionConfig(tool.config as Record<string, unknown>),
    schema,
    values
  );
  const endpointUrl = cfg['endpointUrl'] as string;
  // Method in upper case once, as the production engine does
  const httpMethod = ((cfg['httpMethod'] as string) ?? 'POST').toUpperCase();
  const headers = (cfg['headers'] as Record<string, string>) ?? {};
  const auth = cfg['auth'] as { type?: string; token?: string; headerName?: string; apiKey?: string; queryParam?: string } | undefined;
  const bodyTemplate = cfg['bodyTemplate'] as Record<string, unknown> | undefined;
  const timeoutMs = (cfg['timeoutMs'] as number) ?? 10000;

  if (!endpointUrl) throw new AppError(400, 'Tool has no endpoint URL configured', 'MISSING_CONFIG');

  // Build URL — substitute {{param}} path params first (mirrors
  // custom-function.service.ts so the Test button reflects production behavior)
  const substitutedUrl = replacePlaceholders(endpointUrl, params, 'endpoint_url') as string;

  // Same authentication function as the production engine
  const authed = applyCustomFunctionAuth({
    auth,
    headers: { 'Content-Type': 'application/json', ...headers },
    url: substitutedUrl,
  });
  const requestHeaders = authed.headers;

  // GET/HEAD: the test params travel as query parameters, as in production
  const url = appendArgumentsAsQuery(authed.url, params, httpMethod);

  const startTime = Date.now();

  try {
    const res = await safeFetch(url, {
      method: httpMethod,
      headers: requestHeaders,
      body: buildRequestBody(httpMethod, bodyTemplate, params),
      timeoutMs,
      maxBytes: 1024 * 1024,
    });

    const latencyMs = Date.now() - startTime;
    let responseData: unknown;
    const contentType = res.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      try {
        responseData = await res.json();
      } catch {
        responseData = await res.text();
      }
    } else {
      responseData = await res.text();
    }

    return { status: res.status, latencyMs, data: responseData };
  } catch (err: unknown) {
    const e = err as { name?: string; message?: string; code?: string };
    if (err instanceof UnsafeUrlError && err.code !== 'RESPONSE_TOO_LARGE') {
      throw new AppError(400, 'The endpoint URL is not allowed', 'URL_NOT_ALLOWED');
    }
    if (e.code === 'EUNSAFE_ADDRESS') {
      throw new AppError(400, 'The endpoint URL is not allowed', 'URL_NOT_ALLOWED');
    }
    if (err instanceof UnsafeUrlError) {
      throw new AppError(502, 'The endpoint response is too large', 'RESPONSE_TOO_LARGE');
    }
    if (e.name === 'AbortError') {
      throw new AppError(408, `Request timed out after ${timeoutMs}ms`, 'TIMEOUT');
    }
    throw new AppError(502, e.message ?? 'Request failed', 'REQUEST_FAILED');
  }
}
