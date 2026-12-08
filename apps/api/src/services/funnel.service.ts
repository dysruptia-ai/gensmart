import { query } from '../config/database';

/**
 * Embudo por páginas (web-56). `GET /api/funnel` sin `limit` responde como siempre (todos los contactos);
 * con `limit`, cada etapa trae sus primeros N y un cursor para "Ver más". `count` siempre es el total de
 * la etapa. El cursor es (created_at en microsegundos, id): mover tarjetas entre columnas no corre la
 * página, como sí pasaría con un offset.
 */

export const FUNNEL_STAGE_IDS = ['lead', 'opportunity', 'customer'] as const;
export type FunnelStageId = (typeof FUNNEL_STAGE_IDS)[number];

export const FUNNEL_STAGE_NAMES: Record<FunnelStageId, string> = {
  lead: 'Lead',
  opportunity: 'Opportunity',
  customer: 'Customer',
};

export interface FunnelContact {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  avatar_url: string | null;
  ai_score: number | null;
  ai_service: string | null;
  funnel_stage: string;
  source_channel: string | null;
  created_at: string;
  agent_name: string | null;
}

export interface FunnelPageStage {
  id: FunnelStageId;
  name: string;
  contacts: FunnelContact[];
  count: number;
  /** null: no hay más. */
  nextCursor: string | null;
}

export interface FunnelCursor {
  micros: string;
  id: string;
}

export const FUNNEL_MAX_LIMIT = 100;

/** `limit` de la consulta: entero 1-100; cualquier otra cosa, null (inválido). */
export function parseFunnelLimit(raw: unknown): number | null {
  if (typeof raw !== 'string' || !/^\d{1,3}$/.test(raw)) return null;
  const n = Number(raw);
  return n >= 1 && n <= FUNNEL_MAX_LIMIT ? n : null;
}

export function encodeFunnelCursor(micros: string, id: string): string {
  return `${micros}_${id}`;
}

export function parseFunnelCursor(raw: unknown): FunnelCursor | null {
  if (typeof raw !== 'string') return null;
  const m = /^(\d{1,20})_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(raw);
  return m ? { micros: m[1]!, id: m[2]!.toLowerCase() } : null;
}

export function isFunnelStage(value: unknown): value is FunnelStageId {
  return typeof value === 'string' && (FUNNEL_STAGE_IDS as readonly string[]).includes(value);
}

/**
 * Una página por etapa (o solo `stage`, para "Ver más"). Mismo filtro, columnas y orden que la versión
 * sin páginas (más recientes primero; `id` desempata).
 */
export async function getFunnelPage(
  orgId: string,
  opts: { agentId?: string; limit: number; stage?: FunnelStageId; cursor?: FunnelCursor | null }
): Promise<{ stages: FunnelPageStage[]; total: number }> {
  const base: string[] = ['c.organization_id = $1'];
  const params: unknown[] = [orgId];
  if (opts.agentId) {
    params.push(opts.agentId);
    base.push(`c.agent_id = $${params.length}`);
  }

  const counts = await query<{ funnel_stage: string; n: number }>(
    `SELECT c.funnel_stage, COUNT(*)::int AS n FROM contacts c WHERE ${base.join(' AND ')} GROUP BY c.funnel_stage`,
    params
  );
  const countOf = (stage: string) => counts.rows.find((r) => r.funnel_stage === stage)?.n ?? 0;
  const total = counts.rows.reduce((s, r) => s + r.n, 0);

  const pageConditions = [...base];
  const pageParams = [...params];
  const stages = opts.stage ? [opts.stage] : [...FUNNEL_STAGE_IDS];
  pageParams.push(stages);
  pageConditions.push(`c.funnel_stage = ANY($${pageParams.length}::text[])`);
  if (opts.cursor) {
    pageParams.push(opts.cursor.micros, opts.cursor.id);
    pageConditions.push(
      `(c.created_at, c.id) < (timestamptz 'epoch' + $${pageParams.length - 1}::bigint * interval '1 microsecond', $${pageParams.length}::uuid)`
    );
  }
  pageParams.push(opts.limit + 1);
  const rows = await query<FunnelContact & { cursor_us: string; rn: string }>(
    `SELECT * FROM (
       SELECT c.id, c.name, c.phone, c.email, c.avatar_url, c.ai_score, c.ai_service,
              c.funnel_stage, c.source_channel, c.created_at,
              a.name AS agent_name,
              (EXTRACT(EPOCH FROM c.created_at) * 1000000)::bigint::text AS cursor_us,
              ROW_NUMBER() OVER (PARTITION BY c.funnel_stage ORDER BY c.created_at DESC, c.id DESC) AS rn
       FROM contacts c
       LEFT JOIN agents a ON a.id = c.agent_id
       WHERE ${pageConditions.join(' AND ')}
     ) page
     WHERE page.rn <= $${pageParams.length}
     ORDER BY page.created_at DESC, page.id DESC`,
    pageParams
  );

  return {
    total,
    stages: stages.map((stage) => {
      const mine = rows.rows.filter((r) => r.funnel_stage === stage);
      const more = mine.length > opts.limit;
      const page = mine.slice(0, opts.limit);
      const last = page[page.length - 1];
      return {
        id: stage,
        name: FUNNEL_STAGE_NAMES[stage],
        count: countOf(stage),
        nextCursor: more && last ? encodeFunnelCursor(last.cursor_us, last.id) : null,
        contacts: page.map(({ cursor_us: _c, rn: _r, ...contact }) => contact),
      };
    }),
  };
}
