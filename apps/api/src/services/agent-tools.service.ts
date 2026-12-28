/**
 * web-101: las herramientas del agente en un solo lugar. El worker de mensajes, la vista previa y el
 * seguimiento proactivo arman la lista con `buildAgentToolset` y la ejecutan con `executeAgentTool`.
 *
 * - `channel: 'preview'` conserva lo propio de la vista previa: sus descripciones, sin filtro de plan y sin
 *   mirar el canal. Lo que allí solo se simula (enviar archivos, botones, correos, derivar) se queda en su ruta.
 * - `book_appointment` se ejecuta con `bookAppointment` para el worker y la vista previa (web-105). Un conjunto
 *   `readOnly` (el seguimiento proactivo) no puede agendar: el ejecutor lo rechaza antes de llegar ahí.
 */
import {
  getMinimumPlanForTool,
  injectConfigVariablesDeep,
  LINK_BUTTON_TOOL_NAME,
  LINK_BUTTON_TOOL_TYPE,
  resolveHandoffConfig,
  type HandoffConfig,
  type PlanLimitValues,
} from '@gensmart/shared';
import { query } from '../config/database';
import { redis } from '../config/redis';
import { getIO } from '../config/websocket';
import type { ToolCall, ToolDefinition } from './llm.service';
import { isTeamOnlyValueIn } from './team-messages';
import { captureVariableToolDef, handleCaptureVariable, type AgentVariable } from './variable-capture.service';
import { executeCustomFunction } from './custom-function.service';
import { revealCustomFunctionConfig } from './secret-fields';
import { connectAndListTools, sanitizeName, type MCPToolAnnotations, type MCPToolInfo } from './mcp-client.service';
import * as mcpOAuth from './mcp-oauth.service';
import type { StoredOAuth } from './mcp-oauth.core';
import {
  buildDropiSalesContext,
  dropiSalesToolDefinitions,
  executeDropiSalesTool,
  isDropiSalesToolName,
  mcpToolExposure,
  requiresSelectedTools,
  type DropiSalesBinding,
} from './dropi-sales/tools';
import type { DropiSalesContext } from './dropi-sales/service';
import { pruneCatalogResult } from './prompt-assembly.service';
import { resolveAccessToken } from './whatsapp.service';
import { resolveAccessToken as resolveMessengerAccessToken } from './messenger.service';
import { resolveBotToken as resolveTelegramBotToken } from './telegram.service';
import { sendMediaToolDef, handleSendMedia, type SendMediaContext } from './send-media.service';
import { linkButtonToolDef, handleSendLinkButton } from './link-button.service';
import {
  requestHumanHandoffToolDef,
  handleHumanHandoff,
  resolveKnownCustomerName,
  type HumanHandoffContext,
} from './human-handoff.service';
import { addToCartWidgetToolDef, handleAddToCartWidget, ADD_TO_CART_TOOL_NAME } from './add-to-cart-widget.service';
import {
  removeFromCartWidgetToolDef,
  handleRemoveFromCartWidget,
  REMOVE_FROM_CART_TOOL_NAME,
} from './remove-from-cart-widget.service';
import { getCartWidgetToolDef, handleGetCartWidget, GET_CART_TOOL_NAME } from './get-cart-widget.service';
import {
  buildEmailNotificationToolDef,
  handleSendEmailNotification,
  type EmailNotificationToolConfig,
} from './send-email-notification.service';
import { getAvailableSlots, pickAllowedCalendarId, resolveCalendarIds } from './calendar.service';
import { bookAppointment } from './appointment-booking.service';
import { appointmentPlace } from '../utils/appointment-place';
import { cleanAppointmentService } from './appointment-reminder-text';
import { loadAgentConfigForDeepInject } from './agent-config.service';

/** Lista de herramientas de un servidor MCP en caché: 1 hora (solo definiciones, nunca los encabezados). */
const MCP_TOOLS_CACHE_TTL = 3600;

export interface AgentToolRow {
  id: string;
  type: string;
  name: string;
  description: string | null;
  config: Record<string, unknown>;
  is_enabled: boolean;
}

export interface McpToolMapping {
  serverUrl: string;
  serverName: string;
  originalToolName: string;
  transport: 'sse' | 'streamable-http';
  /** Decrypted user headers + auto-injected (X-Agent-ID, X-Session-ID, X-Webhook-Secret). */
  extraHeaders: Record<string, string>;
  /** Set for MCP OAuth tools: enables 401 refresh+retry and revocation handling. */
  oauth: mcpOAuth.McpOAuthContext | null;
  /** Lo que el servidor declara en `tools/list` (web-101: decide si es de solo consulta). */
  annotations?: MCPToolAnnotations;
}

export type PlanRestrictedToolType = 'custom_function' | 'mcp' | 'email_notification';

/** Datos de la conversación que necesita Dropi ventas; se piden solo si el agente la tiene conectada. */
export type DropiConversationInput = Omit<
  Parameters<typeof buildDropiSalesContext>[0],
  'binding' | 'execute' | 'agentId' | 'organizationId' | 'channel'
>;

/** Con qué se comprueba de quién es un pedido o una sesión, según el canal de la conversación. */
export function dropiIdentityOf(conv: {
  channel: string;
  contact_id: string | null;
  channel_metadata: Record<string, unknown> | null;
}): Pick<DropiConversationInput, 'contactId' | 'waFrom' | 'ipHash' | 'humanVerified'> {
  const waFrom = conv.channel === 'whatsapp' ? conv.channel_metadata?.['wa_from'] : undefined;
  // Web widget network (HMAC written by routes/widget.ts at session creation): order cap per network.
  const ipHash = conv.channel === 'web' ? conv.channel_metadata?.['ip_hash'] : undefined;
  // Web widget Turnstile (POST /api/widget/:agentId/session/:sessionId/verify): required to confirm orders.
  const humanVerifiedAt = conv.channel === 'web' ? conv.channel_metadata?.['human_verified_at'] : undefined;
  return {
    contactId: conv.contact_id,
    waFrom: typeof waFrom === 'string' ? waFrom : null,
    ipHash: typeof ipHash === 'string' ? ipHash : null,
    humanVerified: typeof humanVerifiedAt === 'string',
  };
}

export interface BuildAgentToolsetInput {
  agentId: string;
  organizationId: string;
  /** Conversación (o sesión de la vista previa): va como X-Session-ID a los servidores MCP. */
  conversationId: string;
  /** Canal de la conversación, o 'preview'. */
  channel: string;
  /** Null: sin filtro de plan (vista previa). */
  planLimits: PlanLimitValues | null;
  plan: string;
  /** Filas activas de `agent_tools`, en orden. */
  rows: AgentToolRow[];
  variables: AgentVariable[];
  handoffConfig: HandoffConfig;
  dropiInput: () => Promise<DropiConversationInput>;
  logPrefix: string;
}

export interface SchedulingInfo {
  /** Fecha con el día, sin hora: estable durante el día. */
  todayDate: string;
  todayDay: string;
  currentYear: number;
  /** Solo si el agente usa más de un calendario: el modelo elige con `calendar_id`. */
  calendars: Array<{ id: string; name: string }> | null;
}

export interface AgentToolset {
  channel: string;
  tools: ToolDefinition[];
  mcpToolMap: Record<string, McpToolMapping>;
  dropiSales: DropiSalesContext | null;
  agentTools: AgentToolRow[];
  variables: AgentVariable[];
  /** Tipos de herramienta que el agente tiene pero su plan no permite. */
  restrictedToolTypes: PlanRestrictedToolType[];
  /** Datos para las instrucciones de agenda del prompt (null sin agenda). */
  scheduling: SchedulingInfo | null;
  /** Se ofreció `request_human_handoff`: el prompt lleva su bloque. */
  handoffOffered: boolean;
  /** web-101: conjunto recortado por `readOnlyFollowupTools`; el ejecutor rechaza lo que no esté en `tools`. */
  readOnly?: true;
}

const PLAN_LIMIT_OF_TOOL: Record<PlanRestrictedToolType, 'customFunctions' | 'mcpServers' | 'emailNotificationTools'> = {
  custom_function: 'customFunctions',
  mcp: 'mcpServers',
  email_notification: 'emailNotificationTools',
};

const isRestrictable = (type: string): type is PlanRestrictedToolType => Object.hasOwn(PLAN_LIMIT_OF_TOOL, type);

/** Una herramienta activada con un plan mayor sigue guardada tras bajar de plan: aquí solo se deja de ofrecer. */
export function filterToolsByPlan(
  rows: AgentToolRow[],
  planLimits: PlanLimitValues
): { allowed: AgentToolRow[]; restricted: PlanRestrictedToolType[] } {
  const restricted = new Set<PlanRestrictedToolType>();
  const allowed = rows.filter((tool) => {
    if (!isRestrictable(tool.type) || (planLimits[PLAN_LIMIT_OF_TOOL[tool.type]] ?? 0) !== 0) return true;
    restricted.add(tool.type);
    return false;
  });
  return { allowed, restricted: [...restricted] };
}

/** Aviso en vivo al panel de que el plan no permite una herramienta que el agente tiene activa. */
export function emitRestrictedTools(toolset: AgentToolset, ids: { conversationId: string; agentId: string; organizationId: string }): void {
  for (const toolType of toolset.restrictedToolTypes) {
    try {
      getIO().to(`org:${ids.organizationId}`).emit('tool:restricted', {
        conversationId: ids.conversationId,
        agentId: ids.agentId,
        toolType,
        requiredPlan: getMinimumPlanForTool(toolType),
      });
    } catch {
      // WebSocket might not be initialized in test
    }
  }
}

const functionNameOf = (name: string): string => name.replace(/\s+/g, '_').toLowerCase();

function customFunctionParameters(config: Record<string, unknown>): Record<string, unknown> {
  // Frontend stores params as array: [{name, type, required}, ...]
  // LLM needs JSON Schema: {type:'object', properties:{...}, required:[...]}
  const rawParams = config['parameters'] ?? config['params'];

  if (Array.isArray(rawParams)) {
    const properties: Record<string, { type: string; description: string }> = {};
    const required: string[] = [];
    for (const p of rawParams as Array<{ name: string; type: string; required?: boolean; description?: string }>) {
      if (!p.name) continue;
      properties[p.name] = {
        type: p.type || 'string',
        description: p.description || p.name,
      };
      if (p.required) required.push(p.name);
    }
    return { type: 'object', properties, required };
  }
  if (rawParams && typeof rawParams === 'object' && (rawParams as Record<string, unknown>)['type'] === 'object') {
    return rawParams as Record<string, unknown>;
  }
  return { type: 'object', properties: {}, required: [] };
}

interface AgentCalendar {
  id: string;
  name: string;
  service_label: string | null;
  location: string | null;
}

/** web-105: el argumento `service`, con lo que se agenda en cada calendario como valor por defecto. */
function serviceParameter(calendars: AgentCalendar[]): { type: 'string'; description: string } {
  const labels = calendars.flatMap((c) => {
    const label = cleanAppointmentService(c.service_label);
    return label ? [{ id: c.id, label: label.replace(/"/g, "'") }] : [];
  });
  const byDefault =
    labels.length === 0
      ? ''
      : calendars.length === 1
        ? ` Default when omitted: "${labels[0]!.label}".`
        : ` Default when omitted, by calendar_id: ${labels.map((l) => `${l.id} = "${l.label}"`).join('; ')}.`;
  return {
    type: 'string',
    description: `What the appointment is for, in a few words and in the customer's language (for example: "valoración", "limpieza dental", "asesoría de marketing"). Use it if the customer said it or it can be inferred from the conversation; otherwise omit it.${byDefault}`,
  };
}

const NO_PLACE = 'do not promise to send a link or an address';

/** web-105: dónde es la cita. Sin dirección ni enlace en el calendario, el agente no puede prometerlos. */
function placeNote(calendars: AgentCalendar[]): string {
  const places = calendars.map((c) => {
    const place = appointmentPlace(c.location);
    return { id: c.id, text: place && (place.kind === 'link' ? place.url : place.text.replace(/"/g, "'")) };
  });
  if (!places.some((p) => p.text)) return ` The calendar has no address or link: ${NO_PLACE}.`;
  if (places.length === 1) return ` Where the appointment takes place: "${places[0]!.text}". You can tell the customer when confirming it.`;
  return ` Where the appointment takes place, by calendar_id (you can tell the customer when confirming it): ${places
    .map((p) => `${p.id} = ${p.text ? `"${p.text}"` : `no address or link, ${NO_PLACE}`}`)
    .join('; ')}.`;
}

function schedulingToolDefs(calendarIds: string[], calendars: AgentCalendar[], preview: boolean): ToolDefinition[] {
  const multi = calendarIds.length > 1;
  const calendarId = (action: 'check availability' | 'book') =>
    multi
      ? {
          calendar_id: {
            type: 'string',
            description: `ID of the specific calendar to ${action} on. ${preview ? 'You MUST determine' : 'Determine'} the correct calendar based on the conversation context and your instructions.`,
          },
        }
      : {};
  const service = { service: serviceParameter(calendars) };
  return [
    {
      name: 'check_availability',
      description: preview
        ? 'Check available appointment slots for a given date. Use when the user wants to schedule or book an appointment.'
        : 'Check available appointment slots for a given date',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'Date to check availability (YYYY-MM-DD)' },
          ...service,
          ...calendarId('check availability'),
        },
        required: multi ? ['date', 'calendar_id'] : ['date'],
      },
    },
    {
      name: 'book_appointment',
      description: `${
        preview ? 'Book an appointment at a specific date and time. Use after the user confirms a slot.' : 'Book an appointment for the user.'
      }${placeNote(calendars)}`,
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'Appointment date (YYYY-MM-DD)' },
          time: { type: 'string', description: preview ? 'Appointment start time (HH:MM)' : 'Appointment time (HH:MM)' },
          ...service,
          name: { type: 'string', description: preview ? 'Name of the person booking' : 'Customer name' },
          ...(preview
            ? {}
            : {
                phone: { type: 'string', description: 'Customer phone number' },
                customer_language: {
                  type: 'string',
                  enum: ['es', 'en'],
                  description:
                    'Language the customer is writing in: "es" (Spanish) or "en" (English). Used for the confirmation email sent to the customer.',
                },
              }),
          ...calendarId('book'),
        },
        required: multi ? ['date', 'time', 'calendar_id'] : ['date', 'time'],
      },
    },
  ];
}

/** Calendarios que la herramienta de agenda del agente permite usar. */
export function allowedCalendarIdsOf(agentTools: AgentToolRow[]): string[] {
  const scheduling = agentTools.find((t) => t.type === 'scheduling');
  return scheduling ? resolveCalendarIds(scheduling.config) : [];
}

/** Nombre e id de los calendarios del agente (solo los de su organización). */
async function agentCalendars(calendarIds: string[], organizationId: string): Promise<AgentCalendar[]> {
  if (calendarIds.length === 0) return [];
  // Orden fijo: van en las definiciones de las herramientas, que se guardan en la caché del modelo
  const res = await query<AgentCalendar>(
    'SELECT id, name, service_label, location FROM calendars WHERE id = ANY($1::uuid[]) AND organization_id = $2 ORDER BY created_at, id',
    [calendarIds, organizationId]
  );
  return res.rows;
}

function buildSchedulingInfo(agentTools: AgentToolRow[], calendars: AgentCalendar[]): SchedulingInfo | null {
  if (!agentTools.some((t) => t.type === 'scheduling')) return null;
  const now = new Date();
  const calendarIds = allowedCalendarIdsOf(agentTools);
  return {
    todayDate: now.toISOString().slice(0, 10),
    todayDay: now.toLocaleDateString('en-US', { weekday: 'long' }),
    currentYear: now.getFullYear(),
    calendars: calendarIds.length > 1 ? calendars.map(({ id, name }) => ({ id, name })) : null,
  };
}

interface McpToolConfig {
  server_url?: string;
  serverUrl?: string;
  name?: string;
  serverName?: string;
  transport?: string;
  selected_tools?: string[];
  headers?: Array<{ key: string; value_encrypted: string }>;
  webhookSecret_encrypted?: string;
  providerId?: string;
  oauth?: Partial<StoredOAuth>;
}

/** Definiciones de un servidor MCP, con caché en Redis (`mcp:tools:{id de la herramienta}`). */
async function loadMcpToolDefs(
  toolId: string,
  serverUrl: string,
  transport: 'sse' | 'streamable-http',
  headers: Record<string, string>
): Promise<MCPToolInfo[]> {
  const cacheKey = `mcp:tools:${toolId}`;
  const cached = await redis.get(cacheKey).catch(() => null);
  if (cached) {
    try {
      const defs = JSON.parse(cached) as MCPToolInfo[] | null;
      if (defs) return defs;
    } catch {
      // caché ilegible: se vuelve a pedir
    }
  }
  const fetched = await connectAndListTools(serverUrl, transport, headers);
  await redis.setex(cacheKey, MCP_TOOLS_CACHE_TTL, JSON.stringify(fetched)).catch(() => {});
  return fetched;
}

/** Las herramientas activas del agente, en el mismo orden que usan el worker y la vista previa. */
export async function loadAgentToolRows(agentId: string): Promise<AgentToolRow[]> {
  const res = await query<AgentToolRow>(
    'SELECT id, type, name, description, config, is_enabled FROM agent_tools WHERE agent_id = $1 AND is_enabled = true ORDER BY created_at, id',
    [agentId]
  );
  return res.rows;
}

/** Las herramientas que se ofrecen al modelo en una respuesta, y lo que hace falta para ejecutarlas. */
export async function buildAgentToolset(input: BuildAgentToolsetInput): Promise<AgentToolset> {
  const { agentId, organizationId, channel, variables, handoffConfig, logPrefix } = input;
  const preview = channel === 'preview';
  const { allowed: agentTools, restricted } = input.planLimits
    ? filterToolsByPlan(input.rows, input.planLimits)
    : { allowed: input.rows, restricted: [] };
  for (const toolType of restricted) {
    console.log(`${logPrefix} Tool type '${toolType}' not allowed on plan '${input.plan}' for org ${organizationId} — filtering out`);
  }
  const tools: ToolDefinition[] = [];
  const calendars = await agentCalendars(allowedCalendarIdsOf(agentTools), organizationId);

  // Internal: capture_variable (always included if there are variables)
  if (variables.length > 0) tools.push(captureVariableToolDef);

  // send_media native tool — available on WhatsApp, Messenger, Telegram and Web
  if (preview || channel === 'whatsapp' || channel === 'web' || channel === 'facebook' || channel === 'telegram') {
    tools.push(sendMediaToolDef);
  }

  // web-78: "Botón con enlace" — el dueño la activa en Herramientas (WhatsApp y web)
  if ((preview || channel === 'whatsapp' || channel === 'web') && agentTools.some((t) => t.type === LINK_BUTTON_TOOL_TYPE)) {
    tools.push(linkButtonToolDef);
  }

  // request_human_handoff native tool — needs a configured contact and a paid plan
  const handoffOffered =
    (preview || channel === 'whatsapp' || channel === 'web' || channel === 'facebook') &&
    handoffConfig.enabled &&
    handoffConfig.contacts.length > 0 &&
    input.plan !== 'solo';
  if (handoffOffered) tools.push(requestHumanHandoffToolDef);

  // add_to_cart_widget / remove_from_cart_widget: SOLO los puede ejecutar el widget storefront de Tiendanube (nube.send("cart:add")
  // corre en el Web Worker de NubeSDK). El canal 'web' es genérico (lo reusa cualquier widget de GenSmart:
  // WooCommerce, Mastershop, etc.), así que además exigimos que ESTE agente tenga la tool MCP de Tiendanube activa.
  if (channel === 'web' && agentTools.some((t) => t.type === 'mcp' && t.config?.['providerId'] === 'tiendanube')) {
    tools.push(addToCartWidgetToolDef, removeFromCartWidgetToolDef, getCartWidgetToolDef);
  }

  for (const tool of agentTools) {
    if (tool.type === 'custom_function') {
      tools.push({
        name: functionNameOf(tool.name),
        description: tool.description ?? tool.name,
        parameters: customFunctionParameters(tool.config),
      });
    }
    if (tool.type === 'scheduling') tools.push(...schedulingToolDefs(resolveCalendarIds(tool.config), calendars, preview));
    if (tool.type === 'email_notification') {
      tools.push(buildEmailNotificationToolDef(tool.name, tool.description ?? tool.name, tool.config as unknown as EmailNotificationToolConfig));
    }
  }

  // MCP tools — definitions with Redis cache
  const mcpToolMap: Record<string, McpToolMapping> = {};
  // Dropi with a valid OAuth connection: sales tools instead of the raw Dropi tools (services/dropi-sales).
  let dropiBinding: DropiSalesBinding | null = null;
  for (const tool of agentTools) {
    if (tool.type !== 'mcp') continue;
    const cfg = tool.config as McpToolConfig;
    const serverUrl = cfg.server_url ?? cfg.serverUrl ?? '';
    const serverName = cfg.name ?? cfg.serverName ?? 'mcp';
    const selectedTools = cfg.selected_tools ?? [];
    const transport = cfg.transport === 'streamable-http' ? 'streamable-http' : 'sse';
    if (!serverUrl || (selectedTools.length === 0 && requiresSelectedTools(cfg))) continue;

    // Effective headers in 3 layers (left → right wins): profile auto-injected → user → system
    // (X-Agent-ID, X-Session-ID, X-Webhook-Secret), plus the MCP OAuth Bearer as the FINAL layer.
    // See docs/INTEGRATION.md §3 + MCP-INT-2 design.
    let built: mcpOAuth.BuiltMcpHeaders;
    try {
      built = await mcpOAuth.buildMcpToolHeaders({ logPrefix, toolId: tool.id, agentId, sessionId: input.conversationId, serverUrl, cfg });
    } catch (err) {
      // Graceful degradation (e.g. transient OAuth refresh failure): skip this MCP, keep the rest.
      console.error(`${logPrefix} Failed to build MCP headers for tool ${tool.id}:`, (err as Error).message);
      continue;
    }
    if (built.needsReconnect) continue;

    // Dropi: never the raw tools; the sales tools when the OAuth connection is valid.
    const exposure = mcpToolExposure(cfg, built);
    if (exposure !== 'raw') {
      if (exposure === 'dropi_sales' && built.oauth && !dropiBinding) {
        dropiBinding = { toolId: tool.id, serverUrl, transport, headers: built.headers, oauth: built.oauth };
        tools.push(...dropiSalesToolDefinitions);
      }
      continue;
    }

    try {
      const prefix = `mcp_${sanitizeName(serverName)}_`;
      for (const def of await loadMcpToolDefs(tool.id, serverUrl, transport, built.headers)) {
        if (!selectedTools.includes(def.name)) continue;
        const name = `${prefix}${sanitizeName(def.name)}`;
        tools.push({ name, description: `[MCP:${serverName}] ${def.description}`, parameters: def.inputSchema });
        mcpToolMap[name] = {
          serverUrl,
          serverName,
          originalToolName: def.name,
          transport,
          extraHeaders: built.headers,
          oauth: built.oauth,
          ...(def.annotations ? { annotations: def.annotations } : {}),
        };
      }
    } catch (err) {
      // Graceful degradation: log but continue without MCP tools
      console.error(`${logPrefix} Failed to load MCP tools for tool ${tool.id}:`, (err as Error).message);
    }
  }

  const dropiSales = dropiBinding
    ? buildDropiSalesContext({
        ...(await input.dropiInput()),
        binding: dropiBinding,
        execute: mcpOAuth.executeMCPToolWithOAuth,
        agentId,
        organizationId,
        channel,
      })
    : null;

  return {
    channel,
    tools,
    mcpToolMap,
    dropiSales,
    agentTools,
    variables,
    restrictedToolTypes: restricted,
    scheduling: buildSchedulingInfo(agentTools, calendars),
    handoffOffered,
  };
}

// ── Ejecución ────────────────────────────────────────────────────────────────

export interface AgentToolContext {
  conversationId: string;
  organizationId: string;
  agentId: string;
  logPrefix: string;
  /** web-106: lo que el cliente acaba de escribir (aún sin guardar cuando corren las herramientas). */
  customerText?: string;
}

export interface AgentToolOutcome {
  /** Lo que lee el modelo. */
  content: string;
  /** La herramienta respondió con un error o no estaba disponible. */
  isError: boolean;
  /** Respuesta del servidor MCP sin recortar. */
  raw?: string;
  /** Horarios libres (HH:MM en la zona del calendario) de `check_availability`. */
  slots?: string[];
}

const ok = (content: string): AgentToolOutcome => ({ content, isError: false });
const failed = (content: string): AgentToolOutcome => ({ content, isError: true });

async function checkAvailability(args: Record<string, unknown>, toolset: AgentToolset, organizationId: string): Promise<AgentToolOutcome> {
  const preview = toolset.channel === 'preview';
  const date = String(args['date'] ?? '');
  if (!date && !preview) return failed('Please provide a date in YYYY-MM-DD format.');

  // Multi-calendar: the model may only use the calendars configured on the scheduling tool
  const allowed = allowedCalendarIdsOf(toolset.agentTools);
  const choice = pickAllowedCalendarId(String(args['calendar_id'] ?? ''), allowed);
  if (!choice.ok) {
    return failed(
      choice.reason === 'none'
        ? 'No calendar configured for this agent.'
        : `The calendar_id provided is not valid for this agent. Valid calendar_id values: ${allowed.join(', ')}.`
    );
  }
  if (!date) return failed('No calendar configured for this agent.');

  try {
    const slots = (await getAvailableSlots(organizationId, choice.calendarId, date)).map((s) => s.start);
    if (slots.length === 0) {
      return {
        ...ok(
          preview
            ? `No available slots for ${date}. Please try another date.`
            : `No available slots found for ${date}. Please try a different date.`
        ),
        slots,
      };
    }
    return { ...ok(`Available slots for ${date}: ${slots.join(', ')}. Which time works best${preview ? '' : ' for you'}?`), slots };
  } catch {
    return failed(preview ? `Could not check availability for ${date}.` : `Could not check availability for ${date}. Please try again.`);
  }
}

/**
 * Ejecuta una herramienta del agente. Con un conjunto `readOnly`, lo que no esté en su lista se rechaza aquí, lo pida quien lo pida.
 */
export async function executeAgentToolDetailed(toolCall: ToolCall, toolset: AgentToolset, ctx: AgentToolContext): Promise<AgentToolOutcome> {
  const { name, arguments: args } = toolCall;
  if (toolset.readOnly && !toolset.tools.some((t) => t.name === name)) return failed(`Tool ${name} is not available.`);

  // Dropi sales tools: prices, carrier, confirmation and order ownership are enforced server side.
  if (toolset.dropiSales && isDropiSalesToolName(name)) {
    const content = await executeDropiSalesTool(name, args, toolset.dropiSales);
    return { content, isError: /^\s*\{\s*"error"\s*:/.test(content) };
  }

  // MCP tools (prefixed with mcp_)
  const mcp = name.startsWith('mcp_') ? toolset.mcpToolMap[name] : undefined;
  if (mcp) {
    try {
      const result = await mcpOAuth.executeMCPToolWithOAuth(mcp.serverUrl, mcp.originalToolName, args, mcp.transport, mcp.extraHeaders, mcp.oauth);
      // web-76c: catálogos (Tiendanube, WooCommerce, Venndelo…): sin metadatos ni HTML que el agente no usa
      return { content: pruneCatalogResult(result.content), isError: result.isError, raw: result.content };
    } catch (err) {
      if (toolset.channel !== 'preview') throw err;
      return failed(`MCP tool execution failed: ${(err as Error).message}`);
    }
  }

  if (name === 'check_availability') return checkAvailability(args, toolset, ctx.organizationId);
  if (toolset.readOnly) return failed(`Tool ${name} is not available.`);
  return ok(await executeActionTool(toolCall, toolset, ctx));
}

export async function executeAgentTool(toolCall: ToolCall, toolset: AgentToolset, ctx: AgentToolContext): Promise<string> {
  return (await executeAgentToolDetailed(toolCall, toolset, ctx)).content;
}

/** Las que guardan, envían o llaman a un tercero sin garantía de solo lectura. Nunca con un conjunto `readOnly`. */
async function executeActionTool(toolCall: ToolCall, toolset: AgentToolset, ctx: AgentToolContext): Promise<string> {
  const { name, arguments: args } = toolCall;
  const { agentTools, variables } = toolset;
  const { conversationId, organizationId, agentId } = ctx;

  // Internal tool: capture_variable
  if (name === 'capture_variable') {
    const varName = String(args['variable_name'] ?? '');
    const varValue = String(args['variable_value'] ?? '');
    try {
      const io = getIO();
      const result = await handleCaptureVariable(conversationId, varName, varValue, variables, io, ctx.customerText);
      return result.message;
    } catch {
      const result = await handleCaptureVariable(conversationId, varName, varValue, variables, undefined, ctx.customerText);
      return result.message;
    }
  }

  if (name === 'book_appointment') {
    return bookAppointment({
      organizationId,
      agentId,
      // La sesión de la vista previa no es una conversación
      conversationId: toolset.channel === 'preview' ? null : conversationId,
      calendarIds: allowedCalendarIdsOf(agentTools),
      args,
    });
  }

  // Internal tool: get_cart_widget (lectura del carrito real; espera el estado desde el widget)
  if (name === GET_CART_TOOL_NAME) {
    const result = await handleGetCartWidget({ conversationId, agentId, organizationId });
    return result.message;
  }

  // Internal tool: remove_from_cart_widget (mismo mecanismo que add_to_cart_widget)
  if (name === REMOVE_FROM_CART_TOOL_NAME) {
    const result = await handleRemoveFromCartWidget(args, { conversationId, agentId, organizationId });
    return result.message;
  }

  // Internal tool: add_to_cart_widget (espera el resultado real desde el widget, hasta ~15s)
  if (name === ADD_TO_CART_TOOL_NAME) {
    const result = await handleAddToCartWidget(args, { conversationId, agentId, organizationId });
    return result.message;
  }

  // Internal tool: send_media
  if (name === 'send_media') {
    // Single query to get all context needed
    const ctxRes = await query<{
      channel: string;
      agent_id: string;
      contact_phone: string | null;
      waba_config: Record<string, unknown> | null;
      contact_psid: string | null;
      fb_config: Record<string, unknown> | null;
      contact_telegram_chat_id: string | null;
      tg_config: Record<string, unknown> | null;
    }>(
      `SELECT
         c.channel,
         c.agent_id,
         co.phone AS contact_phone,
         a.whatsapp_config AS waba_config,
         co.facebook_psid AS contact_psid,
         a.facebook_config AS fb_config,
         co.telegram_chat_id AS contact_telegram_chat_id,
         a.telegram_config AS tg_config
       FROM conversations c
       JOIN agents a ON a.id = c.agent_id
       LEFT JOIN contacts co ON co.id = c.contact_id
       WHERE c.id = $1 AND c.organization_id = $2`,
      [conversationId, organizationId]
    );

    const row = ctxRes.rows[0];
    if (!row) return 'Error: conversation not found';

    const mediaContext: SendMediaContext = {
      conversationId,
      agentId: row.agent_id,
      organizationId,
      channel: row.channel as 'whatsapp' | 'web' | 'facebook' | 'telegram',
    };

    if (
      row.channel === 'whatsapp' &&
      row.waba_config?.connected &&
      row.waba_config?.phone_number_id &&
      row.contact_phone
    ) {
      mediaContext.accessToken = await resolveAccessToken(row.waba_config);
      mediaContext.phoneNumberId = String(row.waba_config.phone_number_id);
      mediaContext.contactPhone = row.contact_phone;
    } else if (
      row.channel === 'facebook' &&
      row.fb_config?.connected &&
      row.fb_config?.page_id &&
      row.contact_psid
    ) {
      mediaContext.pageAccessToken = resolveMessengerAccessToken(row.fb_config);
      mediaContext.recipientPsid = row.contact_psid;
    } else if (
      row.channel === 'telegram' &&
      row.tg_config?.connected &&
      row.tg_config?.bot_id &&
      row.contact_telegram_chat_id
    ) {
      mediaContext.telegramBotToken = resolveTelegramBotToken(row.tg_config);
      mediaContext.telegramChatId = row.contact_telegram_chat_id;
    }

    const result = await handleSendMedia(args, mediaContext);
    return result.message;
  }

  // Internal tool: send_link_button (web-78). La lista permitida sale de la herramienta del agente.
  if (name === LINK_BUTTON_TOOL_NAME) {
    const tool = agentTools.find((t) => t.type === LINK_BUTTON_TOOL_TYPE && t.is_enabled);
    if (!tool) return 'Error: buttons are not enabled for this agent. Answer normally, without a button.';
    const ctxRes = await query<{
      channel: string;
      contact_phone: string | null;
      waba_config: Record<string, unknown> | null;
    }>(
      `SELECT c.channel, co.phone AS contact_phone, a.whatsapp_config AS waba_config
       FROM conversations c
       JOIN agents a ON a.id = c.agent_id
       LEFT JOIN contacts co ON co.id = c.contact_id
       WHERE c.id = $1 AND c.organization_id = $2`,
      [conversationId, organizationId]
    );
    const row = ctxRes.rows[0];
    if (!row) return 'Error: conversation not found';
    const linkContext: Parameters<typeof handleSendLinkButton>[1] = {
      conversationId,
      organizationId,
      channel: row.channel,
      config: tool.config,
    };
    if (row.channel === 'whatsapp' && row.waba_config?.connected && row.waba_config?.phone_number_id && row.contact_phone) {
      linkContext.accessToken = await resolveAccessToken(row.waba_config);
      linkContext.phoneNumberId = String(row.waba_config.phone_number_id);
      linkContext.contactPhone = row.contact_phone;
    }
    const result = await handleSendLinkButton(args, linkContext);
    return result.message;
  }

  // Internal tool: request_human_handoff
  if (name === 'request_human_handoff') {
    const ctxRes = await query<{
      channel: string;
      contact_phone: string | null;
      waba_config: Record<string, unknown> | null;
      contact_psid: string | null;
      fb_config: Record<string, unknown> | null;
      handoff_config: unknown;
      contact_name: string | null;
      captured_variables: Record<string, unknown> | null;
    }>(
      `SELECT
         c.channel,
         co.phone AS contact_phone,
         a.whatsapp_config AS waba_config,
         co.facebook_psid AS contact_psid,
         a.facebook_config AS fb_config,
         a.handoff_config,
         co.name AS contact_name,
         c.captured_variables
       FROM conversations c
       JOIN agents a ON a.id = c.agent_id
       LEFT JOIN contacts co ON co.id = c.contact_id
       WHERE c.id = $1 AND c.organization_id = $2`,
      [conversationId, organizationId]
    );
    const row = ctxRes.rows[0];
    if (!row) return 'Error: conversation not found';

    const handoffContext: HumanHandoffContext = {
      conversationId,
      agentId,
      organizationId,
      channel: row.channel as 'whatsapp' | 'web' | 'facebook',
      handoffConfig: resolveHandoffConfig(row.handoff_config),
      knownCustomerName: resolveKnownCustomerName(row.contact_name, row.captured_variables),
    };

    if (
      row.channel === 'whatsapp' &&
      row.waba_config?.connected &&
      row.waba_config?.phone_number_id &&
      row.contact_phone
    ) {
      handoffContext.accessToken = await resolveAccessToken(row.waba_config);
      handoffContext.phoneNumberId = String(row.waba_config.phone_number_id);
      handoffContext.contactPhone = row.contact_phone;
    } else if (
      row.channel === 'facebook' &&
      row.fb_config?.connected &&
      row.fb_config?.page_id &&
      row.contact_psid
    ) {
      handoffContext.pageAccessToken = resolveMessengerAccessToken(row.fb_config);
      handoffContext.recipientPsid = row.contact_psid;
    }

    // web-106: el nombre de quien atendió desde el equipo no es el del cliente
    const declared = typeof args['customer_name'] === 'string' ? args['customer_name'] : '';
    const teamName = !!declared && (await isTeamOnlyValueIn(conversationId, 'name', declared, ctx.customerText));
    const result = await handleHumanHandoff(teamName ? { ...args, customer_name: undefined } : args, handoffContext);
    return result.message;
  }

  // Internal tool: email_notification (per-tool-instance config)
  const emailNotifTool = agentTools.find(
    (t) =>
      t.type === 'email_notification' &&
      t.name.replace(/\s+/g, '_').toLowerCase() === name
  );

  if (emailNotifTool) {
    const result = await handleSendEmailNotification(args, {
      conversationId,
      agentId,
      organizationId,
      toolId: emailNotifTool.id,
      toolName: emailNotifTool.name,
      config: emailNotifTool.config as unknown as EmailNotificationToolConfig,
    });
    return result.message;
  }

  // Custom function tools
  const toolDef = agentTools.find(
    (t) => t.type === 'custom_function' && t.name.replace(/\s+/g, '_').toLowerCase() === name
  );

  if (toolDef) {
    const run = async (): Promise<string> => {
      const { schema, values } = await loadAgentConfigForDeepInject(agentId);
      const resolvedConfig = injectConfigVariablesDeep(revealCustomFunctionConfig(toolDef.config), schema, values);
      console.log(`${ctx.logPrefix} Custom function "${name}" — config resolved (placeholders substituted)`);
      return executeCustomFunction(resolvedConfig as unknown as Parameters<typeof executeCustomFunction>[0], args);
    };
    // Vista previa: el error sube tal cual (lo redacta el bucle de herramientas), como antes de web-101.
    if (toolset.channel === 'preview') return run();
    try {
      return await run();
    } catch (err) {
      console.error(`${ctx.logPrefix} Custom function "${name}" failed:`, (err as Error).message);
      return `Error executing ${name}: ${(err as Error).message}`;
    }
  }

  return toolset.channel === 'preview' ? `Unknown tool: ${name}` : `Tool ${name} is not available.`;
}
