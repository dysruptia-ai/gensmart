/**
 * Internal endpoints hit by tiendanube-mcp, not by a logged-in GenSmart user
 * — there is no session at install/webhook time, only a shared secret.
 *
 * - POST /provision: right after tiendanube-mcp resolves a store's OAuth
 *   install on its own side (see migration 047_tiendanube-mcp.sql — the
 *   access token itself never reaches GenSmart). Triggers the Dia 3
 *   auto-provisioning sequence: User+Org, magic-link email, Agent from
 *   template, MCP connection.
 * - POST /toggle-tool: on app/suspended|resumed|uninstalled webhooks (Dia 6,
 *   built in parallel). Enables/disables the tiendanube MCP tool without
 *   touching the Organization itself.
 *
 * Auth: shared secret in X-MCP-API-Key, same platform_settings key
 * (`tiendanube_mcp_api_key`) already used in the other direction (GenSmart
 * -> tiendanube-mcp, migration 047 auto_injected_headers). Not mounted under
 * requireAuth/orgContext — there is no GenSmart session in either case.
 */
import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { validate } from '../middleware/validate';
import { rateLimiter } from '../middleware/rateLimiter';
import { languageFromRequest } from '../utils/language';
import {
  provisionTiendanubeStore,
  attachTiendanubeStoreToAgent,
  toggleTiendanubeTool,
  markTiendanubeCustomer,
  verifyInternalProvisioningSecret,
} from '../services/tiendanube-provisioning.service';
import { systemContext } from '../middleware/rlsContext';

const router = Router();
// web-111: llega sin sesión; el servicio busca la organización de la tienda y sigue con su contexto
router.use(systemContext('tiendanube-internal'));

const provisionLimiter = rateLimiter({ windowSeconds: 60, maxRequests: 30, keyPrefix: 'tiendanube-provision' });
const attachLimiter = rateLimiter({ windowSeconds: 60, maxRequests: 30, keyPrefix: 'tiendanube-attach' });
const toggleToolLimiter = rateLimiter({ windowSeconds: 60, maxRequests: 30, keyPrefix: 'tiendanube-toggle-tool' });
// All the stores share tiendanube-mcp's IP and it doesn't retry: a busy sales minute must not lose orders.
const markCustomerLimiter = rateLimiter({ windowSeconds: 60, maxRequests: 300, keyPrefix: 'tiendanube-mark-customer' });

const provisionSchema = z.object({
  storeId: z.string().min(1),
  storeName: z.string().min(1).max(255),
  email: z.string().email(),
  contactName: z.string().min(1).max(255),
});

const attachSchema = z.object({
  storeId: z.string().min(1),
  state: z.string().min(1),
});

const toggleToolSchema = z.object({
  storeId: z.string().min(1),
  enabled: z.boolean(),
});

/** A field we can live without: an unexpected value is ignored instead of rejecting the whole order. */
const lenient = <T extends z.ZodTypeAny>(schema: T) => schema.optional().catch(undefined);

export const markCustomerSchema = z
  .object({
    storeId: z.string().min(1),
    email: lenient(z.string().trim().email()),
    phone: lenient(z.string().trim().min(1)),
    // web-110. Optional: older versions of tiendanube-mcp send only the three fields above
    orderId: lenient(z.union([z.string().trim().min(1).max(100), z.number().int().positive()]).transform(String)),
    total: lenient(z.union([z.string().trim().min(1), z.number()]).pipe(z.coerce.number().nonnegative().max(999_999_999_999))),
    currency: lenient(z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/)),
    paidAt: lenient(z.string().min(1).pipe(z.coerce.date())),
  })
  .refine((data) => data.email || data.phone, {
    message: 'At least one of email or phone is required',
  });

router.post(
  '/provision',
  provisionLimiter,
  validate(provisionSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const providedKey = req.headers['x-mcp-api-key'] as string | undefined;
      const isValid = await verifyInternalProvisioningSecret(providedKey);
      if (!isValid) {
        res.status(401).json({ error: { message: 'Invalid or missing X-MCP-API-Key', code: 'UNAUTHORIZED' } });
        return;
      }

      const result = await provisionTiendanubeStore({ ...req.body, language: languageFromRequest(req) });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }
);

// Called by tiendanube-mcp when the OAuth callback carries `state` (connection
// started from an existing agent's editor). Distinct from /provision: no new
// Organization — the MCP tool is attached to the agent that originated the session.
router.post(
  '/attach',
  attachLimiter,
  validate(attachSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const providedKey = req.headers['x-mcp-api-key'] as string | undefined;
      const isValid = await verifyInternalProvisioningSecret(providedKey);
      if (!isValid) {
        res.status(401).json({ error: { message: 'Invalid or missing X-MCP-API-Key', code: 'UNAUTHORIZED' } });
        return;
      }

      const result = await attachTiendanubeStoreToAgent(req.body.storeId, req.body.state);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }
);

// Called by tiendanube-mcp on app/suspended|resumed|uninstalled webhooks
// (Dia 6, built in parallel) to reflect that state onto the tiendanube MCP
// tool without touching the Organization itself.
router.post(
  '/toggle-tool',
  toggleToolLimiter,
  validate(toggleToolSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const providedKey = req.headers['x-mcp-api-key'] as string | undefined;
      const isValid = await verifyInternalProvisioningSecret(providedKey);
      if (!isValid) {
        res.status(401).json({ error: { message: 'Invalid or missing X-MCP-API-Key', code: 'UNAUTHORIZED' } });
        return;
      }

      const result = await toggleTiendanubeTool(req.body.storeId, req.body.enabled);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }
);

// Called by tiendanube-mcp on order/paid webhooks — moves the matching
// Contacts to funnel_stage='customer', stores the order (id, total, date; no
// address or payment data) and stops their proactive follow-up (web-110).
// Tiendanube stays the system of record for the sale.
router.post(
  '/mark-customer',
  markCustomerLimiter,
  validate(markCustomerSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const providedKey = req.headers['x-mcp-api-key'] as string | undefined;
      const isValid = await verifyInternalProvisioningSecret(providedKey);
      if (!isValid) {
        res.status(401).json({ error: { message: 'Invalid or missing X-MCP-API-Key', code: 'UNAUTHORIZED' } });
        return;
      }

      const result = await markTiendanubeCustomer(req.body);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }
);

export default router;
