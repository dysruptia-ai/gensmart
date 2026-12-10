import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { resolveHandoffConfig } from '@gensmart/shared';
import { requireAuth } from '../middleware/auth';
import { orgContext } from '../middleware/orgContext';
import { requireRole } from '../middleware/requireRole';
import { validateUUID } from '../middleware/validateUUID';
import { AppError } from '../middleware/errorHandler';
import { query } from '../config/database';
import { AGENT_ADMIN_ROLES, isRoleAllowed } from '../services/access-rules';
import { getOrgTimezone } from '../services/conversation-events.service';
import { buildAgentHelpReport, parseAgentHelpPeriod, periodBounds } from '../services/reports.service';
import {
  NOT_CUSTOMER_ASKED_SQL,
  causeEffect,
  causeExamples,
  causeUpdateSchema,
  getCause,
  hasPendingAnalysis,
  isTrainingBlockEdited,
  lastRun,
  listCauses,
  nextVersionNumber,
  planAllowsTraining,
  previewPromptWithRule,
  publishCause,
  setCauseDismissed,
  unpublishCause,
  updateCause,
  versionEffects,
  type CauseRow,
} from '../services/training.service';

/**
 * Entrenamiento (web-54). Leer: todos los roles. Cambiar (editar, publicar, descartar): owner y admin.
 * Todo se busca dentro de la organización del token.
 */
const router = Router();
router.use(requireAuth, orgContext);

function parsePeriod(raw: unknown) {
  const period = parseAgentHelpPeriod(raw ?? '30d');
  if (!period) throw new AppError(400, 'period must be 7d, 30d or 90d', 'VALIDATION_ERROR');
  return period;
}

function formatCause(c: CauseRow) {
  return {
    id: c.id,
    agentId: c.agent_id,
    title: c.title,
    summary: c.summary,
    pattern: c.pattern,
    ruleDraft: c.rule_draft,
    publishedRule: c.published_rule,
    status: c.status,
    publishedVersion: c.published_version,
    publishedAt: c.published_at ? new Date(c.published_at).toISOString() : null,
    dismissedAt: c.dismissed_at ? new Date(c.dismissed_at).toISOString() : null,
    createdAt: new Date(c.created_at).toISOString(),
  };
}

// GET /api/training?agentId=&period=7d|30d|90d
router.get('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const org = req.org!;
    const period = parsePeriod(req.query['period']);
    const rawAgent = req.query['agentId'];
    if (rawAgent !== undefined && (typeof rawAgent !== 'string' || !z.string().uuid().safeParse(rawAgent).success)) {
      throw new AppError(400, 'agentId must be a UUID', 'VALIDATION_ERROR');
    }
    const tz = (await getOrgTimezone(org.id)) ?? 'UTC';
    // Un solo "ahora" para todo el pedido: los dos períodos y la serie se cortan en el mismo instante.
    const now = new Date();
    const agentsRes = await query<{ id: string; name: string; handoff_config: unknown }>(
      'SELECT id, name, handoff_config FROM agents WHERE organization_id = $1 ORDER BY created_at ASC',
      [org.id]
    );
    const canEdit = isRoleAllowed(req.user?.role, AGENT_ADMIN_ROLES);
    const analysisAllowed = planAllowsTraining(org.plan);
    if (rawAgent && !agentsRes.rows.some((a) => a.id === rawAgent)) {
      throw new AppError(404, 'Agent not found', 'AGENT_NOT_FOUND');
    }
    if (agentsRes.rows.length === 0) {
      res.json({ agents: [], agentId: null, timeZone: tz, analysisAllowed, canEdit });
      return;
    }

    // Primero los números de todos (para el selector y el agente por defecto), después los del agente
    const overview = await buildAgentHelpReport({ organizationId: org.id, agentId: (rawAgent as string) ?? null, period, timeZone: tz, now });
    let agentId = rawAgent as string | undefined;
    if (!agentId) {
      agentId = [...agentsRes.rows].sort((a, b) => (overview.helpByAgent[b.id] ?? 0) - (overview.helpByAgent[a.id] ?? 0))[0]!.id;
    }
    const metrics = rawAgent ? overview : await buildAgentHelpReport({ organizationId: org.id, agentId, period, timeZone: tz, now });
    const agent = agentsRes.rows.find((a) => a.id === agentId)!;
    const [causes, versions, run, pending, nextVersion, blockEdited] = await Promise.all([
      analysisAllowed ? listCauses(org.id, agentId, new Date(metrics.period.start), new Date(metrics.period.end)) : Promise.resolve([]),
      analysisAllowed ? versionEffects(org.id, agentId, now) : Promise.resolve([]),
      lastRun(agentId),
      analysisAllowed ? hasPendingAnalysis(org.id, agentId) : Promise.resolve(false),
      nextVersionNumber(agentId),
      analysisAllowed ? isTrainingBlockEdited(org.id, agentId) : Promise.resolve(false),
    ]);
    const { helpByAgent, ...numbers } = metrics;
    res.json({
      agents: agentsRes.rows.map((a) => ({ id: a.id, name: a.name, askedHelp: helpByAgent[a.id] ?? 0 })),
      agentId,
      agentName: agent.name,
      timeZone: tz,
      analysisAllowed,
      canEdit,
      handoffEnabled: resolveHandoffConfig(agent.handoff_config).enabled,
      lastRunAt: run.lastRunAt,
      pendingAnalysis: pending,
      nextVersion,
      trainingBlockEdited: blockEdited,
      metrics: numbers,
      causes,
      versions,
    });
  } catch (err) {
    next(err);
  }
});

async function requireCausePlan(plan: string): Promise<void> {
  if (!planAllowsTraining(plan)) throw new AppError(403, 'Training requires the Starter plan or higher', 'PLAN_LIMIT');
}

// GET /api/training/causes/:id?period=
router.get('/causes/:id', validateUUID('id'), async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const org = req.org!;
    await requireCausePlan(org.plan);
    const period = parsePeriod(req.query['period']);
    const cause = await getCause(org.id, String(req.params['id']));
    const tz = (await getOrgTimezone(org.id)) ?? 'UTC';
    const b = periodBounds(period, tz);
    const [examples, effect, count] = await Promise.all([
      causeExamples(org.id, cause.id, b.start, b.end),
      cause.published_at ? causeEffect(cause.id, new Date(cause.published_at)) : Promise.resolve(null),
      query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM training_cause_events te JOIN conversation_events e ON e.id = te.event_id
         WHERE te.cause_id = $1 AND te.created_at >= $2 AND te.created_at < $3 AND ${NOT_CUSTOMER_ASKED_SQL}`,
        [cause.id, b.start.toISOString(), b.end.toISOString()]
      ),
    ]);
    res.json({ cause: formatCause(cause), count: count.rows[0]?.n ?? 0, examples, effect });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/training/causes/:id { title?, ruleDraft? }
router.patch(
  '/causes/:id',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await requireCausePlan(req.org!.plan);
      const parsed = causeUpdateSchema.safeParse(req.body ?? {});
      if (!parsed.success) throw new AppError(400, 'Validation error', 'VALIDATION_ERROR', { issues: parsed.error.errors });
      const cause = await updateCause(req.org!.id, String(req.params['id']), parsed.data);
      res.json({ cause: formatCause(cause) });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/training/causes/:id/publish { title?, ruleDraft? }
router.post(
  '/causes/:id/publish',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await requireCausePlan(req.org!.plan);
      const parsed = causeUpdateSchema.safeParse(req.body ?? {});
      if (!parsed.success) throw new AppError(400, 'Validation error', 'VALIDATION_ERROR', { issues: parsed.error.errors });
      const r = await publishCause(req.org!.id, String(req.params['id']), req.user!.userId, parsed.data);
      res.json({ cause: formatCause(r.cause), version: r.version, edited: r.edited });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/training/causes/:id/unpublish → quita la regla del prompt y publica una versión nueva
router.post(
  '/causes/:id/unpublish',
  requireRole(...AGENT_ADMIN_ROLES),
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await requireCausePlan(req.org!.plan);
      const r = await unpublishCause(req.org!.id, String(req.params['id']), req.user!.userId);
      res.json({ cause: formatCause(r.cause), version: r.version, edited: r.edited });
    } catch (err) {
      next(err);
    }
  }
);

for (const [path, dismissed] of [
  ['dismiss', true],
  ['restore', false],
] as const) {
  router.post(
    `/causes/:id/${path}`,
    requireRole(...AGENT_ADMIN_ROLES),
    validateUUID('id'),
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        await requireCausePlan(req.org!.plan);
        const cause = await setCauseDismissed(req.org!.id, String(req.params['id']), dismissed);
        res.json({ cause: formatCause(cause) });
      } catch (err) {
        next(err);
      }
    }
  );
}

const previewSchema = z.object({ ruleDraft: z.string().trim().min(1).max(1000), title: z.string().trim().min(1).max(80).optional() }).strict();

// POST /api/training/causes/:id/preview-prompt { ruleDraft, title? } → el prompt con la regla, sin guardar
router.post('/causes/:id/preview-prompt', validateUUID('id'), async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    await requireCausePlan(req.org!.plan);
    const parsed = previewSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new AppError(400, 'Validation error', 'VALIDATION_ERROR', { issues: parsed.error.errors });
    const systemPrompt = await previewPromptWithRule(req.org!.id, String(req.params['id']), parsed.data.ruleDraft, parsed.data.title);
    res.json({ systemPrompt });
  } catch (err) {
    next(err);
  }
});

export default router;
