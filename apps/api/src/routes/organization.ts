import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth';
import { orgContext } from '../middleware/orgContext';
import { requireActiveSubscription } from '../middleware/suspension';
import { requireRole } from '../middleware/requireRole';
import { resolveEffectiveRole } from '../middleware/effective-role';
import { validate } from '../middleware/validate';
import { query, systemQuery } from '../config/database';
import { encrypt, decrypt } from '../config/encryption';
import { planLimitsOf, welcomeSurveyPatchSchema, type WelcomeSurveyPatch } from '@gensmart/shared';
import { AppError } from '../middleware/errorHandler';
import * as orgService from '../services/organization.service';
import * as subAccountService from '../services/sub-account.service';
import { cleanSubAccountName } from '../services/sub-account-name';
import { languageFromRequest } from '../utils/language';
import { setRefreshCookie } from '../utils/refresh-cookie';
import * as welcomeSurveyService from '../services/welcome-survey.service';
import { createAnalyticsIdRouter } from './analytics-id';


const router = Router();

// web-58: from a sub-account back to its parent (owner/admin of the parent). Mounted before the
// suspension gate: changing organization changes no data, and a suspended sub-account must not trap the user.
router.post('/switch-to-parent', requireAuth, orgContext, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tokens = await subAccountService.switchToParent(req.user!.userId, req.user!.orgId);
    setRefreshCookie(res, tokens.refreshToken);
    res.json({ accessToken: tokens.accessToken, user: tokens.user });
  } catch (err) {
    next(err);
  }
});

// web-73b: GET/DELETE /analytics-id (client_id de GA4). Antes del control de suspensión: retirar el
// consentimiento no puede depender de que la cuenta esté al día.
// web-81b: solo Dueño o Administrador, como el resto de ajustes de la organización (Miembro → 403)
router.use('/analytics-id', requireAuth, orgContext, requireRole('owner', 'admin'), createAnalyticsIdRouter());

// All org routes require auth
router.use(requireAuth, orgContext, requireActiveSubscription());

const updateOrgSchema = z.object({
  /** web-81b: si viene, tiene que ser la organización de la sesión (se comprueba en la ruta → 400). */
  id: z.string().optional(),
  name: z.string().min(2).max(255).optional(),
  settings: z.record(z.unknown()).optional(),
});

const inviteMemberSchema = z.object({
  email: z.string().email(),
  role: z.enum(['admin', 'member']),
});

const updateRoleSchema = z.object({
  role: z.enum(['admin', 'member']),
});

const createSubAccountSchema = z.object({
  // web-77: sin espacios ni comillas sueltas al inicio y al final (se copian al pegar el nombre)
  name: z.preprocess((v) => (typeof v === 'string' ? cleanSubAccountName(v) : v), z.string().min(2).max(255)),
  label: z.string().min(1).max(100),
});

const removeSubAccountSchema = z.object({
  confirmName: z.string().min(1).max(255),
});

const apiKeysSchema = z.object({
  openai_key: z.string().max(200).optional(),
  anthropic_key: z.string().max(200).optional(),
});

// ── Organization ──
router.get('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const [org, parent] = await Promise.all([
      orgService.getOrganization(req.user!.orgId),
      subAccountService.getParent(req.user!.orgId),
    ]);
    // web-60: si puede pasar a la madre (owner/admin allí, la misma regla de switch-to-parent)
    let canSwitch = false;
    if (parent) {
      const r = await systemQuery('parent-role')<{ role: string }>(
        'SELECT role FROM user_organizations WHERE user_id = $1 AND organization_id = $2',
        [req.user!.userId, parent.id]
      );
      canSwitch = resolveEffectiveRole(null, r.rows[0]?.role ?? null) !== null;
    }
    res.json({ ...org, parent: parent ? { ...parent, canSwitch } : null });
  } catch (err) {
    next(err);
  }
});

router.put(
  '/',
  requireRole('owner', 'admin'),
  validate(updateOrgSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id, ...changes } = req.body as z.infer<typeof updateOrgSchema>;
      // web-81b: la organización sale siempre del token; un `id` distinto en el cuerpo es ambiguo → 400
      if (id !== undefined && id !== req.user!.orgId) {
        throw new AppError(400, 'Organization id does not match the session', 'VALIDATION_ERROR');
      }
      const org = await orgService.updateOrganization(req.user!.orgId, changes);
      res.json(org);
    } catch (err) {
      next(err);
    }
  }
);

// ── Cuestionario de bienvenida (web-37) ──
// Solo el dueño (rol `owner`); los demás reciben 403.
router.get('/onboarding', requireRole('owner'), async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    res.json(await welcomeSurveyService.getWelcomeSurvey(req.user!.orgId, req.user!.role, req.user!.isSuperAdmin ?? false));
  } catch (err) {
    next(err);
  }
});

router.patch(
  '/onboarding',
  requireRole('owner'),
  validate(welcomeSurveyPatchSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const state = await welcomeSurveyService.patchWelcomeSurvey(
        req.user!.orgId,
        req.user!.role,
        req.user!.isSuperAdmin ?? false,
        req.body as WelcomeSurveyPatch
      );
      res.json(state);
    } catch (err) {
      next(err);
    }
  }
);

// ── Members ──
router.get('/members', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const members = await orgService.getMembers(req.user!.orgId);
    res.json(members);
  } catch (err) {
    next(err);
  }
});

router.post(
  '/members/invite',
  requireRole('owner', 'admin'),
  validate(inviteMemberSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      // Idioma inicial: el de quien invita (Accept-Language); se corrige al aceptar en /reset-password
      await orgService.inviteMember(req.user!.orgId, req.user!.userId, { ...req.body, language: languageFromRequest(req) });
      res.status(201).json({ message: 'Invitation sent' });
    } catch (err) {
      next(err);
    }
  }
);

router.put(
  '/members/:userId/role',
  requireRole('owner'),
  validate(updateRoleSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await orgService.updateMemberRole(
        req.user!.orgId,
        req.user!.userId,
        String(req.params['userId']),
        req.body.role
      );
      res.json({ message: 'Role updated' });
    } catch (err) {
      next(err);
    }
  }
);

// web-58: send the invitation again to someone who never signed in
router.post(
  '/members/:userId/resend-invite',
  requireRole('owner', 'admin'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await orgService.resendInvitation(req.user!.orgId, req.user!.userId, String(req.params['userId']));
      res.json({ message: 'Invitation sent' });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/members/:userId',
  requireRole('owner', 'admin'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await orgService.removeMember(req.user!.orgId, req.user!.userId, String(req.params['userId']));
      res.json({ message: 'Member removed' });
    } catch (err) {
      next(err);
    }
  }
);

// ── BYO API Keys (Enterprise only) ──
router.get('/api-keys', requireRole('owner', 'admin'), async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const plan = req.org?.plan ?? 'solo';
    if (!planLimitsOf(plan).byoApiKey) {
      throw new AppError(403, 'BYO API Keys require Enterprise plan', 'PLAN_LIMIT_REACHED');
    }

    const result = await query<{
      byo_openai_key_encrypted: string | null;
      byo_anthropic_key_encrypted: string | null;
    }>(
      'SELECT byo_openai_key_encrypted, byo_anthropic_key_encrypted FROM organizations WHERE id = $1',
      [req.user!.orgId]
    );
    const org = result.rows[0];

    // Return masked keys (last 4 chars only)
    const maskKey = (encrypted: string | null): string | null => {
      if (!encrypted) return null;
      try {
        const raw = decrypt(encrypted);
        return `****${raw.slice(-4)}`;
      } catch {
        return null;
      }
    };

    res.json({
      openai_key: maskKey(org?.byo_openai_key_encrypted ?? null),
      anthropic_key: maskKey(org?.byo_anthropic_key_encrypted ?? null),
      hasOpenaiKey: Boolean(org?.byo_openai_key_encrypted),
      hasAnthropicKey: Boolean(org?.byo_anthropic_key_encrypted),
    });
  } catch (err) {
    next(err);
  }
});

router.put(
  '/api-keys',
  requireRole('owner', 'admin'),
  validate(apiKeysSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const plan = req.org?.plan ?? 'solo';
      if (!planLimitsOf(plan).byoApiKey) {
        throw new AppError(403, 'BYO API Keys require Enterprise plan', 'PLAN_LIMIT_REACHED');
      }

      const { openai_key, anthropic_key } = req.body as z.infer<typeof apiKeysSchema>;

      const updates: string[] = [];
      const values: unknown[] = [];
      let idx = 1;

      if (openai_key !== undefined) {
        updates.push(`byo_openai_key_encrypted = $${idx++}`);
        values.push(openai_key ? encrypt(openai_key) : null);
      }
      if (anthropic_key !== undefined) {
        updates.push(`byo_anthropic_key_encrypted = $${idx++}`);
        values.push(anthropic_key ? encrypt(anthropic_key) : null);
      }

      if (updates.length === 0) {
        res.json({ message: 'No changes' });
        return;
      }

      updates.push(`updated_at = NOW()`);
      values.push(req.user!.orgId);

      await query(
        `UPDATE organizations SET ${updates.join(', ')} WHERE id = $${idx}`,
        values
      );

      res.json({ message: 'API keys updated' });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/organization/api-keys/test — verify a key works
router.post(
  '/api-keys/test',
  requireRole('owner', 'admin'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const plan = req.org?.plan ?? 'solo';
      if (!planLimitsOf(plan).byoApiKey) {
        throw new AppError(403, 'BYO API Keys require Enterprise plan', 'PLAN_LIMIT_REACHED');
      }

      const { type, key } = req.body as { type: 'openai' | 'anthropic'; key?: string };

      // If no key provided, decrypt the stored key
      let testKey = key;
      if (!testKey) {
        const result = await query<{
          byo_openai_key_encrypted: string | null;
          byo_anthropic_key_encrypted: string | null;
        }>(
          'SELECT byo_openai_key_encrypted, byo_anthropic_key_encrypted FROM organizations WHERE id = $1',
          [req.user!.orgId]
        );
        const org = result.rows[0];
        const encrypted = type === 'openai'
          ? org?.byo_openai_key_encrypted
          : org?.byo_anthropic_key_encrypted;
        if (!encrypted) {
          throw new AppError(400, 'No key configured', 'NO_KEY');
        }
        testKey = decrypt(encrypted);
      }

      // Test the key with a minimal API call
      if (type === 'openai') {
        const OpenAI = (await import('openai')).default;
        const client = new OpenAI({ apiKey: testKey });
        await client.models.list();
      } else {
        const Anthropic = (await import('@anthropic-ai/sdk')).default;
        const client = new Anthropic({ apiKey: testKey });
        await client.models.list();
      }

      res.json({ valid: true });
    } catch (err) {
      if ((err as { status?: number })?.status === 401 || (err as { message?: string })?.message?.includes('Invalid API key')) {
        res.status(400).json({ error: { message: 'Invalid API key', code: 'INVALID_KEY' } });
        return;
      }
      next(err);
    }
  }
);

// ── Sub-accounts ──
router.get('/sub-accounts', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const subAccounts = await subAccountService.getSubAccounts(req.user!.orgId);
    res.json(subAccounts);
  } catch (err) {
    next(err);
  }
});

router.post(
  '/sub-accounts',
  requireRole('owner', 'admin'),
  validate(createSubAccountSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const subAccount = await subAccountService.createSubAccount(req.user!.orgId, req.body);
      res.status(201).json(subAccount);
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/sub-accounts/:childOrgId',
  requireRole('owner', 'admin'),
  validate(removeSubAccountSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { confirmName } = req.body as z.infer<typeof removeSubAccountSchema>;
      await subAccountService.removeSubAccount(req.user!.orgId, String(req.params['childOrgId']), confirmName);
      res.json({ message: 'Sub-account removed' });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/sub-accounts/:childOrgId/switch',
  requireRole('owner', 'admin'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      // web-58: also the refresh cookie of the sub-account (before, only an access token: reloading went back)
      const tokens = await subAccountService.switchToSubAccount(
        req.user!.userId,
        req.user!.orgId,
        String(req.params['childOrgId'])
      );
      setRefreshCookie(res, tokens.refreshToken);
      res.json({ accessToken: tokens.accessToken, user: tokens.user });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
