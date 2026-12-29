/**
 * web-102: qué trajo el seguimiento proactivo. Se calcula al consultar, sobre lo que ya está guardado
 * (retroactivo, sin tabla ni jobs). La pestaña del agente y la tarjeta de Hoy usan la misma consulta.
 *
 * Regla: un resultado es del ÚLTIMO seguimiento enviado (`status = 'sent'`) antes de él en la misma
 * conversación, si ocurre dentro de los 7 días siguientes. De menor a mayor:
 * 1. replied: el primer mensaje del cliente.
 * 2. advanced: el contacto pasó a una etapa posterior a la que tenía al enviarse el seguimiento. La etapa es
 *    del contacto, no de la conversación, así que solo cuenta si antes respondió en ESTA conversación; si dos
 *    conversaciones del mismo contacto cumplen, se la lleva el seguimiento más reciente.
 * 3. booked: citas creadas y no canceladas.
 * 4. bought: pedidos de Dropi confirmados por la API (`status_local = 'creada'`; los 'desconocido' no).
 *    Tampoco los que Dropi ya reporta cancelados, devueltos o rechazados (`status_cached`).
 *    Desde web-110, también los pagados en una tienda que avisa a GenSmart (`store_orders`: hoy, Tiendanube).
 * Si esa primera respuesta es una baja, el ciclo entero queda sin resultados: ya lo cuenta la métrica "Bajas".
 * La vista previa no crea conversaciones ni seguimientos, y sus pedidos no tienen conversación: queda fuera.
 */
import {
  PROACTIVE_ATTRIBUTION_DAYS,
  planLimitsOf,
  suggestTiming,
  type ProactiveBreakdown,
  type ProactiveConfig,
  type ProactiveEstimatedValue,
  type ProactiveSuggestions,
} from '@gensmart/shared';
import { query } from '../config/database';
import { FUNNEL_ORDER } from './funnel-conversion.service';
import { getOrgTimezone } from './conversation-events.service';
import { DEFAULT_PROACTIVE_TIMEZONE, getCadenceForAgent, isProactiveFollowupsEnabled } from './proactive-followup.service';
import { liveAppointmentSql, liveOrderSql, liveStoreOrderSql } from './proactive-goal.service';
import { attempt1Delays, breakdownOf, slotReader } from './proactive-breakdown';

export type ProactiveResult = 'replied' | 'advanced' | 'booked' | 'bought';

export interface AttributionRow {
  agent_id: string;
  conversation_id: string;
  attempt: number;
  sent_at: Date;
  replied_at: Date | null;
  advanced_at: Date | null;
  appointments: number;
  booked_at: Date | null;
  /** Sin moneda ni total: la tienda no los envió; el pedido cuenta, pero no suma ventas. */
  orders: Array<{ currency: string | null; total: number | null; count: number }> | null;
  bought_at: Date | null;
}

/** web-103: además, cómo fue ese envío (para los cortes de "Qué funciona" y el panel de Admin). */
export interface SentRow extends AttributionRow {
  channel: string;
  kind: 'text' | 'template';
  /** Usó al menos una consulta con datos (web-101). */
  with_data: boolean;
  /** Salió tras una segunda redacción (web-99e). */
  rewritten: boolean;
  /** Minutos entre que se programó y se envió. En el intento 1, desde la última respuesta del agente. */
  delay_min: number;
}

export interface PlatformRow extends SentRow {
  organization_id: string;
}

const rank = (column: string): string => `array_position(ARRAY['${FUNNEL_ORDER.join("','")}'], ${column}::text)`;

/** Entre que se marca la baja por el botón de una plantilla y se guarda ese mismo mensaje. */
const BUTTON_OPT_OUT_GAP = "INTERVAL '2 minutes'";

/**
 * Una fila por seguimiento enviado. Una sola definición con dos alcances:
 * - 'org': $1 = organización, $2 = desde, $3 = agente (null = todos). Todo filtra por $1.
 * - 'platform' (solo Admin, web-103): $1 = desde. Cada tabla se une por la organización del envío, así que
 *   un dato cruzado entre organizaciones tampoco suma aquí.
 */
const attributionSql = (scope: 'org' | 'platform'): string => {
  const org = (alias: string): string => (scope === 'org' ? '$1' : `${alias}.organization_id`);
  const from = scope === 'org' ? '$2' : '$1';
  const only = (alias: string): string => (scope === 'org' ? `${alias}.organization_id = $1 AND ` : '');
  return `
  WITH sent AS (
    SELECT f.organization_id, f.agent_id, f.conversation_id, f.cycle, f.attempt, f.sent_at, f.id, f.channel, f.kind,
           cardinality(f.tools_used) > 0 AS with_data, COALESCE(f.reason LIKE 'retry:%', false) AS rewritten,
           ROUND(EXTRACT(EPOCH FROM f.sent_at - f.created_at) / 60)::int AS delay_min,
           LEAST(f.sent_at + INTERVAL '${PROACTIVE_ATTRIBUTION_DAYS} days',
                 LEAD(f.sent_at) OVER (PARTITION BY f.conversation_id ORDER BY f.sent_at, f.id)) AS until_at
    FROM agent_followups f
    WHERE ${only('f')}f.status = 'sent' AND f.sent_at >= ${from}
  ),
  first_reply AS (
    SELECT s.*, c.contact_id, ct.proactive_opted_out_at, r.replied_at
    FROM sent s
    JOIN conversations c ON c.id = s.conversation_id AND c.organization_id = ${org('s')}
    LEFT JOIN contacts ct ON ct.id = c.contact_id AND ct.organization_id = ${org('s')}
    LEFT JOIN LATERAL (
      SELECT m.created_at AS replied_at FROM messages m
      WHERE m.conversation_id = s.conversation_id AND m.role = 'user'
        AND m.created_at > s.sent_at AND m.created_at <= s.until_at
      ORDER BY m.created_at LIMIT 1
    ) r ON true
  ),
  -- Ciclos cuya primera respuesta fue una baja. La detecta web-99: la IA (o la regla dura) deja una fila
  -- 'skipped' con 'opted_out', y vale si el cliente no abrió otro turno entre esa respuesta y la detección;
  -- el botón "no" de una plantilla marca el contacto justo antes de guardarse el mensaje.
  detected AS MATERIALIZED (
    SELECT x.conversation_id, x.decided_at FROM agent_followups x
    WHERE ${only('x')}x.status = 'skipped' AND x.reason = 'opted_out' AND x.decided_at >= ${from}
  ),
  opted_out AS (
    SELECT s.conversation_id, s.cycle
    FROM first_reply s
    JOIN detected x ON x.conversation_id = s.conversation_id AND x.decided_at >= s.replied_at
    WHERE NOT EXISTS (
      SELECT 1 FROM messages later
      WHERE later.conversation_id = s.conversation_id AND later.role = 'user'
        AND later.created_at > s.replied_at AND later.created_at <= x.decided_at
        AND EXISTS (
          SELECT 1 FROM messages ours
          WHERE ours.conversation_id = s.conversation_id AND ours.role IN ('assistant', 'human')
            AND ours.created_at > s.replied_at AND ours.created_at < later.created_at
        )
    )
    UNION
    SELECT s.conversation_id, s.cycle
    FROM first_reply s
    WHERE s.proactive_opted_out_at > s.sent_at
      AND s.replied_at BETWEEN s.proactive_opted_out_at AND s.proactive_opted_out_at + ${BUTTON_OPT_OUT_GAP}
  ),
  replied AS (
    SELECT s.organization_id, s.agent_id, s.conversation_id, s.attempt, s.sent_at, s.id, s.contact_id,
           s.channel, s.kind, s.with_data, s.rewritten, s.delay_min,
           CASE WHEN b.cycle IS NULL THEN s.replied_at END AS replied_at,
           -- Sin ventana no hay resultados: la baja anula también citas, pedidos y avances del ciclo
           CASE WHEN b.cycle IS NULL THEN s.until_at END AS until_at
    FROM first_reply s
    LEFT JOIN opted_out b ON b.conversation_id = s.conversation_id AND b.cycle = s.cycle
  ),
  -- Cada cambio de etapa dentro de la ventana, con la etapa que tenía el contacto al enviarse el seguimiento
  moves AS (
    SELECT s.id, s.sent_at, s.replied_at, sh.id AS history_id, sh.changed_at, sh.to_stage,
           FIRST_VALUE(sh.from_stage) OVER (PARTITION BY s.id ORDER BY sh.changed_at, sh.id) AS stage_when_sent
    FROM replied s
    JOIN contact_stage_history sh ON sh.contact_id = s.contact_id AND sh.organization_id = ${org('s')}
      AND sh.changed_at > s.sent_at AND sh.changed_at <= s.until_at
    WHERE s.replied_at IS NOT NULL
  ),
  advanced AS (
    SELECT DISTINCT ON (st.history_id) st.id, st.changed_at
    FROM (
      SELECT DISTINCT ON (h.id) h.id, h.sent_at, h.history_id, h.changed_at
      FROM moves h
      WHERE h.changed_at >= h.replied_at AND ${rank('h.to_stage')} > ${rank('h.stage_when_sent')}
      ORDER BY h.id, h.changed_at
    ) st
    ORDER BY st.history_id, st.sent_at DESC
  ),
  -- Citas y pedidos de una sola pasada (por fila, con 12.000 envíos, eran unos 50 ms)
  booked AS (
    SELECT s.id, COUNT(*)::int AS n, MIN(x.created_at) AS booked_at
    FROM replied s
    JOIN appointments x ON x.conversation_id = s.conversation_id AND x.organization_id = ${org('s')}
      AND x.created_at > s.sent_at AND x.created_at <= s.until_at
    WHERE ${liveAppointmentSql('x')}
    GROUP BY s.id
  ),
  bought AS (
    SELECT y.id, jsonb_agg(jsonb_build_object('currency', y.currency, 'total', y.total, 'count', y.n)) AS orders, MIN(y.first_at) AS bought_at
    FROM (
      SELECT x.id, x.currency, SUM(x.total) AS total, COUNT(*)::int AS n, MIN(x.at) AS first_at
      FROM (
        SELECT s.id, d.currency, d.total, d.created_at AS at
        FROM replied s
        JOIN dropi_orders d ON d.conversation_id = s.conversation_id AND d.organization_id = ${org('s')}
          AND d.created_at > s.sent_at AND d.created_at <= s.until_at
        WHERE ${liveOrderSql('d')}
        UNION ALL
        SELECT s.id, so.currency, so.total, so.paid_at
        FROM replied s
        JOIN store_orders so ON so.conversation_id = s.conversation_id AND so.organization_id = ${org('s')}
          AND so.paid_at > s.sent_at AND so.paid_at <= s.until_at
        WHERE ${liveStoreOrderSql('so')}
      ) x
      GROUP BY x.id, x.currency
    ) y
    GROUP BY y.id
  )
  SELECT ${scope === 'platform' ? 's.organization_id, ' : ''}s.agent_id, s.conversation_id, s.attempt, s.sent_at, s.channel, s.kind, s.with_data, s.rewritten, s.delay_min,
         s.replied_at, a.changed_at AS advanced_at, COALESCE(ap.n, 0) AS appointments, ap.booked_at, o.orders, o.bought_at
  FROM replied s
  LEFT JOIN advanced a ON a.id = s.id
  LEFT JOIN booked ap ON ap.id = s.id
  LEFT JOIN bought o ON o.id = s.id
  ${scope === 'org' ? 'WHERE $3::uuid IS NULL OR s.agent_id = $3::uuid' : ''}`;
};

export const ATTRIBUTION_SQL = attributionSql('org');
export const PLATFORM_ATTRIBUTION_SQL = attributionSql('platform');

export async function attributionRows(organizationId: string, from: Date, agentId: string | null = null): Promise<SentRow[]> {
  return (await query<SentRow>(ATTRIBUTION_SQL, [organizationId, from.toISOString(), agentId])).rows;
}

/** Todas las organizaciones. Solo para Admin (`admin-proactive.service.ts`): nunca en una ruta de cliente. */
export async function platformAttributionRows(from: Date): Promise<PlatformRow[]> {
  return (await query<PlatformRow>(PLATFORM_ATTRIBUTION_SQL, [from.toISOString()])).rows;
}

/** El resultado más alto de un seguimiento y cuándo ocurrió. */
export function topResult(r: AttributionRow): { result: ProactiveResult; at: Date } | null {
  if (r.bought_at) return { result: 'bought', at: r.bought_at };
  if (r.booked_at) return { result: 'booked', at: r.booked_at };
  if (r.advanced_at) return { result: 'advanced', at: r.advanced_at };
  if (r.replied_at) return { result: 'replied', at: r.replied_at };
  return null;
}

const RESULT_RANK: Record<ProactiveResult, number> = { replied: 1, advanced: 2, booked: 3, bought: 4 };

export interface RecoveredConversation {
  conversationId: string;
  agentId: string;
  attempt: number;
  result: ProactiveResult;
  at: Date;
}

/** Una por conversación, con el intento que logró el resultado más alto (a igual resultado, el más reciente). */
export function recoveredConversations(rows: AttributionRow[]): RecoveredConversation[] {
  const best = new Map<string, RecoveredConversation>();
  for (const row of rows) {
    const top = topResult(row);
    if (!top) continue;
    const prev = best.get(row.conversation_id);
    const diff = prev ? RESULT_RANK[top.result] - RESULT_RANK[prev.result] : 1;
    if (diff > 0 || (diff === 0 && prev && top.at > prev.at)) {
      best.set(row.conversation_id, { conversationId: row.conversation_id, agentId: row.agent_id, attempt: row.attempt, ...top });
    }
  }
  return [...best.values()].sort((a, b) => b.at.getTime() - a.at.getTime());
}

export interface ProactiveTotals {
  sent: number;
  /** Conversaciones con al menos una respuesta del cliente (o un resultado mayor). */
  recovered: number;
  /** Conversaciones cuyo contacto avanzó de etapa. */
  advanced: number;
  appointments: number;
  orders: number;
  /** Dinero real, una fila por moneda: nunca se convierte ni se suma entre monedas. */
  sales: Array<{ currency: string; total: number }>;
}

export function totalsOf(rows: AttributionRow[]): ProactiveTotals {
  const sales = new Map<string, number>();
  let orders = 0;
  for (const o of rows.flatMap((r) => r.orders ?? [])) {
    orders += o.count;
    if (o.currency === null || o.total === null) continue;
    sales.set(o.currency, (sales.get(o.currency) ?? 0) + Number(o.total));
  }
  return {
    sent: rows.length,
    recovered: recoveredConversations(rows).length,
    advanced: new Set(rows.filter((r) => r.advanced_at).map((r) => r.conversation_id)).size,
    appointments: rows.reduce((n, r) => n + r.appointments, 0),
    orders,
    sales: [...sales].map(([currency, total]) => ({ currency, total: Math.round(total * 100) / 100 })).sort((a, b) => b.total - a.total),
  };
}

export interface ProactiveEstimate {
  currency: string;
  total: number;
  /** Lo que se multiplicó, para que el dueño pueda comprobar la cuenta. */
  appointments: number;
  appointmentValue: number | null;
  leads: number;
  leadValue: number | null;
}

/**
 * Valor estimado, sin contar dos veces a la misma conversación: si compró, su dinero ya está en las ventas
 * reales; si agendó, valen sus citas; si solo avanzó en el embudo, vale como lead. Null sin valores definidos.
 */
export function estimateOf(rows: AttributionRow[], value: ProactiveEstimatedValue | null): ProactiveEstimate | null {
  const appointmentValue = value?.appointment ?? null;
  const leadValue = value?.qualified_lead ?? null;
  if (!value || (appointmentValue === null && leadValue === null)) return null;
  const byConversation = new Map<string, { bought: boolean; appointments: number; advanced: boolean }>();
  for (const r of rows) {
    const c = byConversation.get(r.conversation_id) ?? { bought: false, appointments: 0, advanced: false };
    c.bought ||= r.bought_at !== null;
    c.appointments += r.appointments;
    c.advanced ||= r.advanced_at !== null;
    byConversation.set(r.conversation_id, c);
  }
  let appointments = 0;
  let leads = 0;
  for (const c of byConversation.values()) {
    if (c.bought) continue;
    if (c.appointments > 0 && appointmentValue !== null) appointments += c.appointments;
    else if (c.advanced && leadValue !== null) leads += 1;
  }
  const total = appointments * (appointmentValue ?? 0) + leads * (leadValue ?? 0);
  return { currency: value.currency, total: Math.round(total * 100) / 100, appointments, appointmentValue, leads, leadValue };
}

// ── Pestaña del agente ───────────────────────────────────────────────────────

export interface AgentProactiveResults extends ProactiveTotals {
  days: 30 | 90;
  estimated: ProactiveEstimate | null;
  /** Tiene una tienda por MCP cuyos pedidos no llegan a GenSmart: la pestaña lo aclara. */
  storeSalesNotCounted: boolean;
  /** web-103: qué funciona, en el mismo período. */
  breakdown: ProactiveBreakdown;
  /** web-103: siempre con los últimos 90 días, sin importar el período elegido. */
  suggestions: ProactiveSuggestions;
  conversations: Array<{ conversationId: string; contactName: string | null; channel: string; attempt: number; result: ProactiveResult; at: string }>;
}

/** Tiendas por MCP cuyos pedidos no llegan. Dropi (dropi_orders) y Tiendanube (store_orders) sí se cuentan. */
const STORE_PATTERN = 'woocommerce|mastershop|venndelo|shopify';

export async function agentProactiveResults(
  organizationId: string,
  agentId: string,
  days: 30 | 90,
  config: ProactiveConfig
): Promise<AgentProactiveResults> {
  const now = new Date();
  // Una sola consulta de 90 días: las sugerencias la necesitan completa y el período de 30 es una parte.
  // Recortarla da lo mismo que pedir 30: la ventana de cada envío solo depende de lo que pasó después.
  const [rows90, store, orgTimezone, cadence] = await Promise.all([
    attributionRows(organizationId, new Date(now.getTime() - 90 * 86_400_000), agentId),
    query(
      `SELECT 1 FROM agent_tools t JOIN agents a ON a.id = t.agent_id
       WHERE a.id = $1 AND a.organization_id = $2 AND t.type = 'mcp' AND t.is_enabled
         AND concat_ws(' ', t.name, t.config->>'name', t.config->>'server_url') ~* $3 LIMIT 1`,
      [agentId, organizationId, STORE_PATTERN]
    ),
    getOrgTimezone(organizationId),
    getCadenceForAgent(config),
  ]);
  const timezone = orgTimezone ?? DEFAULT_PROACTIVE_TIMEZONE;
  const since = now.getTime() - days * 86_400_000;
  const rows = days === 90 ? rows90 : rows90.filter((r) => r.sent_at.getTime() >= since);
  const slotAt = slotReader(timezone);
  const breakdown90 = breakdownOf(rows90, slotAt);
  const last = recoveredConversations(rows).slice(0, 10);
  const info = last.length
    ? await query<{ id: string; channel: string; name: string | null }>(
        `SELECT c.id, c.channel, COALESCE(NULLIF(ct.name, ''), ct.phone) AS name
         FROM conversations c LEFT JOIN contacts ct ON ct.id = c.contact_id AND ct.organization_id = $2
         WHERE c.id = ANY($1::uuid[]) AND c.organization_id = $2`,
        [last.map((c) => c.conversationId), organizationId]
      )
    : { rows: [] };
  const byId = new Map(info.rows.map((c) => [c.id, c]));
  return {
    days,
    ...totalsOf(rows),
    estimated: estimateOf(rows, config.estimated_value ?? null),
    storeSalesNotCounted: store.rows.length > 0,
    breakdown: days === 90 ? breakdown90 : breakdownOf(rows, slotAt),
    suggestions: suggestTiming({
      sent: rows90.length,
      attempts: breakdown90.attempts,
      slots: breakdown90.slots,
      delays: attempt1Delays(rows90),
      cadence,
      quietHours: config.quiet_hours,
      dismissed: config.dismissed_suggestions,
      now,
    }),
    conversations: last.map((c) => ({
      conversationId: c.conversationId,
      contactName: byId.get(c.conversationId)?.name ?? null,
      channel: byId.get(c.conversationId)?.channel ?? '',
      attempt: c.attempt,
      result: c.result,
      at: c.at.toISOString(),
    })),
  };
}

// ── Hoy ──────────────────────────────────────────────────────────────────────

export type TodayProactive =
  | { state: 'hidden' }
  /** El plan la incluye y ningún agente la activó: `agentId` es el agente publicado con más actividad reciente. */
  | { state: 'discover'; agentId: string }
  /** `agentId`: el agente que más conversaciones retomó (o el que más envió, si aún no hay respuestas). */
  | ({ state: 'results'; agentId: string } & ProactiveTotals);

/** Este mes (zona de la organización), por fecha de envío del seguimiento. */
export async function todayProactive(organizationId: string, plan: string, timeZone: string): Promise<TodayProactive> {
  if (!planLimitsOf(plan).proactiveFollowups) return { state: 'hidden' };
  const month = await query<{ start: Date }>(`SELECT date_trunc('month', NOW() AT TIME ZONE $1) AT TIME ZONE $1 AS start`, [timeZone]);
  const rows = await attributionRows(organizationId, month.rows[0]!.start);
  if (rows.length > 0) {
    const score = new Map<string, number>();
    // Una conversación retomada pesa más que cualquier cantidad de envíos
    for (const r of rows) score.set(r.agent_id, (score.get(r.agent_id) ?? 0) + 1);
    for (const c of recoveredConversations(rows)) score.set(c.agentId, (score.get(c.agentId) ?? 0) + rows.length);
    const agentId = [...score].sort((a, b) => b[1] - a[1])[0]![0];
    return { state: 'results', agentId, ...totalsOf(rows) };
  }
  // Con el interruptor global apagado no se invita a activar algo que no enviaría nada
  if (!(await isProactiveFollowupsEnabled())) return { state: 'hidden' };
  const agents = await query<{ id: string; published: boolean; enabled: boolean }>(
    `SELECT a.id, a.status = 'active' AS published, COALESCE(a.proactive_config->>'enabled', 'false') = 'true' AS enabled
     FROM agents a WHERE a.organization_id = $1
     ORDER BY (SELECT MAX(c.last_message_at) FROM conversations c WHERE c.agent_id = a.id) DESC NULLS LAST, a.created_at`,
    [organizationId]
  );
  const first = agents.rows.find((a) => a.published);
  return !first || agents.rows.some((a) => a.enabled) ? { state: 'hidden' } : { state: 'discover', agentId: first.id };
}
