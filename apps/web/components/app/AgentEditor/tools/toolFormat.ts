/**
 * Herramientas del agente (web-51): tipos, el formulario por tipo (de la herramienta guardada y de vuelta a
 * su `config`), los límites del plan y las líneas de resumen de la lista. Sin React: se prueba solo.
 */
import { PLAN_LIMITS } from '@gensmart/shared';
import type { PlanKey } from '../editorFormat';

// `rag` existe en la base pero no hace nada (el agente usa sus fuentes siempre); `web_scraping` es viejo:
// no se crea, pero se puede editar.
export type ToolType = 'scheduling' | 'rag' | 'web_scraping' | 'custom_function' | 'mcp' | 'email_notification';
export type CreatableType = 'scheduling' | 'custom_function' | 'mcp' | 'email_notification';
export const CREATABLE_TYPES: readonly CreatableType[] = ['scheduling', 'custom_function', 'mcp', 'email_notification'];

/**
 * El catálogo de Agregar herramienta (web-51c): los tipos que se crean y «Base de conocimiento», que no crea
 * ninguna herramienta (abre el gestor de fuentes del agente; las fuentes se guardan al subirlas).
 */
export type CatalogItem = CreatableType | 'knowledge';
export const CATALOG_ITEMS: readonly CatalogItem[] = ['scheduling', 'knowledge', 'custom_function', 'mcp', 'email_notification'];

/** Si elegir el ítem lleva a un formulario que se guarda con POST /tools. */
export function catalogCreatesTool(item: CatalogItem): item is CreatableType {
  return item !== 'knowledge';
}

export interface AgentTool {
  id: string;
  type: ToolType;
  name: string;
  description?: string | null;
  config: Record<string, unknown>;
  isEnabled: boolean;
}

/** Lo que el servidor devuelve en lugar de una credencial guardada (services/secret-fields.ts). */
export const SECRET_MASK = '••••••••';
/** Mismo valor que MCP_HEADER_PRESERVE_PLACEHOLDER de la API: «conservar el encabezado cifrado». */
export const MCP_HEADER_PRESERVE = '••••••••';

export type AuthType = 'none' | 'bearer' | 'api_key_header' | 'api_key_query';
export type ParamType = 'string' | 'number' | 'boolean';

export interface ToolParam {
  name: string;
  type: string;
  required: boolean;
}

export interface EmailParam extends ToolParam {
  description: string;
}

export interface KeyValue {
  key: string;
  value: string;
}

export interface ToolForm {
  type: ToolType;
  name: string;
  description: string;
  // scheduling
  schedulingType: string;
  timezone: string;
  calendarIds: string[];
  // custom_function
  endpointUrl: string;
  httpMethod: string;
  params: ToolParam[];
  headers: KeyValue[];
  authType: AuthType;
  /** Lo que se escribe; vacío al editar = se conserva la guardada (`authSecretStored`). */
  authSecret: string;
  authSecretStored: boolean;
  authHeaderName: string;
  authQueryParam: string;
  bodyTemplate: string;
  responsePath: string;
  responseFormat: string;
  timeoutSeconds: number;
  // mcp
  mcpServerUrl: string;
  mcpServerName: string;
  mcpTransport: 'sse' | 'streamable-http';
  mcpSelectedTools: string[];
  mcpHeaders: KeyValue[];
  mcpProviderId: string;
  // web_scraping (y lo que guarde un `rag` viejo)
  allowedDomains: string;
  collectionName: string;
  // email_notification
  emailRecipient: string;
  emailCc: string;
  emailFromName: string;
  emailReplyTo: string;
  emailSubject: string;
  emailBody: string;
  emailParams: EmailParam[];
}

export function emptyForm(type: ToolType = 'custom_function'): ToolForm {
  return {
    type,
    name: '',
    description: '',
    schedulingType: 'appointment',
    timezone: 'UTC',
    calendarIds: [],
    endpointUrl: '',
    httpMethod: 'POST',
    params: [],
    headers: [{ key: 'Content-Type', value: 'application/json' }],
    authType: 'none',
    authSecret: '',
    authSecretStored: false,
    authHeaderName: '',
    authQueryParam: '',
    bodyTemplate: '',
    responsePath: '',
    responseFormat: '',
    timeoutSeconds: 10,
    mcpServerUrl: '',
    mcpServerName: '',
    mcpTransport: 'sse',
    mcpSelectedTools: [],
    mcpHeaders: [],
    mcpProviderId: '',
    allowedDomains: '',
    collectionName: '',
    emailRecipient: '',
    emailCc: '',
    emailFromName: '',
    emailReplyTo: '',
    emailSubject: '',
    emailBody: '',
    emailParams: [],
  };
}

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** Los calendarios de una Agenda: `calendar_ids` o los viejos `calendar_id` / `calendarId`. */
export function calendarIdsOf(cfg: Record<string, unknown>): string[] {
  const ids = strList(cfg['calendar_ids']);
  if (ids.length > 0) return ids;
  const legacy = str(cfg['calendar_id']) || str(cfg['calendarId']);
  return legacy ? [legacy] : [];
}

export function formFromTool(tool: AgentTool): ToolForm {
  const cfg = tool.config ?? {};
  const base = emptyForm(tool.type);
  const rawHeaders = cfg['headers'];
  const headerObj = rawHeaders && typeof rawHeaders === 'object' && !Array.isArray(rawHeaders) ? (rawHeaders as Record<string, unknown>) : null;
  const auth = (cfg['auth'] && typeof cfg['auth'] === 'object' ? cfg['auth'] : {}) as Record<string, unknown>;
  const authType = (['bearer', 'api_key_header', 'api_key_query'].includes(str(auth['type'])) ? auth['type'] : 'none') as AuthType;
  const secret = authType === 'bearer' ? str(auth['token']) : str(auth['apiKey']);
  const body = cfg['bodyTemplate'];
  const mapping = (cfg['responseMapping'] && typeof cfg['responseMapping'] === 'object' ? cfg['responseMapping'] : {}) as Record<string, unknown>;
  const params = (Array.isArray(cfg['params']) ? cfg['params'] : Array.isArray(cfg['parameters']) ? cfg['parameters'] : []) as ToolParam[];
  return {
    ...base,
    name: tool.name,
    description: tool.description ?? '',
    schedulingType: str(cfg['schedulingType'], 'appointment'),
    timezone: str(cfg['timezone'], 'UTC'),
    calendarIds: calendarIdsOf(cfg),
    endpointUrl: str(cfg['endpointUrl']),
    httpMethod: str(cfg['httpMethod'], 'POST').toUpperCase(),
    params: tool.type === 'custom_function' ? params.map((p) => ({ name: str(p.name), type: str(p.type, 'string'), required: !!p.required })) : [],
    headers:
      tool.type === 'custom_function'
        ? headerObj
          ? Object.entries(headerObj).map(([key, value]) => ({ key, value: str(value) }))
          : base.headers
        : base.headers,
    authType,
    authSecret: secret && secret !== SECRET_MASK ? secret : '',
    authSecretStored: secret !== '',
    authHeaderName: str(auth['headerName']),
    authQueryParam: str(auth['queryParam']),
    bodyTemplate: body === undefined || body === null ? '' : typeof body === 'string' ? body : JSON.stringify(body, null, 2),
    responsePath: str(mapping['path']),
    responseFormat: str(mapping['format']),
    timeoutSeconds: typeof cfg['timeoutMs'] === 'number' ? Math.round(cfg['timeoutMs'] / 1000) : 10,
    mcpServerUrl: str(cfg['server_url']) || str(cfg['serverUrl']),
    mcpServerName: str(cfg['name']) || str(cfg['serverName']),
    mcpTransport: cfg['transport'] === 'streamable-http' ? 'streamable-http' : 'sse',
    mcpSelectedTools: strList(cfg['selected_tools']),
    // Los valores cifrados nunca vuelven: cada encabezado guardado se carga con el marcador de «conservar»
    mcpHeaders: Array.isArray(rawHeaders)
      ? (rawHeaders as Array<{ key?: unknown }>)
          .filter((h) => typeof h?.key === 'string' && h.key.length > 0)
          .map((h) => ({ key: String(h.key), value: MCP_HEADER_PRESERVE }))
      : [],
    mcpProviderId: str(cfg['providerId']),
    allowedDomains: strList(cfg['allowedDomains']).join(', '),
    collectionName: str(cfg['collectionName']),
    emailRecipient: str(cfg['recipientEmail']),
    emailCc: strList(cfg['ccEmails']).join(', '),
    emailFromName: str(cfg['fromName']),
    emailReplyTo: str(cfg['replyTo']),
    emailSubject: str(cfg['subject']),
    emailBody: tool.type === 'email_notification' ? str(cfg['bodyTemplate']) : '',
    emailParams:
      tool.type === 'email_notification' && Array.isArray(cfg['parameters'])
        ? (cfg['parameters'] as EmailParam[]).map((p) => ({
            name: str(p.name),
            type: str(p.type, 'string'),
            required: !!p.required,
            description: str(p.description),
          }))
        : [],
  };
}

const splitList = (s: string): string[] =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

/** La `config` que se guarda, igual que la armaba el configurador viejo. */
export function buildConfig(form: ToolForm): Record<string, unknown> {
  switch (form.type) {
    case 'scheduling':
      return {
        schedulingType: form.schedulingType,
        timezone: form.timezone,
        calendar_ids: form.calendarIds,
        calendar_id: form.calendarIds[0],
        calendarId: form.calendarIds[0],
      };
    case 'rag':
    case 'web_scraping':
      return {
        ...(form.type === 'rag' ? { collectionName: form.collectionName } : {}),
        allowedDomains: splitList(form.allowedDomains),
      };
    case 'custom_function': {
      const headers = form.headers.reduce<Record<string, string>>((acc, h) => (h.key.trim() ? { ...acc, [h.key.trim()]: h.value } : acc), {});
      let auth: Record<string, unknown> | undefined;
      if (form.authType !== 'none') {
        // Vacío al editar = la credencial guardada (el servidor resuelve la máscara)
        const secret = form.authSecret || (form.authSecretStored ? SECRET_MASK : '');
        auth = { type: form.authType };
        if (form.authType === 'bearer') auth['token'] = secret;
        if (form.authType === 'api_key_header') Object.assign(auth, { headerName: form.authHeaderName, apiKey: secret });
        if (form.authType === 'api_key_query') Object.assign(auth, { queryParam: form.authQueryParam, apiKey: secret });
      }
      let body: unknown;
      if (form.bodyTemplate.trim()) {
        try {
          body = JSON.parse(form.bodyTemplate);
        } catch {
          body = form.bodyTemplate;
        }
      }
      const params = form.params.filter((p) => p.name.trim()).map((p) => ({ ...p, name: p.name.trim() }));
      return {
        endpointUrl: form.endpointUrl.trim(),
        httpMethod: form.httpMethod,
        headers,
        auth,
        parameters: params,
        params,
        bodyTemplate: body,
        responseMapping: form.responsePath || form.responseFormat ? { path: form.responsePath, format: form.responseFormat } : undefined,
        timeoutMs: clampTimeout(form.timeoutSeconds) * 1000,
      };
    }
    case 'mcp':
      return {
        server_url: form.mcpServerUrl.trim(),
        name: form.mcpServerName,
        transport: form.mcpTransport,
        selected_tools: form.mcpSelectedTools,
        // Valores en claro: la API cifra; el marcador conserva el guardado y '' lo borra
        headers: form.mcpHeaders.filter((h) => h.key.trim().length > 0),
        ...(form.mcpProviderId ? { providerId: form.mcpProviderId } : {}),
      };
    case 'email_notification':
      return {
        recipientEmail: form.emailRecipient.trim(),
        ccEmails: splitList(form.emailCc),
        fromName: form.emailFromName || undefined,
        replyTo: form.emailReplyTo || undefined,
        subject: form.emailSubject,
        bodyTemplate: form.emailBody,
        parameters: form.emailParams.filter((p) => p.name.trim()),
      };
    default:
      return {};
  }
}

export function clampTimeout(seconds: number): number {
  if (!Number.isFinite(seconds)) return 10;
  return Math.max(1, Math.min(30, Math.round(seconds)));
}

export type FormError = 'name' | 'endpointUrl' | 'emailRecipient' | 'mcpServerUrl' | 'authHeaderName' | 'authQueryParam' | 'authSecret';

/** Lo que falta antes de guardar (el servidor valida lo demás). */
export function formErrors(form: ToolForm): FormError[] {
  const errors: FormError[] = [];
  if (!form.name.trim()) errors.push('name');
  if (form.type === 'custom_function') {
    if (!/^https?:\/\/\S+$/i.test(form.endpointUrl.trim())) errors.push('endpointUrl');
    if (form.authType === 'api_key_header' && !form.authHeaderName.trim()) errors.push('authHeaderName');
    if (form.authType === 'api_key_query' && !form.authQueryParam.trim()) errors.push('authQueryParam');
    if (form.authType !== 'none' && !form.authSecret && !form.authSecretStored) errors.push('authSecret');
  }
  if (form.type === 'email_notification' && !/^\S+@\S+\.\S+$/.test(form.emailRecipient.trim())) errors.push('emailRecipient');
  if (form.type === 'mcp' && !form.mcpServerUrl.trim() && !form.mcpProviderId) errors.push('mcpServerUrl');
  return errors;
}

/** Firma para saber si el formulario cambió (aviso al salir). */
export function toolFormSignature(form: ToolForm): string {
  return JSON.stringify(form);
}

// ── Límites del plan ────────────────────────────────────────────────────────

export type LimitedType = 'custom_function' | 'mcp' | 'email_notification';
export const LIMITED_TYPES: readonly LimitedType[] = ['custom_function', 'mcp', 'email_notification'];

export function typeLimit(plan: PlanKey, type: ToolType): number | null {
  const l = PLAN_LIMITS[plan];
  if (type === 'custom_function') return l.customFunctions;
  if (type === 'mcp') return l.mcpServers;
  if (type === 'email_notification') return l.emailNotificationTools;
  return null;
}

export type TypeAvailability = { kind: 'ok' } | { kind: 'locked' } | { kind: 'full'; limit: number };

/** Plan sin el tipo (límite 0) → candado; al límite → lleno. El límite es por agente, como en la API. */
export function typeAvailability(plan: PlanKey, type: ToolType, tools: readonly AgentTool[]): TypeAvailability {
  const limit = typeLimit(plan, type);
  if (limit === null || limit === Infinity) return { kind: 'ok' };
  if (limit === 0) return { kind: 'locked' };
  return tools.filter((t) => t.type === type).length >= limit ? { kind: 'full', limit } : { kind: 'ok' };
}

export function usageCount(type: ToolType, tools: readonly AgentTool[]): number {
  return tools.filter((t) => t.type === type).length;
}

// ── Resúmenes de la lista ───────────────────────────────────────────────────

/** «GET api.floristeria-ana.co/stock» (sin protocolo ni consulta). */
export function endpointSummary(method: string, url: string): string {
  const m = (method || 'POST').toUpperCase();
  try {
    const u = new URL(url);
    const path = u.pathname === '/' ? '' : u.pathname;
    return `${m} ${u.host}${path}`;
  } catch {
    return url ? `${m} ${url}` : m;
  }
}

export interface KnowledgeSourceLite {
  type: string;
  status: string;
}

export interface KnowledgeSummary {
  files: number;
  pages: number;
  processing: number;
  errors: number;
}

export function knowledgeSummary(sources: readonly KnowledgeSourceLite[]): KnowledgeSummary {
  return {
    files: sources.filter((s) => s.type !== 'web').length,
    pages: sources.filter((s) => s.type === 'web').length,
    processing: sources.filter((s) => s.status === 'processing').length,
    errors: sources.filter((s) => s.status === 'error').length,
  };
}

/** Las herramientas que se listan: las `rag` no hacen nada y no se muestran. */
export function visibleTools(tools: readonly AgentTool[]): AgentTool[] {
  return tools.filter((t) => t.type !== 'rag');
}

/** `?tool=` de la URL: 'new', 'knowledge' (el gestor de fuentes), el id de una herramienta, o nada. */
export function readToolParam(raw: string | null): 'new' | 'knowledge' | string | null {
  if (!raw) return null;
  if (raw === 'new' || raw === 'knowledge') return raw;
  return /^[0-9a-f-]{36}$/i.test(raw) ? raw : null;
}

// ── Calendarios de la Agenda (crear y editar dentro de la herramienta, como en producción) ──────────

export const CALENDAR_TIMEZONES = [
  'UTC', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
  'America/Mexico_City', 'America/Guatemala', 'America/Costa_Rica', 'America/Panama',
  'America/Bogota', 'America/Lima', 'America/Guayaquil', 'America/Caracas',
  'America/Santo_Domingo', 'America/Santiago', 'America/Buenos_Aires', 'America/Sao_Paulo',
  'Europe/London', 'Europe/Paris', 'Europe/Madrid',
] as const;
export const SLOT_DURATIONS = [15, 20, 30, 45, 60] as const;
export const BUFFER_MINUTES = [0, 5, 10, 15, 30] as const;

export interface CalendarRecord {
  id: string;
  name: string;
  timezone?: string | null;
  available_days?: number[] | null;
  available_hours?: { start: string; end: string } | null;
  slot_duration?: number | null;
  buffer_minutes?: number | null;
  max_advance_days?: number | null;
  notification_email?: string | null;
}

export interface CalendarForm {
  name: string;
  timezone: string;
  /** 1 = lunes … 7 = domingo. */
  availableDays: number[];
  startHour: string;
  endHour: string;
  slotDuration: number;
  bufferMinutes: number;
  maxAdvanceDays: number;
  notificationEmail: string;
}

export const DEFAULT_CALENDAR_FORM: CalendarForm = {
  name: '',
  timezone: 'UTC',
  availableDays: [1, 2, 3, 4, 5],
  startHour: '09:00',
  endHour: '17:00',
  slotDuration: 30,
  bufferMinutes: 15,
  maxAdvanceDays: 30,
  notificationEmail: '',
};

/** El formulario de un calendario guardado, con los mismos valores por defecto que el editor viejo. */
export function calendarFormFrom(c: CalendarRecord): CalendarForm {
  return {
    name: c.name,
    timezone: c.timezone ?? 'UTC',
    availableDays: Array.isArray(c.available_days) ? c.available_days.map(Number) : [1, 2, 3, 4, 5],
    startHour: c.available_hours?.start ?? '09:00',
    endHour: c.available_hours?.end ?? '17:00',
    slotDuration: Number(c.slot_duration) || 30,
    // 0 minutos entre citas es válido (el editor viejo lo cambiaba por 15 al editar)
    bufferMinutes: typeof c.buffer_minutes === 'number' ? c.buffer_minutes : Number(c.buffer_minutes ?? 15) || 0,
    maxAdvanceDays: Number(c.max_advance_days) || 30,
    notificationEmail: c.notification_email ?? '',
  };
}

/** Cuerpo de PUT /api/calendars/:id (y de POST, que además lleva `agentId`). */
export function calendarBody(form: CalendarForm, agentId?: string): Record<string, unknown> {
  return {
    name: form.name,
    ...(agentId ? { agentId } : {}),
    timezone: form.timezone,
    availableDays: form.availableDays,
    availableHours: { start: form.startHour, end: form.endHour },
    slotDuration: form.slotDuration,
    bufferMinutes: form.bufferMinutes,
    maxAdvanceDays: form.maxAdvanceDays,
    notificationEmail: form.notificationEmail || null,
  };
}

export function toggleDay(days: number[], day: number): number[] {
  return days.includes(day) ? days.filter((d) => d !== day) : [...days, day].sort((a, b) => a - b);
}
