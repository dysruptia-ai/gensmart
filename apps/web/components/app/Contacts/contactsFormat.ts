/**
 * Contactos (web-55): filtros en la URL, la consulta a la API y el aviso del límite. Sin React ni i18n.
 */
import { FUNNEL_STAGES, type FunnelStage } from './types';

export const CONTACTS_PAGE_SIZE = 20;

/** Los rangos de producción; además, cualquier `a-b` válido (Hoy enlaza a `8-10`). */
export const SCORE_RANGES = ['0-3', '4-6', '7-10'] as const;

export interface ContactFilters {
  q: string;
  agent: string | null;
  stages: FunnelStage[];
  score: string | null;
  page: number;
}

export function parseScoreRange(value: string | null | undefined): { min: number; max: number } | null {
  const m = /^(\d{1,2})-(\d{1,2})$/.exec(value ?? '');
  if (!m) return null;
  const min = Number(m[1]);
  const max = Number(m[2]);
  if (min > max || max > 10) return null;
  return { min, max };
}

export function readContactFilters(params: URLSearchParams): ContactFilters {
  const raw = params.getAll('stage').flatMap((s) => s.split(','));
  const score = params.get('score');
  const page = Number(params.get('page'));
  return {
    q: params.get('q') ?? '',
    agent: params.get('agent') || null,
    stages: FUNNEL_STAGES.filter((s) => raw.includes(s)),
    score: parseScoreRange(score) ? score : null,
    page: Number.isInteger(page) && page > 1 ? page : 1,
  };
}

/** La URL de la pantalla (solo lo que no es el valor por defecto). */
export function contactFiltersQuery(f: ContactFilters): string {
  const q = new URLSearchParams();
  if (f.q.trim()) q.set('q', f.q.trim());
  if (f.agent) q.set('agent', f.agent);
  if (f.stages.length) q.set('stage', f.stages.join(','));
  if (f.score) q.set('score', f.score);
  if (f.page > 1) q.set('page', String(f.page));
  return q.toString();
}

export function hasActiveFilters(f: ContactFilters): boolean {
  return !!f.q.trim() || !!f.agent || f.stages.length > 0 || !!f.score;
}

/** `GET /api/contacts` con los mismos parámetros de producción (`stage` acepta varias, separadas por comas). */
export function contactsApiQuery(f: ContactFilters): string {
  const q = new URLSearchParams({ page: String(f.page), limit: String(CONTACTS_PAGE_SIZE) });
  if (f.q.trim()) q.set('search', f.q.trim());
  if (f.agent) q.set('agentId', f.agent);
  if (f.stages.length) q.set('stage', f.stages.join(','));
  const range = parseScoreRange(f.score);
  if (range) {
    q.set('scoreMin', String(range.min));
    q.set('scoreMax', String(range.max));
  }
  return q.toString();
}

/** El cuerpo de `POST /api/contacts/export` (el de producción; con varias etapas, un arreglo). */
export function exportBody(f: ContactFilters, lang?: 'es' | 'en'): Record<string, unknown> {
  const range = parseScoreRange(f.score);
  return {
    // web-76: el CSV sale en el idioma de quien exporta
    ...(lang && { lang }),
    ...(f.q.trim() && { search: f.q.trim() }),
    ...(f.agent && { agentId: f.agent }),
    ...(f.stages.length === 1 && { funnelStage: f.stages[0] }),
    ...(f.stages.length > 1 && { funnelStage: f.stages }),
    ...(range && { scoreMin: range.min, scoreMax: range.max }),
  };
}

/** El aviso del límite aparece desde el 80 % (ilimitado: nunca). */
export function contactLimitNotice(usage: { used: number; limit: number | null } | undefined): { used: number; limit: number; over: boolean } | null {
  if (!usage || usage.limit === null || usage.limit <= 0) return null;
  if (usage.used < usage.limit * 0.8) return null;
  return { used: usage.used, limit: usage.limit, over: usage.used > usage.limit };
}

/** "1–20" de la página actual. */
export function pageRange(page: number, total: number, size = CONTACTS_PAGE_SIZE): { from: number; to: number } {
  if (total === 0) return { from: 0, to: 0 };
  const from = (page - 1) * size + 1;
  return { from, to: Math.min(total, page * size) };
}

// ── "Datos capturados" de la ficha (web-76) ──────────────────────────────────

export type KnownVariableField = 'name' | 'email' | 'phone' | 'company' | 'city';

const KNOWN_VARIABLE_KEYS: Record<KnownVariableField, readonly string[]> = {
  name: ['name', 'nombre', 'full_name', 'nombre_completo', 'customer_name'],
  email: ['email', 'correo', 'e-mail', 'email_address', 'correo_electronico'],
  phone: ['phone', 'telefono', 'teléfono', 'celular', 'phone_number', 'mobile', 'whatsapp'],
  company: ['company', 'empresa', 'company_name', 'nombre_empresa'],
  city: ['city', 'ciudad'],
};

/** Campo conocido de una clave capturada (sin importar mayúsculas), o null. */
export function knownVariableField(key: string): KnownVariableField | null {
  const k = key.trim().toLowerCase();
  for (const [field, keys] of Object.entries(KNOWN_VARIABLE_KEYS) as Array<[KnownVariableField, readonly string[]]>) {
    if (keys.includes(k)) return field;
  }
  return null;
}

/** Clave técnica en formato legible: "plan_cost" → "Plan cost", "preferredDate" → "Preferred date". */
export function humanizeVariableKey(key: string): string {
  const words = key
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/[_\-.]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}
