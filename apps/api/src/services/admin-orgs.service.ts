/**
 * web-61: Admin de organizaciones.
 *
 * - **Estado de una organización** (`SQL_ORG_STATUS`): la única regla, en SQL, que usan la lista, el
 *   filtro, el detalle, los conteos del Panel y los registros recientes.
 * - **Mensajes del mes**: el contador real de Redis (`usage:<org>:<AAAA-MM>:messages`, el mismo de
 *   `getMessageCount`), con un solo MGET por página. Antes se leía `usage_logs`, que nunca tuvo filas.
 * - **Personas**: los miembros de `user_organizations`, no `users.organization_id`.
 */
import { monthlyAiCost, aiCostPercent } from './ai-cost.service';
import { z } from 'zod';
import { query } from '../config/database';
import { redis } from '../config/redis';

export const ORG_STATUSES = [
  'suspended_manual',
  'suspended',
  'deletion_scheduled',
  'internal',
  'past_due',
  'sub_account',
  'canceled',
  'trial',
  'paying',
  'assigned',
] as const;
export type OrgStatus = (typeof ORG_STATUSES)[number];

// web-65: `partner` (plan interno del socio) se puede filtrar en Admin, pero no se asigna (ADMIN_PLANS)
export const ORG_PLANS = ['solo', 'starter', 'pro', 'enterprise', 'partner'] as const;

/** Estados de Stripe que Admin muestra como "Pago vencido" (web-61b). */
export const PAST_DUE_STATUSES = ['past_due', 'unpaid', 'incomplete', 'incomplete_expired', 'paused'] as const;
const PAST_DUE_SQL_LIST = PAST_DUE_STATUSES.map((v) => `'${v}'`).join(', ');

/** La solicitud de borrado pendiente de la organización `o` (la más próxima), o NULL. */
const SQL_DELETION_AT = `(SELECT MIN(adr.scheduled_at) FROM account_deletion_requests adr
    WHERE adr.organization_id = o.id AND adr.status = 'pending')`;

/**
 * El estado, en este orden de prioridad (`o` es la fila de `organizations`):
 * 0. `suspended_manual` (web-92): `is_suspended` con una suspensión manual de Admin (`suspended_by_admin_at`).
 * 1. `suspended`: `is_suspended` (falta de pago: prueba vencida, suscripción cancelada, socio que salió).
 * 2. `deletion_scheduled` (web-61b): hay una solicitud `pending` en `account_deletion_requests`.
 *    Pedir el borrado (routes/account.ts) cancela Stripe y pone `canceled` sin suspender.
 * 2b. `internal` (web-88): `billing_source = 'internal'`, cuenta de GenSmart sin cobro. Va antes del pago
 *    vencido: los datos de Stripe guardados no cuentan (al marcarla se limpian).
 * 3. `past_due`: Stripe no está cobrando. `subscription_status` en `PAST_DUE_STATUSES` (`past_due`, y
 *    web-61b: `unpaid`, `incomplete`, `incomplete_expired`, `paused`, que solo escribe `updateOrgSubscription`
 *    con `sub.status` y sin suspender), o cualquier otro valor que no sea `active`/`trialing`/`canceled`
 *    con `stripe_subscription_id`: con Stripe nunca cae en "Plan asignado". `paused` no lo pide GenSmart
 *    (no usa `pause_collection` ni `trial_settings`); si Stripe lo pone, no está cobrando.
 * 4. `sub_account`: es hija en `sub_accounts` (usa el plan de la madre; no tiene prueba ni Stripe propios).
 * 5. `canceled` (web-61b): `subscription_status = 'canceled'` sin suspender y sin borrado pendiente.
 *    Pasa entre un `customer.subscription.updated` con estado `canceled` y el `deleted` que la
 *    suspende, o si se canceló la solicitud de borrado antes de ese webhook (o el webhook falló).
 * 6. `trial`: `trial_ends_at` y sin `stripe_subscription_id`.
 * 7. `paying`: con `stripe_subscription_id` y estado `active` o `trialing`.
 * 8. `assigned`: lo demás (sin Stripe y sin prueba: Admin o un código promocional).
 *
 * La subcuenta va antes de la prueba y del plan asignado porque `syncSubAccountsFromParent` le borra
 * la prueba: sin eso caería siempre en "Plan asignado". La suspensión y el pago vencido de la madre
 * se copian a la hija, así que se siguen viendo.
 */
export const SQL_ORG_STATUS = `(CASE
    WHEN o.is_suspended AND o.suspended_by_admin_at IS NOT NULL THEN 'suspended_manual'
    WHEN o.is_suspended THEN 'suspended'
    WHEN EXISTS (SELECT 1 FROM account_deletion_requests adr_s
                  WHERE adr_s.organization_id = o.id AND adr_s.status = 'pending') THEN 'deletion_scheduled'
    WHEN o.billing_source = 'internal' THEN 'internal'
    WHEN o.subscription_status IN (${PAST_DUE_SQL_LIST}) THEN 'past_due'
    WHEN o.stripe_subscription_id IS NOT NULL
         AND COALESCE(o.subscription_status, '') NOT IN ('active', 'trialing', 'canceled') THEN 'past_due'
    WHEN EXISTS (SELECT 1 FROM sub_accounts sa_s WHERE sa_s.child_organization_id = o.id) THEN 'sub_account'
    WHEN o.subscription_status = 'canceled' THEN 'canceled'
    WHEN o.trial_ends_at IS NOT NULL AND o.stripe_subscription_id IS NULL THEN 'trial'
    WHEN o.stripe_subscription_id IS NOT NULL AND o.subscription_status IN ('active', 'trialing') THEN 'paying'
    ELSE 'assigned'
  END)`;

/** Miembros reales de una organización. */
const SQL_MEMBERS_COUNT = `(SELECT COUNT(*) FROM user_organizations uo_c WHERE uo_c.organization_id = o.id)`;

export function monthSuffix(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export const messagesKey = (orgId: string, ym: string = monthSuffix()): string => `usage:${orgId}:${ym}:messages`;

/** Contadores del mes de varias organizaciones con un solo MGET (0 si no hay clave). */
export async function monthlyMessages(orgIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const ids = [...new Set(orgIds)];
  if (ids.length === 0) return out;
  const ym = monthSuffix();
  const values = await redis.mget(...ids.map((id) => messagesKey(id, ym)));
  ids.forEach((id, i) => {
    const v = values[i];
    out.set(id, v ? parseInt(v, 10) || 0 : 0);
  });
  return out;
}

export const listQuerySchema = z.object({
  search: z.string().trim().max(200).optional().default(''),
  plan: z.enum(ORG_PLANS).optional(),
  status: z.enum(ORG_STATUSES).optional(),
  sort: z.enum(['recent', 'messages']).optional().default('recent'),
  page: z.coerce.number().int().min(1).max(100000).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

interface OrgRow {
  id: string;
  name: string;
  slug: string;
  plan: string;
  subscription_status: string;
  trial_ends_at: string | null;
  current_period_end: string | null;
  cancel_at: string | null;
  created_at: string;
  status: OrgStatus;
  parent_id: string | null;
  parent_name: string | null;
  parent_plan: string | null;
  agents_count: string;
  users_count: string;
  sub_account_ids: string[] | null;
  deletion_at: string | null;
}

export interface AdminOrgListItem {
  id: string;
  name: string;
  slug: string;
  plan: string;
  /** Se conserva: lo que había antes de web-61. */
  subscriptionStatus: string;
  status: OrgStatus;
  trialEndsAt: string | null;
  /** En `paying` con Stripe en `trialing`: el primer cobro (del período guardado, sin llamar a Stripe). */
  firstChargeAt: string | null;
  /** web-77: en `paying` con cancelación programada en Stripe: cuándo termina. */
  cancelAt: string | null;
  parent: { id: string; name: string } | null;
  subAccountsCount: number;
  /** En `deletion_scheduled`: cuándo se elimina. */
  deletionScheduledAt: string | null;
  agentsCount: number;
  usersCount: number;
  /** Mensajes del mes de esta organización (Redis). */
  messagesUsed: number;
  /** Con subcuentas: la suma de la familia (ella + sus subcuentas). Si no, `null`. */
  familyMessagesUsed: number | null;
  /** web-76c: costo IA estimado del mes (USD) de esta organización. */
  aiCostUsd: number;
  /** web-76c: % del costo sobre el precio mensual del plan (subcuentas: el de la principal); null sin precio. */
  aiCostPercent: number | null;
  createdAt: string;
}

function buildWhere(q: Pick<ListQuery, 'search' | 'plan' | 'status'>): { where: string; params: unknown[] } {
  const conds: string[] = [];
  const params: unknown[] = [];
  if (q.search) {
    params.push(`%${q.search}%`);
    const p = `$${params.length}`;
    // Por nombre, slug o correo de cualquier persona con acceso (miembros y la columna vieja)
    conds.push(`(o.name ILIKE ${p} OR o.slug ILIKE ${p} OR EXISTS (
      SELECT 1 FROM users u2
       WHERE u2.email ILIKE ${p}
         AND (u2.organization_id = o.id
              OR EXISTS (SELECT 1 FROM user_organizations uo2 WHERE uo2.user_id = u2.id AND uo2.organization_id = o.id))
    ))`);
  }
  if (q.plan) {
    params.push(q.plan);
    conds.push(`o.plan = $${params.length}`);
  }
  if (q.status) {
    params.push(q.status);
    conds.push(`${SQL_ORG_STATUS} = $${params.length}`);
  }
  return { where: conds.length ? `WHERE ${conds.join(' AND ')}` : '', params };
}

const SELECT_ROW = `SELECT
    o.id, o.name, o.slug, o.plan, o.subscription_status, o.trial_ends_at, o.current_period_end, o.cancel_at, o.created_at,
    ${SQL_ORG_STATUS} AS status,
    ${SQL_DELETION_AT} AS deletion_at,
    par.id AS parent_id, par.name AS parent_name, par.plan AS parent_plan,
    (SELECT COUNT(*) FROM agents a WHERE a.organization_id = o.id)::text AS agents_count,
    ${SQL_MEMBERS_COUNT}::text AS users_count,
    ARRAY(SELECT sa_c.child_organization_id FROM sub_accounts sa_c WHERE sa_c.parent_organization_id = o.id) AS sub_account_ids
  FROM organizations o
  LEFT JOIN sub_accounts sa_p ON sa_p.child_organization_id = o.id
  LEFT JOIN organizations par ON par.id = sa_p.parent_organization_id`;

async function toItems(rows: OrgRow[], counts?: Map<string, number>): Promise<AdminOrgListItem[]> {
  const ids = rows.flatMap((r) => [r.id, ...(r.sub_account_ids ?? [])]);
  const usage = counts ?? (await monthlyMessages(ids));
  const costs = await monthlyAiCost(rows.map((r) => r.id));
  return rows.map((r) => {
    const aiCostUsd = costs.get(r.id) ?? 0;
    const children = r.sub_account_ids ?? [];
    const own = usage.get(r.id) ?? 0;
    return {
      id: r.id,
      name: r.name,
      slug: r.slug,
      plan: r.plan,
      subscriptionStatus: r.subscription_status,
      status: r.status,
      trialEndsAt: r.trial_ends_at,
      firstChargeAt: r.status === 'paying' && r.subscription_status === 'trialing' && !r.cancel_at ? r.current_period_end : null,
      cancelAt: r.status === 'paying' ? r.cancel_at : null,
      parent: r.parent_id ? { id: r.parent_id, name: r.parent_name ?? '' } : null,
      subAccountsCount: children.length,
      deletionScheduledAt: r.status === 'deletion_scheduled' ? r.deletion_at : null,
      agentsCount: parseInt(r.agents_count, 10),
      usersCount: parseInt(r.users_count, 10),
      messagesUsed: own,
      familyMessagesUsed: children.length ? own + children.reduce((a, id) => a + (usage.get(id) ?? 0), 0) : null,
      aiCostUsd,
      aiCostPercent: aiCostPercent(aiCostUsd, r.parent_plan ?? r.plan),
      createdAt: r.created_at,
    };
  });
}

export async function listOrganizations(q: ListQuery): Promise<{
  organizations: AdminOrgListItem[];
  total: number;
  page: number;
  limit: number;
}> {
  const { where, params } = buildWhere(q);
  const offset = (q.page - 1) * q.limit;
  const total = parseInt(
    (await query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM organizations o ${where}`, params)).rows[0]?.count ?? '0',
    10
  );

  if (q.sort === 'messages') {
    // El contador vive en Redis: se ordenan en memoria los ids que pasan el filtro (un MGET con
    // todos) y luego se lee solo la página.
    const idRows = await query<{ id: string; created_at: string }>(
      `SELECT o.id, o.created_at FROM organizations o ${where}`,
      params
    );
    const counts = await monthlyMessages(idRows.rows.map((r) => r.id));
    const pageIds = idRows.rows
      .map((r) => ({ id: r.id, n: counts.get(r.id) ?? 0, at: new Date(r.created_at).getTime() }))
      .sort((a, b) => b.n - a.n || b.at - a.at)
      .slice(offset, offset + q.limit)
      .map((r) => r.id);
    if (pageIds.length === 0) return { organizations: [], total, page: q.page, limit: q.limit };
    const rows = (await query<OrgRow>(`${SELECT_ROW} WHERE o.id = ANY($1::uuid[])`, [pageIds])).rows;
    const order = new Map(pageIds.map((id, i) => [id, i]));
    rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    return { organizations: await toItems(rows), total, page: q.page, limit: q.limit };
  }

  const rows = (
    await query<OrgRow>(
      `${SELECT_ROW} ${where} ORDER BY o.created_at DESC, o.id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, q.limit, offset]
    )
  ).rows;
  return { organizations: await toItems(rows), total, page: q.page, limit: q.limit };
}

/** Una organización con su estado, su madre y sus subcuentas (o `null`). */
export async function getOrganizationSummary(orgId: string): Promise<AdminOrgListItem | null> {
  const rows = (await query<OrgRow>(`${SELECT_ROW} WHERE o.id = $1`, [orgId])).rows;
  if (rows.length === 0) return null;
  return (await toItems(rows))[0] ?? null;
}

/** web-61b: las subcuentas de una madre (nombre, plan heredado y mensajes del mes). */
export async function listSubAccounts(parentId: string): Promise<AdminOrgListItem[]> {
  const rows = (
    await query<OrgRow>(
      `${SELECT_ROW} WHERE sa_p.parent_organization_id = $1 ORDER BY o.name, o.id`,
      [parentId]
    )
  ).rows;
  return toItems(rows);
}

/** Cuántas hay en cada estado (para el Panel y la cabecera de Organizaciones). */
export async function countByStatus(): Promise<Record<OrgStatus, number>> {
  const r = await query<{ status: OrgStatus; count: string }>(
    `SELECT ${SQL_ORG_STATUS} AS status, COUNT(*)::text AS count FROM organizations o GROUP BY 1`
  );
  const out = Object.fromEntries(ORG_STATUSES.map((s) => [s, 0])) as Record<OrgStatus, number>;
  for (const row of r.rows) out[row.status] = parseInt(row.count, 10);
  return out;
}

/** Las personas con acceso a la organización (miembros de `user_organizations`). */
export async function listMembers(orgId: string): Promise<
  Array<{
    id: string;
    email: string;
    name: string;
    role: string;
    totpEnabled: boolean;
    lastLoginAt: string | null;
    createdAt: string;
  }>
> {
  const r = await query<{
    id: string;
    email: string;
    name: string;
    role: string;
    totp_enabled: boolean;
    last_login_at: string | null;
    created_at: string;
  }>(
    `SELECT u.id, u.email, u.name, uo.role, u.totp_enabled, u.last_login_at, u.created_at
       FROM user_organizations uo
       JOIN users u ON u.id = uo.user_id
      WHERE uo.organization_id = $1
      ORDER BY uo.created_at, u.created_at`,
    [orgId]
  );
  return r.rows.map((u) => ({
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    totpEnabled: u.totp_enabled,
    lastLoginAt: u.last_login_at,
    createdAt: u.created_at,
  }));
}

/** ¿La persona tiene acceso a la organización? (miembro, o la columna vieja). */
export async function isMemberOf(userId: string, orgId: string): Promise<boolean> {
  const r = await query<{ ok: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM user_organizations WHERE user_id = $1 AND organization_id = $2)
         OR EXISTS (SELECT 1 FROM users WHERE id = $1 AND organization_id = $2) AS ok`,
    [userId, orgId]
  );
  return r.rows[0]?.ok === true;
}
