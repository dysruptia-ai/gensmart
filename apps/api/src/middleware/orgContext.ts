import { Request, Response, NextFunction } from 'express';
import { systemQuery } from '../config/database';
import { withOrgContext } from '../config/rls-context';
import { resolveEffectiveRole } from './effective-role';

/**
 * web-92: la organización `o` (o su madre, si es subcuenta) tiene una suspensión manual de Admin. Solo
 * decide el texto que ve el cliente; la compuerta sigue siendo `is_suspended`.
 */
export const SQL_SUSPENDED_BY_ADMIN = (o: string): string => `(${o}.suspended_by_admin_at IS NOT NULL OR EXISTS (
                SELECT 1 FROM sub_accounts sa_adm JOIN organizations p_adm ON p_adm.id = sa_adm.parent_organization_id
                 WHERE sa_adm.child_organization_id = ${o}.id AND p_adm.suspended_by_admin_at IS NOT NULL))`;

// La membresía puede venir de la cuenta madre: esta consulta es anterior al contexto
const query = systemQuery('org-context');

interface OrgRow {
  id: string;
  name: string;
  slug: string;
  plan: string;
  subscription_status: string;
  is_suspended: boolean;
  suspended_by_admin: boolean;
}

interface OrgMembershipRow extends OrgRow {
  member_role: string | null;
  parent_role: string | null;
}

export async function orgContext(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!req.user) {
    res.status(401).json({ error: { message: 'Unauthorized', code: 'UNAUTHORIZED' } });
    return;
  }

  try {
    // One query: the organization, the user's membership in it and, for a sub-account, the user's
    // membership in the parent. The token only says which organization was asked for.
    const result = await query<OrgMembershipRow>(
      `SELECT o.id, o.name, o.slug, o.plan, o.subscription_status, o.is_suspended,
              ${SQL_SUSPENDED_BY_ADMIN('o')} AS suspended_by_admin,
              (SELECT uo.role FROM user_organizations uo
                WHERE uo.user_id = $2 AND uo.organization_id = o.id) AS member_role,
              (SELECT po.role FROM sub_accounts sa
                 JOIN user_organizations po
                   ON po.organization_id = sa.parent_organization_id AND po.user_id = $2
                WHERE sa.child_organization_id = o.id
                ORDER BY CASE po.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END
                LIMIT 1) AS parent_role
       FROM organizations o WHERE o.id = $1`,
      [req.user.orgId, req.user.userId]
    );

    const row = result.rows[0];
    if (!row) {
      res.status(404).json({ error: { message: 'Organization not found', code: 'ORG_NOT_FOUND' } });
      return;
    }

    const role = resolveEffectiveRole(row.member_role, row.parent_role);
    if (!role) {
      res.status(403).json({ error: { message: 'Not a member of this organization', code: 'NOT_A_MEMBER' } });
      return;
    }

    // requireRole and the handlers see the current role, not the one frozen in the token
    req.user.role = role;
    req.org = {
      id: row.id,
      name: row.name,
      slug: row.slug,
      plan: row.plan,
      subscription_status: row.subscription_status,
      is_suspended: row.is_suspended,
      suspended_by_admin: row.is_suspended && row.suspended_by_admin,
    };
    // web-111: el resto de la petición solo ve las filas de esta organización
    withOrgContext(row.id, () => next());
  } catch (err) {
    next(err);
  }
}
