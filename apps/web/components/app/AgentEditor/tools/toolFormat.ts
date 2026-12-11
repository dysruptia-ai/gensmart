/**
 * Herramientas del agente (web-51): tipos, el formulario por tipo (de la herramienta guardada y de vuelta a
 * su `config`), los límites del plan y las líneas de resumen de la lista. Sin React: se prueba solo.
 */
import { LINK_BUTTON_TOOL_TYPE, PLAN_LIMITS, linkButtonConfigErrors } from '@gensmart/shared';
import type { PlanKey } from '../editorFormat';

// `rag` existe en la base pero no hace nada (el agente usa sus fuentes siempre); `web_scraping` es viejo:
// no se crea, pero se puede editar.
export type ToolType = 'scheduling' | 'rag' | 'web_scraping' | 'custom_function' | 'mcp' | 'email_notification' | 'link_button';
export type CreatableType = 'scheduling' | 'custom_function' | 'mcp' | 'email_notification' | 'link_button';
export const CREATABLE_TYPES: readonly CreatableType[] = ['scheduling', 'custom_function', 'mcp', 'email_notification', 'link_button'];

/**
 * El catálogo de Agregar herramienta (web-51c): los tipos que se crean y «Base de conocimiento», que no crea
 * ninguna herramienta (abre el gestor de fuentes del agente; las fuentes se guardan al subirlas).
 */
export type CatalogItem = CreatableType | 'knowledge';
export const CATALOG_ITEMS: readonly CatalogItem[] = ['scheduling', 'knowledge', 'custom_function', 'mcp', 'email_notification', 'link_button'];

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
  // link_button (web-78): texto del botón por defecto y enlaces permitidos, uno por línea
  linkButtonText: string;
  linkAllowed: string;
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
    linkButtonText: '',
    linkAllowed: '',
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
    linkButtonText: tool.type === 'link_button' ? str(cfg['defaultButtonText']) : '',
    linkAllowed: tool.type === 'link_button' ? strList(cfg['allowedLinks']).join('\n') : '',
  };
}

const splitList = (s: string): string[] =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

/** Enlaces permitidos escritos uno por línea (o separados por comas). */
export function splitLinks(s: string): string[] {
  return s
    .split(/[\n,]/)
    .map((x) => x.trim())
    .filter(Boolean);
}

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
    case 'link_button':
      return { defaultButtonText: form.linkButtonText.trim(), allowedLinks: splitLinks(form.linkAllowed) };
    default:
      return {};
  }
}

export function clampTimeout(seconds: number): number {
  if (!Number.isFinite(seconds)) return 10;
  return Math.max(1, Math.min(30, Math.round(seconds)));
}

export type FormError =
  | 'name'
  | 'endpointUrl'
  | 'emailRecipient'
  | 'mcpServerUrl'
  | 'authHeaderName'
  | 'authQueryParam'
  | 'authSecret'
  | 'linkButtonText'
  | 'linkAllowed'
  | 'linkAllowedInvalid';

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
  if (form.type === 'link_button') {
    const e = linkButtonConfigErrors({ defaultButtonText: form.linkButtonText, allowedLinks: splitLinks(form.linkAllowed) });
    if (e.includes('buttonText')) errors.push('linkButtonText');
    if (e.includes('allowedLinks')) errors.push('linkAllowed');
    if (e.includes('allowedLinkInvalid')) errors.push('linkAllowedInvalid');
  }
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

/** `exists`: el tipo va una sola vez por agente y ya está (web-78, Botón con enlace); no depende del plan. */
export type TypeAvailability = { kind: 'ok' } | { kind: 'locked' } | { kind: 'full'; limit: number } | { kind: 'exists' };

/** Plan sin el tipo (límite 0) → candado; al límite → lleno. El límite es por agente, como en la API. */
export function typeAvailability(plan: PlanKey, type: ToolType, tools: readonly AgentTool[]): TypeAvailability {
  if (type === LINK_BUTTON_TOOL_TYPE) return tools.some((t) => t.type === type) ? { kind: 'exists' } : { kind: 'ok' };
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
