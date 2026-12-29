import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { validateAdminPresets } from '@gensmart/shared';
import { requireAuth } from '../middleware/auth';
import { requireSuperAdmin } from '../middleware/superAdmin';
import { systemContext } from '../middleware/rlsContext';
import { validate } from '../middleware/validate';
import { query, getClient } from '../config/database';
import type { PoolClient } from 'pg';
import { emitToFamily, isSubAccount, syncSubAccountsFromParent } from '../services/billing-family.service';
import * as platformSettings from '../services/platform-settings.service';
import * as mcpProviders from '../services/mcp-providers.service';
import { assertNoSubAccounts, performAccountDeletion } from '../services/account-deletion.service';
import { AppError } from '../middleware/errorHandler';
import { requireUuidParam } from '../middleware/uuidParam';
import { env } from '../config/env';
import adminNewsletterRouter from './admin-newsletter';
import adminPartnersRouter from './admin-partners';
import adminFinanceRouter from './admin-finance';
import {
  countByStatus,
  getOrganizationSummary,
  listSubAccounts,
  monthlyMessages,
  isMemberOf,
  listMembers,
  listOrganizations,
  listQuerySchema,
  SQL_ORG_STATUS,
} from '../services/admin-orgs.service';
import {
  ADMIN_PLANS,
  SQL_ASSIGN_DEFINITIVE_PLAN,
  assignDefinitivePlan,
  type AdminPlanDeps,
  type AssignPlanRow,
} from '../services/admin-plan.service';
import {
  SQL_MARK_INTERNAL,
  SQL_UNMARK_INTERNAL,
  setInternalAccount,
  type InternalAccountDeps,
  type InternalChangeRow,
} from '../services/internal-account.service';
import { stripe } from '../config/stripe';
import {
  SQL_ADMIN_SUSPEND,
  SQL_ADMIN_UNSUSPEND,
  SUSPENSION_REASON_MAX,
  runInFamilyTransaction,
  suspendOrganization,
  unsuspendOrganization,
  type AdminSuspensionDeps,
  type SuspendRow,
  type UnsuspendRow,
} from '../services/admin-suspension.service';
import { getAdminProactive } from '../services/admin-proactive.service';
import { orgOwnedByApprovedPartner, toPartnerPlan } from '../services/partner-plan.service';

const router = Router();

// All admin routes require auth + super admin
router.use(requireAuth);
router.use(requireSuperAdmin);
// web-111: Admin trabaja con todas las organizaciones
router.use(systemContext('admin'));

// Organization ids are UUIDs: anything else is a 404 before it reaches the database (GET, PUT plan,
// DELETE, reset-2fa). Scoped to /organizations/:id because /mcp-providers/:id uses slugs.
router.use('/organizations/:id', requireUuidParam('id', 'Organization not found'));

// Newsletter del blog (web-63): suscriptores y campañas
router.use('/newsletter', adminNewsletterRouter);

// Socios (web-65): solicitudes, condiciones, comisiones, pagos y directorio
router.use('/partners', adminPartnersRouter);

// Finanzas y KPIs (web-83): solo lectura
router.use('/finance', adminFinanceRouter);

// ─── Platform Settings ───────────────────────────────────────

// GET /api/admin/proactive — web-103: uso y costo del seguimiento proactivo (30 días, toda la plataforma)
router.get('/proactive', async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    res.json(await getAdminProactive());
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/settings — List all platform settings (masked)
router.get(
  '/settings',
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const settings = await platformSettings.getAllSettings();
      res.json(settings);
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/admin/settings/all — All settings with category metadata for dynamic UI
// Encrypted values never leave the server — only has_value flag is returned.
router.get(
  '/settings/all',
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const settings = await platformSettings.getAllSettingsWithMeta();
      res.json(settings);
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/admin/settings/:key — Get single setting
router.get(
  '/settings/:key',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const setting = await platformSettings.getSetting(String(req.params['key']));
      if (!setting) {
        res.status(404).json({ error: { message: 'Setting not found', code: 'NOT_FOUND' } });
        return;
      }
      res.json(setting);
    } catch (err) {
      next(err);
    }
  }
);

// PUT /api/admin/settings/:key — Update setting value
const updateSettingSchema = z.object({
  value: z.string(),
});

router.put(
  '/settings/:key',
  validate(updateSettingSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const key = String(req.params['key']);
      // web-61: la prueba gratis es un número de días (el registro usa parseInt y cae a 15 si no es > 0)
      if (key === 'trial_duration_days' && !/^\d+$/.test(req.body.value.trim())) {
        throw new AppError(400, 'Trial days must be a whole number between 1 and 90', 'VALIDATION_ERROR');
      }
      if (key === 'trial_duration_days') {
        const days = parseInt(req.body.value, 10);
        if (days < 1 || days > 90) {
          throw new AppError(400, 'Trial days must be a whole number between 1 and 90', 'VALIDATION_ERROR');
        }
        req.body.value = String(days);
      }
      // web-99: interruptor global del seguimiento proactivo: solo 'true' o 'false'
      if (key === 'proactive_followups_enabled') {
        const v = req.body.value.trim();
        if (v !== 'true' && v !== 'false') {
          throw new AppError(400, 'proactive_followups_enabled must be true or false', 'VALIDATION_ERROR');
        }
        req.body.value = v;
      }
      // web-99b: tiempos por objetivo (JSON). Vacío = los valores por defecto del código ("Restaurar").
      if (key === 'proactive_presets') {
        const v = req.body.value.trim();
        if (v) {
          let parsedJson: unknown;
          try {
            parsedJson = JSON.parse(v);
          } catch {
            throw new AppError(400, 'proactive_presets must be JSON', 'INVALID_CADENCE', { errors: [{ objective: '*', field: 'cadence', code: 'invalid' }] });
          }
          const errors = validateAdminPresets(parsedJson);
          if (errors.length) throw new AppError(400, 'Invalid follow-up timing', 'INVALID_CADENCE', { errors });
          req.body.value = JSON.stringify(parsedJson);
        } else {
          req.body.value = '';
        }
      }
      // setSettingValue guarda quién y cuándo (updated_by / updated_at) e invalida la caché de la clave
      await platformSettings.setSettingValue(
        String(req.params['key']),
        req.body.value,
        req.user!.userId
      );
      if (key === 'proactive_presets') {
        // web-99b: invalida la caché (setSettingValue) y reprograma lo pendiente de los agentes en modo preset
        const { rescheduleFollowups } = await import('../services/proactive-followup.service');
        await rescheduleFollowups(null);
        console.log(`[admin] proactive_presets updated by admin ${req.user!.userId}: ${req.body.value || '(defaults)'}`);
      }
      if (key === 'proactive_followups_enabled') {
        console.log(`[admin] proactive_followups_enabled = ${req.body.value} by admin ${req.user!.userId}`);
      }
      res.json({ message: 'Setting updated successfully' });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/admin/settings/test-whatsapp — Test WhatsApp token validity
router.post(
  '/settings/test-whatsapp',
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const token = await platformSettings.getWhatsAppToken();
      if (!token) {
        res.json({ valid: false, error: 'No WhatsApp token configured' });
        return;
      }
      const result = await platformSettings.testWhatsAppToken(token);
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

// ─── Organizations Management ────────────────────────────────

// GET /api/admin/organizations — List all orgs
// web-61: filtros `plan`, `status` y `sort` (zod), estado con una sola regla (admin-orgs.service),
// mensajes del mes desde Redis y personas desde user_organizations.
router.get(
  '/organizations',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = listQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        throw new AppError(400, parsed.error.issues[0]?.message ?? 'Invalid query', 'VALIDATION_ERROR');
      }
      res.json(await listOrganizations(parsed.data));
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/admin/organizations/:id — Org detail
router.get(
  '/organizations/:id',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const orgId = String(req.params['id']);

      const orgResult = await query<{
        id: string;
        name: string;
        slug: string;
        plan: string;
        subscription_status: string;
        stripe_customer_id: string | null;
        stripe_subscription_id: string | null;
        current_period_start: string | null;
        current_period_end: string | null;
        trial_ends_at: string | null;
        is_suspended: boolean;
        settings: Record<string, unknown>;
        created_at: string;
        billing_source: string;
        suspended_by_admin_at: string | null;
        suspended_by_admin_reason: string | null;
        suspended_by_admin_name: string | null;
        suspended_by_admin_email: string | null;
      }>(
        `SELECT o.id, o.name, o.slug, o.plan, o.subscription_status, o.stripe_customer_id,
                o.stripe_subscription_id, o.current_period_start, o.current_period_end,
                o.trial_ends_at, o.is_suspended, o.settings, o.created_at, o.billing_source,
                o.suspended_by_admin_at, o.suspended_by_admin_reason,
                su.name AS suspended_by_admin_name, su.email AS suspended_by_admin_email
         FROM organizations o
         LEFT JOIN users su ON su.id = o.suspended_by_admin_user_id
         WHERE o.id = $1`,
        [orgId]
      );

      if (orgResult.rows.length === 0) {
        res.status(404).json({ error: { message: 'Organization not found', code: 'NOT_FOUND' } });
        return;
      }

      const {
        suspended_by_admin_at: suspendedByAdminAt,
        suspended_by_admin_reason: suspendedByAdminReason,
        suspended_by_admin_name: suspendedByAdminName,
        suspended_by_admin_email: suspendedByAdminEmail,
        ...org
      } = orgResult.rows[0]!;

      // web-61: las personas son los miembros (user_organizations), no users.organization_id
      const [members, summary, children] = await Promise.all([
        listMembers(orgId),
        getOrganizationSummary(orgId),
        listSubAccounts(orgId),
      ]);

      // Agents
      const agentsResult = await query<{
        id: string;
        name: string;
        status: string;
        llm_provider: string;
        llm_model: string;
        channels: unknown;
        inbox_paused_at: string | null;
        partner_demo_of: string | null;
        created_at: string;
      }>(
        `SELECT id, name, status, llm_provider, llm_model, channels, inbox_paused_at, partner_demo_of, created_at
         FROM agents WHERE organization_id = $1 ORDER BY created_at DESC`,
        [orgId]
      );

      res.json({
        organization: {
          ...org,
          subscriptionStatus: org.subscription_status,
          stripeCustomerId: org.stripe_customer_id,
          stripeSubscriptionId: org.stripe_subscription_id,
          currentPeriodStart: org.current_period_start,
          currentPeriodEnd: org.current_period_end,
          trialEndsAt: org.trial_ends_at,
          isSuspended: org.is_suspended,
          // web-88: 'internal' = cuenta de GenSmart sin cobro
          billingSource: org.billing_source,
          // web-92: suspensión manual desde Admin (motivo interno, quién y cuándo)
          manualSuspension: suspendedByAdminAt
            ? {
                at: suspendedByAdminAt,
                reason: suspendedByAdminReason ?? '',
                by: suspendedByAdminName ?? suspendedByAdminEmail ?? null,
              }
            : null,
          status: summary?.status ?? 'assigned',
          firstChargeAt: summary?.firstChargeAt ?? null,
          cancelAt: summary?.cancelAt ?? null,
          parent: summary?.parent ?? null,
          // web-61b: nombre, plan heredado y mensajes del mes de cada subcuenta
          subAccounts: children.map((c) => ({ id: c.id, name: c.name, plan: c.plan, messagesUsed: c.messagesUsed })),
          deletionScheduledAt: summary?.deletionScheduledAt ?? null,
          messagesUsed: summary?.messagesUsed ?? 0,
          familyMessagesUsed: summary?.familyMessagesUsed ?? null,
          // web-76c: costo IA estimado del mes (la misma suma que la lista)
          aiCostUsd: summary?.aiCostUsd ?? 0,
          aiCostPercent: summary?.aiCostPercent ?? null,
          stripeDashboardBase: env.STRIPE_SECRET_KEY.startsWith('sk_test_')
            ? 'https://dashboard.stripe.com/test'
            : 'https://dashboard.stripe.com',
        },
        users: members,
        agents: agentsResult.rows.map((a) => ({
          id: a.id,
          name: a.name,
          status: a.status,
          llmProvider: a.llm_provider,
          llmModel: a.llm_model,
          channels: a.channels,
          // web-61b: pausado en la Bandeja (web-45), como lo ve el cliente en Agentes
          inboxPausedAt: a.inbox_paused_at,
          // web-65: agente de demo de un socio (etiqueta "Demo")
          partnerDemoOf: a.partner_demo_of,
          createdAt: a.created_at,
        })),
      });
    } catch (err) {
      next(err);
    }
  }
);

// PUT /api/admin/organizations/:id/plan — Assign a definitive plan manually
// One statement: plan + trial cleared + reactivated + audit row (services/admin-plan.service.ts).
const changePlanSchema = z.object({
  plan: z.enum(ADMIN_PLANS),
});

const adminPlanDeps: AdminPlanDeps = {
  // web-60: el plan y la reactivación llegan a sus subcuentas en la misma transacción
  assign: async (plan, orgId, adminUserId) => {
    const client = await getClient();
    try {
      await client.query('BEGIN');
      const r = await client.query<AssignPlanRow>(SQL_ASSIGN_DEFINITIVE_PLAN, [plan, orgId, adminUserId]);
      if (r.rows[0]) await syncSubAccountsFromParent(orgId, client);
      await client.query('COMMIT');
      return r.rows[0] ?? null;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  },
  emitReactivated: (orgId) => {
    void emitToFamily(orgId, 'org:reactivated', {});
  },
  log: { info: (msg) => console.info(msg) },
};

router.put(
  '/organizations/:id/plan',
  validate(changePlanSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { plan } = req.body as z.infer<typeof changePlanSchema>;
      // web-60: una subcuenta usa el plan de su madre; se cambia en la madre
      const targetId = String(req.params['id']);
      if (/^[0-9a-f-]{36}$/i.test(targetId) && (await isSubAccount(targetId))) {
        throw new AppError(409, 'This sub-account uses the plan of its parent account', 'SUB_ACCOUNT_USES_PARENT_PLAN');
      }
      const outcome = await assignDefinitivePlan(
        { orgId: String(req.params['id']), plan, adminUserId: req.user!.userId },
        adminPlanDeps
      );
      if (outcome.kind === 'not_found') throw new AppError(404, 'Organization not found', 'NOT_FOUND');
      res.json({
        message: `Plan updated to ${outcome.plan}`,
        plan: outcome.plan,
        trialCleared: outcome.trialCleared,
        reactivated: outcome.reactivated,
        ...(outcome.warning ? { warning: outcome.warning } : {}),
      });
    } catch (err) {
      next(err);
    }
  }
);

// PUT /api/admin/organizations/:id/internal — web-88: marcar o desmarcar como cuenta interna (sin cobro)
// Solo superadmin (router). Marcar exige que Stripe no tenga una suscripción viva; limpia los datos de la
// suscripción guardados, quita prueba y suspensión, asigna el plan y registra `admin_internal_account`.
const internalSchema = z.object({
  internal: z.boolean(),
  plan: z.enum(ADMIN_PLANS).optional(),
});

async function inTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

const internalDeps: InternalAccountDeps = {
  load: async (orgId) => {
    const r = await query<{ id: string; billing_source: string; stripe_subscription_id: string | null; is_sub: boolean }>(
      `SELECT o.id, o.billing_source, o.stripe_subscription_id,
              EXISTS (SELECT 1 FROM sub_accounts sa WHERE sa.child_organization_id = o.id) AS is_sub
         FROM organizations o WHERE o.id = $1`,
      [orgId]
    );
    const row = r.rows[0];
    return row
      ? { id: row.id, billingSource: row.billing_source, stripeSubscriptionId: row.stripe_subscription_id, isSubAccount: row.is_sub }
      : null;
  },
  stripeStatus: async (subscriptionId) => {
    try {
      return (await stripe.subscriptions.retrieve(subscriptionId)).status;
    } catch (err) {
      // Stripe ya no la tiene: no hay nada que cobrar
      if ((err as { code?: string }).code === 'resource_missing') return null;
      throw err;
    }
  },
  mark: (plan, orgId, adminUserId, expectedSubId) =>
    inTransaction(async (client) => {
      const r = await client.query<InternalChangeRow>(SQL_MARK_INTERNAL, [plan, orgId, adminUserId, expectedSubId]);
      if (r.rows[0]?.updated) await syncSubAccountsFromParent(orgId, client);
      return r.rows[0] ?? null;
    }),
  unmark: (orgId, adminUserId) =>
    inTransaction(async (client) => (await client.query<InternalChangeRow>(SQL_UNMARK_INTERNAL, [orgId, adminUserId])).rows[0] ?? null),
  emitReactivated: (orgId) => {
    void emitToFamily(orgId, 'org:reactivated', {});
  },
  log: { info: (msg) => console.info(msg) },
};

router.put(
  '/organizations/:id/internal',
  validate(internalSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { internal, plan } = req.body as z.infer<typeof internalSchema>;
      const out = await setInternalAccount(
        { orgId: String(req.params['id']), internal, plan, adminUserId: req.user!.userId },
        internalDeps
      );
      switch (out.kind) {
        case 'not_found':
          throw new AppError(404, 'Organization not found', 'NOT_FOUND');
        case 'sub_account':
          throw new AppError(409, 'This sub-account uses the plan of its parent account', 'SUB_ACCOUNT_USES_PARENT_PLAN');
        case 'already':
          throw new AppError(409, out.internal ? 'Already an internal account' : 'Not an internal account', 'INTERNAL_UNCHANGED');
        case 'not_stripe':
          throw new AppError(409, `Billing is managed by ${out.billingSource}`, 'NOT_STRIPE_BILLING');
        case 'stripe_active':
          throw new AppError(409, 'Cancel the Stripe subscription first', 'STRIPE_SUBSCRIPTION_ACTIVE');
        case 'stripe_unreachable':
          throw new AppError(502, 'Could not check the subscription in Stripe. Try again.', 'STRIPE_UNAVAILABLE');
        case 'conflict':
          throw new AppError(409, 'The organization changed meanwhile. Reload and try again.', 'CONFLICT');
        case 'ok':
          res.json({ internal: out.internal, plan: out.plan, reactivated: out.reactivated });
      }
    } catch (err) {
      next(err);
    }
  }
);

// POST/DELETE /api/admin/organizations/:id/suspension — web-92: suspensión manual (solo superadmin, router).
// No toca Stripe. Ver services/admin-suspension.service.ts y la migración 112.
const suspendSchema = z.object({
  reason: z.string().trim().min(1).max(SUSPENSION_REASON_MAX),
});

const suspensionDeps: AdminSuspensionDeps = {
  suspend: (orgId, reason, adminUserId) =>
    runInFamilyTransaction<SuspendRow>(getClient, SQL_ADMIN_SUSPEND, [orgId, reason, adminUserId], orgId, syncSubAccountsFromParent),
  unsuspend: (orgId, adminUserId) =>
    runInFamilyTransaction<UnsuspendRow>(getClient, SQL_ADMIN_UNSUSPEND, [orgId, adminUserId], orgId, syncSubAccountsFromParent),
  movePartnerTrial: async (orgId) => {
    if (!(await orgOwnedByApprovedPartner(orgId))) return false;
    await toPartnerPlan(orgId);
    return true;
  },
  emit: (orgId, event, payload) => {
    void emitToFamily(orgId, event, payload);
  },
  log: { info: (msg) => console.info(msg) },
};

router.post(
  '/organizations/:id/suspension',
  validate(suspendSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { reason } = req.body as z.infer<typeof suspendSchema>;
      const out = await suspendOrganization({ orgId: String(req.params['id']), reason, adminUserId: req.user!.userId }, suspensionDeps);
      switch (out.kind) {
        case 'not_found':
          throw new AppError(404, 'Organization not found', 'NOT_FOUND');
        case 'invalid_reason':
          throw new AppError(400, 'A reason is required', 'VALIDATION_ERROR');
        case 'already':
          throw new AppError(409, 'The organization is already suspended by an admin', 'ALREADY_SUSPENDED');
        case 'ok':
          res.json({ suspended: true });
      }
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/organizations/:id/suspension',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const out = await unsuspendOrganization({ orgId: String(req.params['id']), adminUserId: req.user!.userId }, suspensionDeps);
      switch (out.kind) {
        case 'not_found':
          throw new AppError(404, 'Organization not found', 'NOT_FOUND');
        case 'not_suspended':
          throw new AppError(409, 'The organization has no manual suspension', 'NOT_SUSPENDED_BY_ADMIN');
        case 'ok':
          res.json({ suspended: out.stillSuspended, billingReason: out.billingReason });
      }
    } catch (err) {
      next(err);
    }
  }
);

// DELETE /api/admin/organizations/:id — Permanently delete an organization (super admin cleanup tool)
const deleteOrgSchema = z.object({
  confirmName: z.string().min(1).max(255),
});

router.delete(
  '/organizations/:id',
  validate(deleteOrgSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const orgId = String(req.params['id']);
      const { confirmName } = req.body as z.infer<typeof deleteOrgSchema>;

      const orgResult = await query<{ name: string }>(
        'SELECT name FROM organizations WHERE id = $1',
        [orgId]
      );
      const org = orgResult.rows[0];
      if (!org) {
        res.status(404).json({ error: { message: 'Organization not found', code: 'NOT_FOUND' } });
        return;
      }

      if (confirmName.trim().toLowerCase() !== org.name.trim().toLowerCase()) {
        res.status(400).json({
          error: { message: 'Organization name does not match', code: 'CONFIRMATION_REQUIRED' },
        });
        return;
      }

      await assertNoSubAccounts(orgId);
      await performAccountDeletion(orgId);
      res.json({ deleted: true });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/admin/organizations/:id/reset-2fa — Reset 2FA for a user
const reset2FASchema = z.object({
  userId: z.string().uuid(),
});

router.post(
  '/organizations/:id/reset-2fa',
  validate(reset2FASchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { userId } = req.body as { userId: string };
      const orgId = String(req.params['id']);

      // Verify user belongs to this org
      // web-61: cualquier persona con acceso (miembro), como la lista de Personas
      if (!(await isMemberOf(userId, orgId))) {
        res.status(404).json({ error: { message: 'User not found in this organization', code: 'NOT_FOUND' } });
        return;
      }

      // Reset 2FA
      await query(
        `UPDATE users SET totp_enabled = FALSE, totp_secret_encrypted = NULL, updated_at = NOW() WHERE id = $1`,
        [userId]
      );

      // Delete backup codes
      await query('DELETE FROM backup_codes WHERE user_id = $1', [userId]);

      res.json({ message: '2FA reset successfully' });
    } catch (err) {
      next(err);
    }
  }
);

// ─── Platform Dashboard ──────────────────────────────────────

// GET /api/admin/dashboard/stats — Platform-wide metrics
router.get(
  '/dashboard/stats',
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const [orgsCount, agentsCount, activeAgents, usersCount] = await Promise.all([
        query<{ count: string }>('SELECT COUNT(*) as count FROM organizations'),
        query<{ count: string }>('SELECT COUNT(*) as count FROM agents'),
        query<{ count: string }>("SELECT COUNT(*) as count FROM agents WHERE status = 'active'"),
        query<{ count: string }>('SELECT COUNT(*) as count FROM users'),
      ]);

      // Messages today
      const today = new Date().toISOString().split('T')[0];
      const msgsToday = await query<{ count: string }>(
        `SELECT COUNT(*) as count FROM messages WHERE created_at >= $1::date`,
        [today]
      );

      // Messages this month
      const now = new Date();
      const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
      const msgsMonth = await query<{ count: string }>(
        `SELECT COUNT(*) as count FROM messages WHERE created_at >= $1::date`,
        [monthStart]
      );

      // Conversations today
      const convsToday = await query<{ count: string }>(
        `SELECT COUNT(*) as count FROM conversations WHERE created_at >= $1::date`,
        [today]
      );

      // web-61b: lo que cuenta contra el plan (contadores de Redis de todas las organizaciones, un MGET).
      // messagesToday/ThisMonth son todos los mensajes intercambiados (cliente, IA, equipo y sistema).
      const allOrgIds = (await query<{ id: string }>('SELECT id FROM organizations')).rows.map((r) => r.id);
      const planCounts = await monthlyMessages(allOrgIds);
      let messagesCountedThisMonth = 0;
      for (const n of planCounts.values()) messagesCountedThisMonth += n;

      // web-61: estados (la misma regla de la lista), personas con acceso y altas de la semana
      const [statusCounts, members, newThisWeek] = await Promise.all([
        countByStatus(),
        query<{ count: string }>('SELECT COUNT(DISTINCT user_id) AS count FROM user_organizations'),
        query<{ count: string }>("SELECT COUNT(*) AS count FROM organizations WHERE created_at >= NOW() - INTERVAL '7 days'"),
      ]);

      // Plans breakdown
      const planBreakdown = await query<{ plan: string; count: string }>(
        `SELECT plan, COUNT(*) as count FROM organizations GROUP BY plan ORDER BY count DESC`
      );

      res.json({
        totalOrganizations: parseInt(orgsCount.rows[0]?.count || '0'),
        totalAgents: parseInt(agentsCount.rows[0]?.count || '0'),
        activeAgents: parseInt(activeAgents.rows[0]?.count || '0'),
        totalUsers: parseInt(usersCount.rows[0]?.count || '0'),
        messagesToday: parseInt(msgsToday.rows[0]?.count || '0'),
        messagesThisMonth: parseInt(msgsMonth.rows[0]?.count || '0'),
        messagesCountedThisMonth,
        conversationsToday: parseInt(convsToday.rows[0]?.count || '0'),
        planBreakdown: planBreakdown.rows.map((r) => ({
          plan: r.plan,
          count: parseInt(r.count),
        })),
        statusCounts,
        usersWithAccess: parseInt(members.rows[0]?.count || '0'),
        organizationsThisWeek: parseInt(newThisWeek.rows[0]?.count || '0'),
      });
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/admin/dashboard/usage-chart — Messages over time
router.get(
  '/dashboard/usage-chart',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const days = parseInt(req.query['days'] as string) || 30;
      const safeDays = Math.min(days, 90);

      const result = await query<{ date: string; count: string }>(
        // web-61: la fecha como texto (AAAA-MM-DD) para que no se corra un día con la zona del servidor
        `SELECT DATE(created_at)::text as date, COUNT(*) as count
         FROM messages
         WHERE created_at >= NOW() - $1::integer * INTERVAL '1 day'
         GROUP BY DATE(created_at)
         ORDER BY date`,
        [safeDays]
      );

      res.json(
        result.rows.map((r) => ({
          date: r.date,
          messages: parseInt(r.count),
        }))
      );
    } catch (err) {
      next(err);
    }
  }
);

// GET /api/admin/dashboard/recent-signups — Last 10 signups
router.get(
  '/dashboard/recent-signups',
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await query<{
        id: string;
        name: string;
        plan: string;
        created_at: string;
        status: string;
        trial_ends_at: string | null;
        cancel_at: string | null;
      }>(
        `SELECT o.id, o.name, o.plan, o.created_at, o.trial_ends_at, o.cancel_at, ${SQL_ORG_STATUS} AS status
           FROM organizations o ORDER BY o.created_at DESC LIMIT 10`
      );
      res.json(result.rows);
    } catch (err) {
      next(err);
    }
  }
);

// ─── MCP Provider Profiles ───────────────────────────────────

const valueRefSchema = z.string().regex(/^(platform_setting|fixed):/, 'value_ref must start with platform_setting: or fixed:');

const autoInjectedHeaderSchema = z.object({
  key: z.string().min(1).max(100),
  value_ref: valueRefSchema,
  description: z.string().max(500).optional(),
});

const userConfigurableHeaderSchema = z.object({
  key: z.string().min(1).max(100),
  label_en: z.string().min(1).max(100),
  label_es: z.string().min(1).max(100),
  help_url: z.string().url().optional(),
  help_text_en: z.string().max(500).optional(),
  help_text_es: z.string().max(500).optional(),
  required: z.boolean(),
  min_length: z.number().int().min(1).max(1000).optional(),
});

const matchStrategyEnum = z.enum(['domain_contains', 'domain_exact', 'url_prefix', 'regex']);
const transportEnum = z.enum(['sse', 'streamable-http']);

const providerCreateSchema = z.object({
  id: z.string().min(1).max(50).regex(/^[a-z0-9_-]+$/, 'id must be lowercase alphanumeric with - or _'),
  name: z.string().min(1).max(100),
  description: z.string().max(2000).optional(),
  logo_url: z.string().url().optional().or(z.literal('').transform(() => undefined)),
  match_url_pattern: z.string().min(1).max(500),
  match_strategy: matchStrategyEnum,
  default_transport: transportEnum,
  default_server_url: z.string().url().optional().or(z.literal('').transform(() => undefined)),
  auto_injected_headers: z.array(autoInjectedHeaderSchema).max(20),
  user_configurable_headers: z.array(userConfigurableHeaderSchema).max(20),
  supported_events: z.array(z.string().min(1).max(100)).max(50),
  is_active: z.boolean(),
});

const providerUpdateSchema = providerCreateSchema.partial().omit({ id: true });

router.get(
  '/mcp-providers',
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const profiles = await mcpProviders.listAllProfiles();
      res.json({ providers: profiles });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/mcp-providers/:id',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const profile = await mcpProviders.findProfileById(String(req.params['id']));
      if (!profile) {
        res.status(404).json({ error: { message: 'Provider not found', code: 'NOT_FOUND' } });
        return;
      }
      res.json({ provider: profile });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/mcp-providers',
  validate(providerCreateSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = req.body as z.infer<typeof providerCreateSchema>;
      const existing = await mcpProviders.findProfileById(data.id);
      if (existing) {
        res.status(409).json({ error: { message: `Provider with id "${data.id}" already exists`, code: 'CONFLICT' } });
        return;
      }
      const profile = await mcpProviders.createProfile(data);
      res.status(201).json({ provider: profile });
    } catch (err) {
      next(err);
    }
  }
);

router.put(
  '/mcp-providers/:id',
  validate(providerUpdateSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const id = String(req.params['id']);
      const profile = await mcpProviders.updateProfile(id, req.body as z.infer<typeof providerUpdateSchema>);
      if (!profile) {
        res.status(404).json({ error: { message: 'Provider not found', code: 'NOT_FOUND' } });
        return;
      }
      res.json({ provider: profile });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/mcp-providers/:id',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ok = await mcpProviders.deleteProfile(String(req.params['id']));
      if (!ok) {
        res.status(404).json({ error: { message: 'Provider not found', code: 'NOT_FOUND' } });
        return;
      }
      res.json({ message: 'Provider deactivated successfully' });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
