/**
 * web-103: Admin › Seguimiento proactivo. Uso y costo en toda la plataforma en los últimos 30 días.
 * Solo números por organización: ni mensajes ni datos de contactos. Los resultados salen de la atribución
 * de web-102 (`platformAttributionRows`), la misma regla que ve cada cliente.
 */
import { limitsForAgent } from '@gensmart/shared';
import { query } from '../config/database';
import { platformAttributionRows, totalsOf, type PlatformRow } from './proactive-attribution.service';
import { isProactiveFollowupsEnabled } from './proactive-followup.service';
import { appointmentReminderMetrics, type AppointmentReminderMetrics } from './appointment-reminder.service';

export const ADMIN_PROACTIVE_DAYS = 30;
const TOP_ORGS = 20;

export const SKIP_GROUPS = ['ai', 'repetition', 'goal', 'opted_out', 'window', 'requested', 'template', 'other'] as const;
export type SkipGroup = (typeof SKIP_GROUPS)[number];

/** Intentos que no se enviaron: los omitidos, y los cancelados porque el cliente ya agendó o compró (web-102b). */
const SQL_SKIP_GROUP = `CASE
    WHEN f.status = 'cancelled' AND f.reason = 'goal_reached' THEN 'goal'
    WHEN f.status <> 'skipped' THEN NULL
    WHEN f.reason LIKE 'ai:%' THEN 'ai'
    WHEN f.reason = 'too_similar' THEN 'repetition'
    WHEN f.reason = 'goal_reached' THEN 'goal'
    WHEN f.reason = 'opted_out' THEN 'opted_out'
    WHEN f.reason = 'window_closed' THEN 'window'
    WHEN f.reason = 'requested_time_outside_window' THEN 'requested'
    WHEN f.reason IN ('no_template', 'template_not_approved', 'waba_payment_missing', 'template_limit',
                      'whatsapp_not_connected', 'template_vars_invalid', 'template_error') THEN 'template'
    ELSE 'other'
  END`;

export interface AdminProactive {
  days: number;
  globalEnabled: boolean;
  active: { organizations: number; agents: number };
  sent: number;
  /** Enviados que el cliente respondió dentro de los 7 días. */
  replied: number;
  appointments: number;
  orders: number;
  sales: Array<{ currency: string; total: number }>;
  skipped: { total: number; byReason: Record<SkipGroup, number> };
  failed: number;
  aiCost: { totalUsd: number; attempts: number; averageUsd: number | null };
  templatesSent: number;
  /** web-104: recordatorios de citas. Aparte de `sent`: no son intentos del seguimiento. */
  reminders: AppointmentReminderMetrics;
  organizations: Array<{
    id: string;
    name: string;
    plan: string;
    activeAgents: number;
    sent: number;
    replied: number;
    appointments: number;
    orders: number;
    aiCostUsd: number;
  }>;
}

const repliedCount = (rows: PlatformRow[]): number => rows.reduce((n, r) => n + (r.replied_at ? 1 : 0), 0);

export async function getAdminProactive(now = new Date()): Promise<AdminProactive> {
  const from = new Date(now.getTime() - ADMIN_PROACTIVE_DAYS * 86_400_000);
  const [globalEnabled, rows, counters, agents, reminders] = await Promise.all([
    isProactiveFollowupsEnabled(),
    platformAttributionRows(from),
    query<{ organization_id: string; skip: SkipGroup | null; failed: string; n: string; cost: string | null; with_cost: string }>(
      `SELECT f.organization_id, ${SQL_SKIP_GROUP} AS skip, COUNT(*) AS n, COUNT(*) FILTER (WHERE f.status = 'failed') AS failed,
              SUM(f.llm_cost_usd) AS cost, COUNT(f.llm_cost_usd) AS with_cost
       FROM agent_followups f
       WHERE f.decided_at >= $1 AND f.status <> 'scheduled'
       GROUP BY 1, 2`,
      [from.toISOString()]
    ),
    // Encendida en el agente, publicado y en una cuenta sin suspender; el plan se revisa abajo
    query<{ organization_id: string; plan: string; partner_demo_of: string | null }>(
      `SELECT a.organization_id, o.plan, a.partner_demo_of FROM agents a JOIN organizations o ON o.id = a.organization_id
       WHERE a.proactive_config->>'enabled' = 'true' AND a.status <> 'draft' AND NOT o.is_suspended`
    ),
    appointmentReminderMetrics(null),
  ]);

  const activeAgents = new Map<string, number>();
  for (const a of agents.rows) {
    if (!limitsForAgent(a.plan, a).proactiveFollowups) continue;
    activeAgents.set(a.organization_id, (activeAgents.get(a.organization_id) ?? 0) + 1);
  }

  const byReason = Object.fromEntries(SKIP_GROUPS.map((g) => [g, 0])) as Record<SkipGroup, number>;
  const costByOrg = new Map<string, number>();
  let failed = 0;
  let costUsd = 0;
  let withCost = 0;
  for (const c of counters.rows) {
    if (c.skip) byReason[c.skip] += Number(c.n);
    failed += Number(c.failed);
    const cost = Number(c.cost ?? 0);
    costUsd += cost;
    withCost += Number(c.with_cost);
    costByOrg.set(c.organization_id, (costByOrg.get(c.organization_id) ?? 0) + cost);
  }

  const byOrg = new Map<string, PlatformRow[]>();
  for (const r of rows) {
    const list = byOrg.get(r.organization_id);
    if (list) list.push(r);
    else byOrg.set(r.organization_id, [r]);
  }
  const top = [...byOrg].sort((a, b) => b[1].length - a[1].length).slice(0, TOP_ORGS);
  const names = await query<{ id: string; name: string; plan: string }>('SELECT id, name, plan FROM organizations WHERE id = ANY($1::uuid[])', [
    top.map(([id]) => id),
  ]);
  const orgs = new Map(names.rows.map((o) => [o.id, o]));

  const totals = totalsOf(rows);
  return {
    days: ADMIN_PROACTIVE_DAYS,
    globalEnabled,
    active: { organizations: activeAgents.size, agents: [...activeAgents.values()].reduce((n, x) => n + x, 0) },
    sent: totals.sent,
    replied: repliedCount(rows),
    appointments: totals.appointments,
    orders: totals.orders,
    sales: totals.sales,
    skipped: { total: Object.values(byReason).reduce((n, x) => n + x, 0), byReason },
    failed,
    aiCost: { totalUsd: costUsd, attempts: withCost, averageUsd: withCost ? costUsd / withCost : null },
    templatesSent: rows.reduce((n, r) => n + (r.kind === 'template' ? 1 : 0), 0),
    reminders,
    organizations: top.map(([id, list]) => {
      const t = totalsOf(list);
      return {
        id,
        name: orgs.get(id)?.name ?? '',
        plan: orgs.get(id)?.plan ?? '',
        activeAgents: activeAgents.get(id) ?? 0,
        sent: t.sent,
        replied: repliedCount(list),
        appointments: t.appointments,
        orders: t.orders,
        aiCostUsd: costByOrg.get(id) ?? 0,
      };
    }),
  };
}
