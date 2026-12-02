import { Request, Response, NextFunction } from 'express';
import { query } from '../config/database';
import { billingFamily } from '../services/billing-family.service';
import { PLAN_LIMITS, getMinimumPlanForChannel, isChannelAllowedOnPlan } from '@gensmart/shared';

type PlanKey = keyof typeof PLAN_LIMITS;

// ── Agent limit ────────────────────────────────────────────────────────────────

export function checkAgentLimit() {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const plan = (req.org?.plan ?? 'solo') as PlanKey;
      const limit = PLAN_LIMITS[plan]?.agents ?? 1;

      if (limit === Infinity) {
        next();
        return;
      }

      // web-60: los agentes de toda la familia (madre + subcuentas) contra el plan de la madre
      const { orgIds } = await billingFamily(req.user!.orgId);
      const result = await query<{ count: string }>(
        "SELECT COUNT(*) as count FROM agents WHERE organization_id = ANY($1::uuid[]) AND status != 'deleted'",
        [orgIds]
      );
      const current = parseInt(result.rows[0]?.count ?? '0', 10);

      if (current >= limit) {
        res.status(403).json({
          error: {
            message: `Agent limit reached (${limit}). Upgrade your plan to create more agents.`,
            code: 'PLAN_LIMIT_REACHED',
            limit,
            current,
          },
        });
        return;
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}

// ── Knowledge file limit ───────────────────────────────────────────────────────

export function checkKnowledgeLimit() {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const plan = (req.org?.plan ?? 'solo') as PlanKey;
      const limit = PLAN_LIMITS[plan]?.knowledgeFiles ?? 1;

      if (limit === Infinity) {
        next();
        return;
      }

      // web-60: los archivos de toda la familia contra el plan de la madre
      const { orgIds } = await billingFamily(req.user!.orgId);
      const orgResult = await query<{ count: string }>(
        `SELECT COUNT(*) as count FROM knowledge_files kf
         JOIN agents a ON kf.agent_id = a.id
         WHERE a.organization_id = ANY($1::uuid[]) AND kf.status != 'deleted'`,
        [orgIds]
      );
      const orgTotal = parseInt(orgResult.rows[0]?.count ?? '0', 10);

      if (orgTotal >= limit) {
        res.status(403).json({
          error: {
            message: `Knowledge file limit reached (${limit}). Upgrade your plan to add more files.`,
            code: 'PLAN_LIMIT_REACHED',
            limit,
            current: orgTotal,
          },
        });
        return;
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}

// ── Channel access (WhatsApp) ─────────────────────────────────────────────────

export function checkChannelAccess(channel: string) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const plan = req.org?.plan ?? 'solo';

      if (!isChannelAllowedOnPlan(plan, channel)) {
        const requiredPlan = getMinimumPlanForChannel(channel);
        res.status(403).json({
          error: {
            message: requiredPlan
              ? `${channel} channel requires ${requiredPlan} plan or above. Upgrade to connect.`
              : `${channel} channel is not available on any plan.`,
            code: 'PLAN_LIMIT_REACHED',
            requiredPlan,
          },
        });
        return;
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}

// ── Human takeover ────────────────────────────────────────────────────────────

export function checkHumanTakeover() {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const plan = (req.org?.plan ?? 'solo') as PlanKey;
      const allowed = PLAN_LIMITS[plan]?.humanTakeover ?? false;

      if (!allowed) {
        res.status(403).json({
          error: {
            message: 'Human takeover requires Starter plan or above. Upgrade to use this feature.',
            code: 'PLAN_LIMIT_REACHED',
            requiredPlan: 'starter',
          },
        });
        return;
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}

// ── BYO Key access (Enterprise only) ─────────────────────────────────────────

export function checkByoKeyAccess() {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const plan = (req.org?.plan ?? 'solo') as PlanKey;
      const allowed = PLAN_LIMITS[plan]?.byoApiKey ?? false;

      if (!allowed) {
        res.status(403).json({
          error: {
            message: 'BYO API Key requires Enterprise plan.',
            code: 'PLAN_LIMIT_REACHED',
            requiredPlan: 'enterprise',
          },
        });
        return;
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}

// ── Sub-account limit ─────────────────────────────────────────────────────────

export function checkSubAccountLimit() {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const plan = (req.org?.plan ?? 'solo') as PlanKey;
      const limit = PLAN_LIMITS[plan]?.subAccounts ?? 0;

      if (limit === 0) {
        res.status(403).json({
          error: {
            message: 'Sub-accounts require Pro plan or above.',
            code: 'PLAN_LIMIT_REACHED',
            requiredPlan: 'pro',
          },
        });
        return;
      }

      if (limit === Infinity) {
        next();
        return;
      }

      const result = await query<{ count: string }>(
        'SELECT COUNT(*) as count FROM sub_accounts WHERE parent_organization_id = $1',
        [req.user!.orgId]
      );
      const current = parseInt(result.rows[0]?.count ?? '0', 10);

      if (current >= limit) {
        res.status(403).json({
          error: {
            message: `Sub-account limit reached (${limit}). Upgrade to Enterprise for unlimited.`,
            code: 'PLAN_LIMIT_REACHED',
            limit,
            current,
          },
        });
        return;
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}
