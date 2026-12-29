import { systemQuery } from '../config/database';
import { withSystemContext } from '../config/rls-context';
import { AppError } from '../middleware/errorHandler';
import { issueSessionForOrg, type AuthTokens } from './auth.service';
import { resolveEffectiveRole } from '../middleware/effective-role';
import { planLimitsOf } from '@gensmart/shared';
import { performAccountDeletion } from './account-deletion.service';
import { billingFamily, invalidateBillingFamily } from './billing-family.service';
import { redis } from '../config/redis';

// La madre y sus subcuentas son organizaciones distintas: cada consulta filtra por sus ids
const query = systemQuery('sub-accounts');

interface SubAccountRow {
  id: string;
  parent_organization_id: string;
  child_organization_id: string;
  label: string;
  created_at: string;
}

interface OrgRow {
  id: string;
  name: string;
  plan: string;
  slug: string;
}

interface SubAccountData {
  id: string;
  childOrgId: string;
  label: string;
  name: string;
  plan: string;
  /** web-60: mensajes de esta subcuenta en el mes (cuentan contra el plan de la madre). */
  messagesThisMonth: number;
  created_at: string;
}

function monthMessagesKey(orgId: string): string {
  const now = new Date();
  return `usage:${orgId}:${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}:messages`;
}

async function monthMessages(orgIds: string[]): Promise<number[]> {
  if (orgIds.length === 0) return [];
  try {
    const v = await redis.mget(...orgIds.map(monthMessagesKey));
    return v.map((x) => (x ? parseInt(x, 10) || 0 : 0));
  } catch {
    return orgIds.map(() => 0);
  }
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export async function getSubAccounts(parentOrgId: string): Promise<SubAccountData[]> {
  const result = await query<SubAccountRow & { org_name: string; org_plan: string }>(
    `SELECT sa.id, sa.parent_organization_id, sa.child_organization_id, sa.label, sa.created_at,
            o.name as org_name, o.plan as org_plan
     FROM sub_accounts sa
     JOIN organizations o ON o.id = sa.child_organization_id
     WHERE sa.parent_organization_id = $1
     ORDER BY sa.created_at ASC`,
    [parentOrgId]
  );

  const messages = await monthMessages(result.rows.map((r) => r.child_organization_id));
  return result.rows.map((row, i) => ({
    id: row.id,
    childOrgId: row.child_organization_id,
    label: row.label,
    name: row.org_name,
    plan: row.org_plan,
    messagesThisMonth: messages[i] ?? 0,
    created_at: row.created_at,
  }));
}

export async function createSubAccount(
  parentOrgId: string,
  data: { name: string; label: string }
): Promise<SubAccountData> {
  // web-60: una subcuenta no tiene subcuentas (refleja el plan de la madre, que podría permitirlas)
  if ((await billingFamily(parentOrgId)).billingOrgId !== parentOrgId) {
    throw new AppError(409, 'A sub-account cannot have sub-accounts', 'SUB_ACCOUNT_NESTING');
  }

  // Check plan limit
  const orgResult = await query<OrgRow>(
    'SELECT plan FROM organizations WHERE id = $1',
    [parentOrgId]
  );
  const limit = planLimitsOf(orgResult.rows[0]?.plan).subAccounts;

  const existing = await query<{ count: string }>(
    'SELECT COUNT(*)::int as count FROM sub_accounts WHERE parent_organization_id = $1',
    [parentOrgId]
  );
  const currentCount = parseInt(existing.rows[0]?.count ?? '0', 10);

  if (limit !== Infinity && currentCount >= limit) {
    throw new AppError(
      403,
      `Your plan allows up to ${limit} sub-account(s). Please upgrade to add more.`,
      'PLAN_LIMIT_EXCEEDED'
    );
  }

  const slug = slugify(data.name);
  // web-60: nace con el plan y el estado de la madre, sin prueba ni Stripe (la madre paga)
  const childOrgResult = await query<OrgRow>(
    `INSERT INTO organizations (id, name, slug, plan, subscription_status, is_suspended, trial_ends_at, created_at, updated_at)
     SELECT gen_random_uuid(), $1, $2, p.plan, p.subscription_status, p.is_suspended, NULL, NOW(), NOW()
       FROM organizations p WHERE p.id = $3
     RETURNING id, name, plan, slug`,
    [data.name, slug, parentOrgId]
  );
  const childOrg = childOrgResult.rows[0];
  // web-71b/71c: hereda la zona horaria y el idioma de la cuenta principal (los que tenga), conservando el resto de settings
  await query(
    `UPDATE organizations c
        SET settings = COALESCE(c.settings, '{}'::jsonb)
                    || jsonb_strip_nulls(jsonb_build_object(
                         'timezone', NULLIF(p.settings->>'timezone', ''),
                         'language', CASE WHEN p.settings->>'language' IN ('es', 'en') THEN p.settings->>'language' END))
       FROM organizations p
      WHERE c.id = $1 AND p.id = $2`,
    [childOrg.id, parentOrgId]
  );

  const subAccResult = await query<SubAccountRow>(
    `INSERT INTO sub_accounts (id, parent_organization_id, child_organization_id, label, created_at)
     VALUES (gen_random_uuid(), $1, $2, $3, NOW())
     RETURNING id, parent_organization_id, child_organization_id, label, created_at`,
    [parentOrgId, childOrg.id, data.label]
  );
  const subAcc = subAccResult.rows[0];
  await invalidateBillingFamily([parentOrgId, childOrg.id, ...(await billingFamily(parentOrgId)).orgIds]);

  return {
    id: subAcc.id,
    childOrgId: childOrg.id,
    label: subAcc.label,
    name: childOrg.name,
    plan: childOrg.plan,
    messagesThisMonth: 0,
    created_at: subAcc.created_at,
  };
}

/**
 * Removing a sub-account deletes its organization for real (same full deletion as any account: one
 * transaction, files, sockets). The link and the organization go away together; the caller must type
 * the name of the sub-account as confirmation.
 */
export async function removeSubAccount(
  parentOrgId: string,
  childOrgId: string,
  confirmName: string | undefined
): Promise<void> {
  const existing = await query<{ name: string }>(
    `SELECT o.name FROM sub_accounts sa
     JOIN organizations o ON o.id = sa.child_organization_id
     WHERE sa.parent_organization_id = $1 AND sa.child_organization_id = $2`,
    [parentOrgId, childOrgId]
  );
  const child = existing.rows[0];
  if (!child) {
    throw new AppError(404, 'Sub-account not found', 'SUB_ACCOUNT_NOT_FOUND');
  }
  if (
    typeof confirmName !== 'string' ||
    confirmName.trim().toLowerCase() !== child.name.trim().toLowerCase()
  ) {
    throw new AppError(400, 'Confirmation does not match', 'CONFIRMATION_REQUIRED');
  }
  const before = await billingFamily(parentOrgId);
  await performAccountDeletion(childOrgId);
  await invalidateBillingFamily([parentOrgId, childOrgId, ...before.orgIds]);
}

/**
 * web-58: entering a sub-account opens a full session there (access + refresh), so reloading the page
 * stays in it. Only for a sub-account of the current organization (the route already requires owner/admin).
 */
export async function switchToSubAccount(
  userId: string,
  parentOrgId: string,
  childOrgId: string
): Promise<AuthTokens> {
  const link = await query<{ id: string }>(
    'SELECT id FROM sub_accounts WHERE parent_organization_id = $1 AND child_organization_id = $2',
    [parentOrgId, childOrgId]
  );
  if (!link.rows[0]) {
    throw new AppError(403, 'Not authorized to switch to this account', 'FORBIDDEN');
  }
  return withSystemContext('switch-account', () => issueSessionForOrg(userId, childOrgId));
}

/** web-58: the parent of a sub-account, or null. */
export async function getParent(childOrgId: string): Promise<{ id: string; name: string } | null> {
  const r = await query<{ id: string; name: string }>(
    `SELECT o.id, o.name FROM sub_accounts sa
     JOIN organizations o ON o.id = sa.parent_organization_id
     WHERE sa.child_organization_id = $1 LIMIT 1`,
    [childOrgId]
  );
  return r.rows[0] ?? null;
}

/**
 * web-58: from a sub-account session back to its parent. The user must be owner/admin of the parent
 * (the same rule as resolveEffectiveRole; checked again by issueSessionForOrg).
 */
export async function switchToParent(userId: string, childOrgId: string): Promise<AuthTokens> {
  const parent = await getParent(childOrgId);
  if (!parent) throw new AppError(409, 'This organization is not a sub-account', 'NOT_A_SUB_ACCOUNT');
  const role = await query<{ role: string }>(
    'SELECT role FROM user_organizations WHERE user_id = $1 AND organization_id = $2',
    [userId, parent.id]
  );
  if (!resolveEffectiveRole(null, role.rows[0]?.role ?? null)) {
    throw new AppError(403, 'Not authorized to switch to this account', 'FORBIDDEN');
  }
  return withSystemContext('switch-account', () => issueSessionForOrg(userId, parent.id));
}
