/**
 * Plantillas de WhatsApp (web-48). Montado en /api/whatsapp/templates.
 * El waba_id nunca viene del cliente: sale del whatsapp_config del agente (de la organización).
 */
import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { SUGGESTED_TEMPLATE_KEYS } from '@gensmart/shared';
import { requireAuth } from '../middleware/auth';
import { orgContext } from '../middleware/orgContext';
import { requireRole } from '../middleware/requireRole';
import { validateUUID } from '../middleware/validateUUID';
import { AppError } from '../middleware/errorHandler';
import {
  createSuggestedTemplates,
  createTemplate,
  deleteTemplate,
  editTemplate,
  listTemplateNumbers,
  listTemplates,
} from '../services/whatsapp-templates.service';

const router = Router();
router.use(requireAuth, orgContext);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// GET /api/whatsapp/templates/numbers (cualquier rol): los agentes con WhatsApp conectado (web-48c)
router.get('/numbers', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    res.json({ numbers: await listTemplateNumbers(req.org!.id) });
  } catch (err) {
    next(err);
  }
});

// GET /api/whatsapp/templates?agentId=&refresh=1 (cualquier rol)
router.get('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const agentId = typeof req.query['agentId'] === 'string' ? req.query['agentId'] : '';
    if (!UUID_RE.test(agentId)) throw new AppError(400, 'agentId is required', 'VALIDATION_ERROR');
    const refresh = req.query['refresh'] === '1' || req.query['refresh'] === 'true';
    res.json(await listTemplates(req.org!.id, agentId, { refresh }));
  } catch (err) {
    next(err);
  }
});

const createSchema = z.object({
  agentId: z.string().regex(UUID_RE),
  // Vacío: el servidor lo arma desde el título (web-48c)
  name: z.string().max(512).default(''),
  title: z.string().trim().min(1).max(80).optional().nullable(),
  language: z.string().max(16),
  category: z.string().max(32),
  body: z.string().max(4096),
  footer: z.string().max(512).optional().nullable(),
  examples: z.record(z.string().max(1024)).default({}),
  buttons: z.array(z.string().max(200)).max(10).optional(),
});

// POST /api/whatsapp/templates (owner o admin)
router.post('/', requireRole('owner', 'admin'), async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError(400, 'Invalid template', 'VALIDATION_ERROR');
    const template = await createTemplate(req.org!.id, req.user!.userId, parsed.data);
    res.status(201).json({ template });
  } catch (err) {
    next(err);
  }
});

const suggestedSchema = z.object({
  agentId: z.string().regex(UUID_RE),
  keys: z.array(z.enum(SUGGESTED_TEMPLATE_KEYS)).max(SUGGESTED_TEMPLATE_KEYS.length).optional(),
});

// POST /api/whatsapp/templates/suggested (owner o admin): las sugeridas que faltan (web-48c)
router.post('/suggested', requireRole('owner', 'admin'), async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const parsed = suggestedSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError(400, 'Invalid request', 'VALIDATION_ERROR');
    const result = await createSuggestedTemplates(req.org!.id, req.user!.userId, parsed.data.agentId, parsed.data.keys);
    res.status(result.created.length ? 201 : 200).json(result);
  } catch (err) {
    next(err);
  }
});

const editSchema = z.object({
  title: z.string().trim().min(1).max(80).optional().nullable(),
  category: z.string().max(32),
  body: z.string().max(4096),
  footer: z.string().max(512).optional().nullable(),
  examples: z.record(z.string().max(1024)).default({}),
  buttons: z.array(z.string().max(200)).max(10).optional(),
});

// PATCH /api/whatsapp/templates/:id (owner o admin): corregir una rechazada (web-48c)
router.patch(
  '/:id',
  requireRole('owner', 'admin'),
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = editSchema.safeParse(req.body);
      if (!parsed.success) throw new AppError(400, 'Invalid template', 'VALIDATION_ERROR');
      res.json({ template: await editTemplate(req.org!.id, String(req.params['id']), parsed.data) });
    } catch (err) {
      next(err);
    }
  }
);

// DELETE /api/whatsapp/templates/:id (owner o admin)
router.delete(
  '/:id',
  requireRole('owner', 'admin'),
  validateUUID('id'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await deleteTemplate(req.org!.id, String(req.params['id']));
      res.json({ deleted: true });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
