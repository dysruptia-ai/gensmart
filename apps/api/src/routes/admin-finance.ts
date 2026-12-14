/**
 * web-83: Admin › Finanzas. Montado en routes/admin.ts (`/api/admin/finance`, ya con requireAuth +
 * requireSuperAdmin). Todo es solo lectura (GET): no cambia la base ni Stripe.
 * - GET /summary            MRR, ARR, movimientos, ingresos, clientes, costo de IA, comisiones y margen
 * - GET /organizations      tabla por organización (paginada, ordenable, filtros) + top 10 más costosos
 * - GET /organizations.csv  la misma tabla en CSV (sin datos personales de clientes finales)
 * - GET /ai-costs           costo por organización → agente → modelo y serie diaria
 * - GET /ai-costs.csv       lo mismo en CSV
 * - GET /partners           por socio: referidos, MRR referido, comisiones y neto
 * - GET /health             riesgo de baja, pruebas sin activar, agentes activos, cupo y derivaciones
 * - GET /cohorts            retención mensual por mes de registro
 * - GET /partner-options    socios para el filtro
 * Filtros comunes (zod): from, to (AAAA-MM-DD, zona America/Bogota; por defecto el mes en curso), plan, partnerId.
 */
import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { AppError } from '../middleware/errorHandler';
import {
  aiCostRows,
  allOrgFinance,
  financeFiltersSchema,
  getAiCosts,
  getCohorts,
  getHealth,
  getPartners,
  getSummary,
  listOrgFinance,
  orgListSchema,
  partnerOptions,
} from '../services/admin-finance.service';
import { periodRange, toCsv } from '../services/admin-finance-calc';

const router = Router();

type Handler = (req: Request, res: Response) => Promise<void>;
const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction): void => {
  fn(req, res).catch(next);
};

function parse<S extends z.ZodTypeAny>(schema: S, req: Request): z.infer<S> {
  const r = schema.safeParse(req.query);
  if (!r.success) {
    throw new AppError(400, r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '), 'VALIDATION_ERROR');
  }
  return r.data;
}

function sendCsv(res: Response, name: string, csv: string): void {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.setHeader('Cache-Control', 'no-store');
  // BOM: Excel abre bien las tildes
  res.send(`\uFEFF${csv}`);
}

router.get('/summary', wrap(async (req, res) => {
  res.json(await getSummary(parse(financeFiltersSchema, req)));
}));

router.get('/organizations', wrap(async (req, res) => {
  res.json(await listOrgFinance(parse(orgListSchema, req)));
}));

router.get('/organizations.csv', wrap(async (req, res) => {
  const q = parse(orgListSchema, req);
  const range = periodRange(q.from, q.to);
  const rows = await allOrgFinance(q);
  const csv = toCsv(
    ['organization_id', 'organization', 'plan', 'interval', 'status', 'partner', 'mrr_usd', 'net_revenue_usd', 'ai_cost_usd',
      'ai_cost_percent_of_plan', 'commission_usd', 'margin_usd', 'margin_percent', 'byo_key', 'messages_used_this_month',
      'messages_limit', 'messages_percent', 'conversations', 'last_use_at'],
    rows.map((r) => [r.id, r.name, r.plan, r.interval, r.status, r.partner?.name ?? '', r.mrrUsd, r.netRevenueUsd, r.aiCostUsd,
      r.aiCostPercentOfPlan, r.commissionUsd, r.marginUsd, r.marginPercent, r.byo ? 'yes' : 'no', r.messagesUsed,
      r.messagesLimit, r.messagesPercent, r.conversations, r.lastUseAt])
  );
  sendCsv(res, `gensmart-finance-organizations-${range.from}-${range.to}.csv`, csv);
}));

router.get('/ai-costs', wrap(async (req, res) => {
  res.json(await getAiCosts(parse(financeFiltersSchema, req)));
}));

router.get('/ai-costs.csv', wrap(async (req, res) => {
  const f = parse(financeFiltersSchema, req);
  const range = periodRange(f.from, f.to);
  const rows = await aiCostRows(f, new Date(), 50000);
  const csv = toCsv(
    ['organization_id', 'organization', 'agent_id', 'agent', 'model', 'byo_key', 'responses', 'input_tokens', 'cache_read_tokens',
      'cache_write_tokens', 'output_tokens', 'cost_usd', 'cost_per_response_usd'],
    rows.map((r) => [r.organizationId, r.organizationName, r.agentId, r.agentName, r.model, r.byo ? 'yes' : 'no', r.responses,
      r.inputTokens, r.cacheReadTokens, r.cacheWriteTokens, r.outputTokens, r.costUsd, r.costPerResponseUsd])
  );
  sendCsv(res, `gensmart-finance-ai-costs-${range.from}-${range.to}.csv`, csv);
}));

router.get('/partners', wrap(async (req, res) => {
  res.json(await getPartners(parse(financeFiltersSchema, req)));
}));

router.get('/health', wrap(async (req, res) => {
  res.json(await getHealth(parse(financeFiltersSchema, req)));
}));

router.get('/cohorts', wrap(async (req, res) => {
  res.json(await getCohorts(parse(financeFiltersSchema, req)));
}));

router.get('/partner-options', wrap(async (_req, res) => {
  res.json(await partnerOptions());
}));

export default router;
