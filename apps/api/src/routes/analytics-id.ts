/**
 * web-73b: `client_id` de GA4 de la organización (organizations.ga_client_id).
 * - GET  → `{ hasGaClientId }`: solo si hay uno, nunca el valor.
 * - DELETE → 204, idempotente: lo usa la web cuando se retira o rechaza la analítica.
 * Se monta en /organization/analytics-id DESPUÉS de requireAuth + orgContext y ANTES del control de suspensión
 * (retirar el consentimiento no puede depender de que la cuenta esté al día).
 */
import { Router, Request, Response, NextFunction } from 'express';
import { clearGaClientId, hasGaClientId } from '../services/ga4-purchase.service';

export interface AnalyticsIdDeps {
  has: (orgId: string) => Promise<boolean>;
  clear: (orgId: string) => Promise<void>;
}

export function createAnalyticsIdRouter(deps: AnalyticsIdDeps = { has: hasGaClientId, clear: clearGaClientId }): Router {
  const router = Router();
  router.get('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      res.json({ hasGaClientId: await deps.has(req.user!.orgId) });
    } catch (err) {
      next(err);
    }
  });
  router.delete('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await deps.clear(req.user!.orgId);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });
  return router;
}
