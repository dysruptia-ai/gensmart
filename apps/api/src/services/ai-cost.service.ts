/**
 * web-76c: costo IA del mes por organización (suma de `messages.metadata.costUsd` de las respuestas del
 * agente desde el día 1 del mes, UTC) y alerta a los superadmins cuando pasa el
 * AI_COST_ALERT_THRESHOLD_PERCENT del precio mensual de su plan.
 *
 * El costo es una estimación con la tabla de `@gensmart/shared` (llm-pricing.ts). La vista previa del
 * editor no se guarda en `messages`, así que no entra en la suma.
 */
import { AI_COST_ALERT_THRESHOLD_PERCENT, PRICING } from '@gensmart/shared';
import { query, systemQuery } from '../config/database';
import { redis } from '../config/redis';
import { sendEmail } from '../config/email';
import { createNotification } from './notification.service';
import type { SuperAdmin } from './llm-provider-alert.service';

/** Precio mensual de lista del plan (Enterprise con su precio de lista); null si no tiene (partner…). */
export function planMonthlyPriceUsd(plan: string | null | undefined): number | null {
  if (!plan) return null;
  const p = (PRICING as Record<string, { monthly: number } | undefined>)[plan];
  return p ? p.monthly : null;
}

/** Porcentaje del costo sobre el precio del plan, con un decimal; null si el plan no tiene precio. */
export function aiCostPercent(costUsd: number, plan: string | null | undefined): number | null {
  const price = planMonthlyPriceUsd(plan);
  if (!price) return null;
  return Math.round((costUsd / price) * 1000) / 10;
}

/** Costo IA del mes (USD) de varias organizaciones; 0 si no hay respuestas con costo. */
export async function monthlyAiCost(orgIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const ids = [...new Set(orgIds)];
  if (ids.length === 0) return out;
  const res = await query<{ organization_id: string; cost: string | null }>(
    `SELECT c.organization_id, SUM((m.metadata->>'costUsd')::numeric)::text AS cost
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
      WHERE c.organization_id = ANY($1::uuid[])
        AND m.role = 'assistant'
        AND m.created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
        AND jsonb_typeof(m.metadata->'costUsd') = 'number'
      GROUP BY c.organization_id`,
    [ids]
  );
  for (const id of ids) out.set(id, 0);
  for (const r of res.rows) out.set(r.organization_id, Math.round(Number(r.cost ?? 0) * 1e4) / 1e4);
  return out;
}

// ── Alerta ──────────────────────────────────────────────────────────────────

/** Como mucho una alerta al día por organización. */
export const AI_COST_ALERT_WINDOW_SECONDS = 24 * 60 * 60;
/** Como mucho una suma por organización cada 10 minutos (no una consulta por mensaje). */
export const AI_COST_CHECK_INTERVAL_SECONDS = 10 * 60;

interface OrgPlanRow {
  name: string;
  plan: string;
  parent_plan: string | null;
  has_byo: boolean;
}

export interface AiCostAlertDeps {
  redis: Pick<typeof redis, 'set'>;
  loadOrg: (orgId: string) => Promise<OrgPlanRow | null>;
  monthlyCost: (orgId: string) => Promise<number>;
  listSuperAdmins: () => Promise<SuperAdmin[]>;
  sendEmail: (msg: { to: string; subject: string; html: string; text: string }) => Promise<unknown>;
  notify: (admin: SuperAdmin, title: string, message: string, orgId: string) => Promise<unknown>;
}

const defaultDeps: AiCostAlertDeps = {
  redis,
  loadOrg: async (orgId) => {
    const res = await systemQuery('billing-family')<OrgPlanRow>(
      `SELECT o.name, o.plan, par.plan AS parent_plan,
              (o.byo_openai_key_encrypted IS NOT NULL OR o.byo_anthropic_key_encrypted IS NOT NULL) AS has_byo
         FROM organizations o
         LEFT JOIN sub_accounts sa ON sa.child_organization_id = o.id
         LEFT JOIN organizations par ON par.id = sa.parent_organization_id
        WHERE o.id = $1`,
      [orgId]
    );
    return res.rows[0] ?? null;
  },
  monthlyCost: async (orgId) => (await monthlyAiCost([orgId])).get(orgId) ?? 0,
  listSuperAdmins: async () => {
    const res = await systemQuery('super-admins')<{ id: string; email: string; organization_id: string | null }>(
      'SELECT id, email, organization_id FROM users WHERE is_super_admin = true'
    );
    return res.rows.map((r) => ({ id: r.id, email: r.email, organizationId: r.organization_id }));
  },
  sendEmail: (msg) => sendEmail(msg),
  notify: (admin, title, message, orgId) =>
    admin.organizationId
      ? createNotification({
          userId: admin.id,
          organizationId: admin.organizationId,
          type: 'ai_cost_high',
          title,
          message,
          data: { organizationId: orgId },
        })
      : Promise.resolve(),
};

export function aiCostAlertText(
  orgName: string,
  costUsd: number,
  percent: number,
  priceUsd: number,
  plan: string
): { subject: string; body: string } {
  const body = [
    `La organización "${orgName}" lleva un costo de IA estimado de US$${costUsd.toFixed(2)} este mes: ${percent} % del precio de su plan ${plan} (US$${priceUsd}).`,
    `El umbral de alerta es ${AI_COST_ALERT_THRESHOLD_PERCENT} %. Detalle en Admin › Organizaciones.`,
  ].join('\n');
  return { subject: `[GenSmart] Costo de IA alto: ${orgName} (${percent} % del plan)`, body };
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Revisa el costo del mes de la organización y avisa a los superadmins si pasó el umbral. Para las
 * subcuentas cuenta el plan de la cuenta principal. Las organizaciones con BYO key no cuentan (ese costo
 * lo paga el cliente). Nunca lanza.
 */
export async function checkAiCostAlert(
  orgId: string,
  deps: AiCostAlertDeps = defaultDeps
): Promise<'alerted' | 'below' | 'byo' | 'no_price' | 'throttled' | 'suppressed' | 'error'> {
  try {
    const throttle = await deps.redis.set(`ai-cost-alert:checked:${orgId}`, '1', 'EX', AI_COST_CHECK_INTERVAL_SECONDS, 'NX');
    if (throttle !== 'OK') return 'throttled';
    const org = await deps.loadOrg(orgId);
    if (!org) return 'error';
    if (org.has_byo) return 'byo';
    const plan = org.parent_plan ?? org.plan;
    const price = planMonthlyPriceUsd(plan);
    if (!price) return 'no_price';
    const cost = await deps.monthlyCost(orgId);
    const percent = aiCostPercent(cost, plan) ?? 0;
    if (percent <= AI_COST_ALERT_THRESHOLD_PERCENT) return 'below';

    const lock = await deps.redis.set(`ai-cost-alert:lock:${orgId}`, '1', 'EX', AI_COST_ALERT_WINDOW_SECONDS, 'NX');
    if (lock !== 'OK') return 'suppressed';

    const { subject, body } = aiCostAlertText(org.name, cost, percent, price, plan);
    const admins = await deps.listSuperAdmins();
    console.warn(`[ai-cost-alert] org ${orgId}: ${percent}% of plan price — alerta a ${admins.length} superadmin(s)`);
    const html = `<p>${body.split('\n').map(escapeHtml).join('</p><p>')}</p>`;
    for (const admin of admins) {
      await deps
        .sendEmail({ to: admin.email, subject, html, text: body })
        .catch((e: unknown) => console.error('[ai-cost-alert] email failed:', (e as Error).message));
      await deps
        .notify(admin, subject.replace(/^\[GenSmart\] /, ''), body, orgId)
        .catch((e: unknown) => console.error('[ai-cost-alert] notification failed:', (e as Error).message));
    }
    return 'alerted';
  } catch (e) {
    console.error('[ai-cost-alert] check failed:', (e as Error).message);
    return 'error';
  }
}
