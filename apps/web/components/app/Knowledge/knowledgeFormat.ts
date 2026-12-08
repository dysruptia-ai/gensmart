/**
 * Conocimiento (web-49): filtros en la URL, tipo, tamaño y nombre de las fuentes.
 */

export type KnowledgeStatus = 'processing' | 'ready' | 'error';
export const KNOWLEDGE_STATUSES: readonly KnowledgeStatus[] = ['ready', 'processing', 'error'];

/** Lo que acepta hoy la subida (`uploadKnowledge` en routes/agents.ts) y las páginas web. */
export const KNOWLEDGE_TYPES = ['pdf', 'docx', 'txt', 'md', 'web'] as const;
export type KnowledgeType = (typeof KNOWLEDGE_TYPES)[number];
export const UPLOAD_ACCEPT = '.pdf,.docx,.txt,.md';
export const UPLOAD_MAX_BYTES = 20 * 1024 * 1024;

export interface KnowledgeSource {
  id: string;
  agentId: string;
  agentName: string;
  name: string;
  type: string;
  sourceUrl: string | null;
  size: number | null;
  chunks: number;
  status: string;
  errorMessage: string | null;
  createdAt: string;
}

export interface KnowledgeList {
  sources: KnowledgeSource[];
  totals: { sources: number; readyChunks: number };
  usage: { files: number };
}

export interface KnowledgeFilters {
  agentId: string | null;
  status: KnowledgeStatus | null;
  type: KnowledgeType | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readKnowledgeFilters(params: URLSearchParams): KnowledgeFilters {
  const agentId = params.get('agent');
  const status = params.get('status');
  const type = params.get('type');
  return {
    agentId: agentId && UUID.test(agentId) ? agentId : null,
    status: (KNOWLEDGE_STATUSES as readonly string[]).includes(status ?? '') ? (status as KnowledgeStatus) : null,
    type: (KNOWLEDGE_TYPES as readonly string[]).includes(type ?? '') ? (type as KnowledgeType) : null,
  };
}

/** Query de la pantalla (`?agent=&status=&type=`). */
export function knowledgeFiltersQuery(filters: KnowledgeFilters): string {
  const q = new URLSearchParams();
  if (filters.agentId) q.set('agent', filters.agentId);
  if (filters.status) q.set('status', filters.status);
  if (filters.type) q.set('type', filters.type);
  return q.toString();
}

/** Query de la API (`GET /api/knowledge?agentId=&status=&type=`). */
export function knowledgeApiQuery(filters: KnowledgeFilters): string {
  const q = new URLSearchParams();
  if (filters.agentId) q.set('agentId', filters.agentId);
  if (filters.status) q.set('status', filters.status);
  if (filters.type) q.set('type', filters.type);
  const s = q.toString();
  return s ? `?${s}` : '';
}

export function hasKnowledgeFilters(filters: KnowledgeFilters): boolean {
  return !!filters.agentId || !!filters.status || !!filters.type;
}

/** "2,4 MB" / "180 KB"; `null` (páginas) = "—". */
export function formatBytes(bytes: number | null, language: string): string {
  if (bytes === null || bytes === undefined) return '—';
  const nf = (n: number, digits: number) =>
    new Intl.NumberFormat(language === 'es' ? 'es' : 'en', { maximumFractionDigits: digits }).format(n);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${nf(Math.round(bytes / 1024), 0)} KB`;
  return `${nf(bytes / (1024 * 1024), 1)} MB`;
}

/** Una página se muestra como dominio y ruta (`floristeria-ana.co/envios`). */
export function pageLabel(url: string | null, fallback: string): string {
  if (!url) return fallback;
  try {
    const u = new URL(url);
    const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
    return `${u.hostname.replace(/^www\./, '')}${path}`;
  } catch {
    return fallback;
  }
}

/** Solo enlaces http(s) se vuelven <a>. */
export function safeExternalUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

export function isKnownType(type: string): type is KnowledgeType {
  return (KNOWLEDGE_TYPES as readonly string[]).includes(type);
}

export function anyProcessing(sources: KnowledgeSource[]): boolean {
  return sources.some((s) => s.status === 'processing');
}
