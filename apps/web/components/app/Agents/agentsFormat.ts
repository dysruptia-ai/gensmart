/**
 * Mis agentes (web-49): estado con nombres claros, filtros en la URL y el cupo del plan.
 */

export interface AgentListItem {
  id: string;
  name: string;
  description?: string | null;
  avatarUrl?: string | null;
  avatarInitials?: string | null;
  status: string;
  channels: string[];
  inboxPausedAt?: string | null;
  /** web-65: agente de demo de un socio (etiqueta "Demo"; no cuenta en el límite del plan). */
  partnerDemoOf?: string | null;
  updatedAt: string;
}

export interface AgentDayStats {
  today: number;
  solvedAlone: number;
  askedHelp: number;
}

export type AgentState = 'published' | 'paused' | 'draft';
export const AGENT_STATES: readonly AgentState[] = ['published', 'paused', 'draft'];

/** Los seis canales en el orden del filtro. Messenger se guarda como `facebook`. */
export const AGENT_CHANNELS = ['web', 'whatsapp', 'facebook', 'instagram', 'telegram', 'email'] as const;
export type AgentChannel = (typeof AGENT_CHANNELS)[number];

/**
 * - Borrador: `status = 'draft'`.
 * - Pausado: pausado en la Bandeja (`inbox_paused_at`, web-45).
 * - Publicado: el resto de los publicados.
 * `status = 'paused'` no lo escribe ningún código hoy (solo `publish` cambia el estado, a `active`);
 * se lee como Informes (web-47): todo lo que no es `active` es "sin publicar" → Borrador.
 */
export function agentState(agent: Pick<AgentListItem, 'status' | 'inboxPausedAt'>): AgentState {
  if (agent.status !== 'active') return 'draft';
  return agent.inboxPausedAt ? 'paused' : 'published';
}

export interface AgentFilters {
  q: string;
  status: AgentState | null;
  channel: AgentChannel | null;
}

export function readAgentFilters(params: URLSearchParams): AgentFilters {
  const status = params.get('status');
  const channel = params.get('channel');
  return {
    q: params.get('q') ?? '',
    status: (AGENT_STATES as readonly string[]).includes(status ?? '') ? (status as AgentState) : null,
    channel: (AGENT_CHANNELS as readonly string[]).includes(channel ?? '') ? (channel as AgentChannel) : null,
  };
}

export function agentFiltersQuery(filters: AgentFilters): string {
  const q = new URLSearchParams();
  if (filters.q.trim()) q.set('q', filters.q);
  if (filters.status) q.set('status', filters.status);
  if (filters.channel) q.set('channel', filters.channel);
  return q.toString();
}

/** Búsqueda por nombre y descripción (como la API), sin acentos ni mayúsculas. */
function fold(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function filterAgents(agents: AgentListItem[], filters: AgentFilters): AgentListItem[] {
  const needle = fold(filters.q.trim());
  return agents.filter((a) => {
    if (filters.status && agentState(a) !== filters.status) return false;
    if (filters.channel && !a.channels.includes(filters.channel)) return false;
    if (needle && !fold(`${a.name} ${a.description ?? ''}`).includes(needle)) return false;
    return true;
  });
}

/** Solo los seis canales conocidos, sin repetidos, en el orden del filtro. */
export function activeChannels(channels: string[]): AgentChannel[] {
  return AGENT_CHANNELS.filter((c) => channels.includes(c));
}

export interface PlanQuota {
  used: number;
  /** `null` = ilimitado. */
  limit: number | null;
  left: number | null;
  full: boolean;
  percent: number;
}

export function planQuota(used: number, rawLimit: number | null | undefined): PlanQuota {
  const limit = rawLimit === null || rawLimit === undefined || !Number.isFinite(rawLimit) ? null : rawLimit;
  if (limit === null) return { used, limit: null, left: null, full: false, percent: 0 };
  return {
    used,
    limit,
    left: Math.max(0, limit - used),
    full: used >= limit,
    percent: limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100,
  };
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? `${parts[0]![0]}${parts[1]![0]}` : (parts[0] ?? '?').slice(0, 2);
  return letters.toUpperCase();
}

/** web-59: `GET /api/agents/:id/delete-impact` (lo que pasa al borrar el agente). */
export interface AgentDeleteImpact {
  deletedCalendars: Array<{ id: string; name: string; appointments: number }>;
  keptCalendars: Array<{ id: string; name: string; usedBy: Array<{ id: string; name: string }> }>;
  conversations: number;
}

type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * Las líneas del diálogo de borrar agente: qué se borra (calendarios con sus citas y conversaciones) y qué
 * calendarios se quedan porque los usa otro agente. Sin nada que decir, ninguna línea.
 */
export function deleteImpactLines(impact: AgentDeleteImpact, t: Translate): string[] {
  const k = (key: string, values?: Record<string, string | number>) => t(`myAgents.deleteDialog.impact.${key}`, values);
  const parts: string[] = [];
  const cals = impact.deletedCalendars.length;
  if (cals > 0) {
    const appts = impact.deletedCalendars.reduce((n, c) => n + c.appointments, 0);
    const calText = k('calendars', { count: cals });
    parts.push(appts > 0 ? `${calText} (${k('appointments', { count: appts })})` : calText);
  }
  if (impact.conversations > 0) parts.push(k('conversations', { count: impact.conversations }));
  const lines: string[] = [];
  if (parts.length > 0) {
    const single = parts.length === 1 && (cals === 1 || (cals === 0 && impact.conversations === 1));
    lines.push(k('deleted', { count: single ? 1 : 2, list: parts.join(` ${k('and')} `) }));
  }
  for (const c of impact.keptCalendars) {
    lines.push(k('kept', { name: c.name, agents: c.usedBy.map((a) => a.name).join(', ') }));
  }
  return lines;
}
