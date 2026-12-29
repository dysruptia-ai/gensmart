import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth';
import { orgContext } from '../middleware/orgContext';
import { requireRole } from '../middleware/requireRole';
import { validate } from '../middleware/validate';
import { query, systemQuery } from '../config/database';
import { env } from '../config/env';
import { acceptPromoCode, canBuyMessageAddons, gaClientIdSchema, isPromoPlan, planLimitsOf } from '@gensmart/shared';
import { saveGaClientId } from '../services/ga4-purchase.service';
import * as stripeService from '../services/stripe.service';
import { getFamilyMessageUsage } from '../services/usage.service';
import { billingFamily } from '../services/billing-family.service';
import { stripe } from '../config/stripe';
import {
  acceptedProrationDate,
  cancelScheduledChange,
  checkoutPromoCandidate,
  listInvoices,
  planChangeView,
  previewPlanChange,
  runCreateCheckout,
  subscriptionBillingView,
  type PlanChangeView,
} from '../services/billing-checkout';
import { visibleTrialEndsAt } from '../services/trial-banner';

// La cuenta principal y sus subcuentas se cobran juntas
const familyQuery = systemQuery('billing-family');


const router = Router();

// ── All other billing routes require auth ──────────────────────────────────

router.use(requireAuth, orgContext);

// ── Schemas ────────────────────────────────────────────────────────────────

const createCheckoutSchema = z.object({
  plan: z.enum(['solo', 'starter', 'pro', 'enterprise']),
  interval: z.enum(['monthly', 'quarterly', 'yearly']),
  successUrl: z.string().url().optional(),
  cancelUrl: z.string().url().optional(),
  /** web-66b: `?promo=` que trae Facturación; un valor inválido se ignora (checkout sin descuento). */
  promo: z.string().max(100).optional().catch(undefined),
  /** web-73: client_id de GA4 (solo con consentimiento de analítica); otro formato se ignora. */
  gaClientId: gaClientIdSchema,
  /** web-87: `proration_date` de la vista previa (segundos Unix); fuera de rango se usa ahora. */
  prorationDate: z.number().int().positive().optional().catch(undefined),
});

const previewChangeSchema = z.object({
  plan: z.enum(['solo', 'starter', 'pro', 'enterprise']),
  interval: z.enum(['monthly', 'quarterly', 'yearly']),
});

const addonSchema = z.object({
  addon: z.enum(['messages_500', 'messages_2000', 'messages_5000']),
  successUrl: z.string().url().optional(),
  cancelUrl: z.string().url().optional(),
});

// web-60: una subcuenta usa el plan de su madre y no paga nada
async function rejectSubAccount(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { billingOrgId } = await billingFamily(req.user!.orgId);
    if (billingOrgId !== req.user!.orgId) {
      res.status(409).json({
        error: {
          message: 'This sub-account uses the plan of its parent account. Billing is managed there.',
          code: 'SUB_ACCOUNT_USES_PARENT_PLAN',
        },
      });
      return;
    }
    next();
  } catch (err) {
    next(err);
  }
}

// web-88: una cuenta interna de GenSmart (sin cobro) no cambia de plan ni compra paquetes
async function rejectInternal(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const r = await query<{ billing_source: string }>('SELECT billing_source FROM organizations WHERE id = $1', [req.user!.orgId]);
    if (r.rows[0]?.billing_source === 'internal') {
      res.status(409).json({
        error: { message: 'This is an internal GenSmart account (no billing). The plan is managed by GenSmart.', code: 'INTERNAL_ACCOUNT' },
      });
      return;
    }
    next();
  } catch (err) {
    next(err);
  }
}

// ── POST /api/billing/create-checkout ─────────────────────────────────────

router.post(
  '/create-checkout',
  requireRole('owner', 'admin'),
  rejectSubAccount,
  rejectInternal,
  validate(createCheckoutSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { plan, interval, successUrl, cancelUrl, promo, gaClientId, prorationDate } = req.body as z.infer<typeof createCheckoutSchema>;

      // web-73: client_id de GA4 de quien inicia el pago (el último gana). Un error aquí no frena el checkout.
      await saveGaClientId(req.user!.orgId, gaClientId).catch(() => console.warn('[ga4] could not save client_id for checkout'));

      const orgResult = await query<{
        name: string;
        stripe_customer_id: string | null;
        stripe_subscription_id: string | null;
        checkout_promo_code: string | null;
        checkout_promo_expires_at: Date | null;
      }>(
        'SELECT name, stripe_customer_id, stripe_subscription_id, checkout_promo_code, checkout_promo_expires_at FROM organizations WHERE id = $1',
        [req.user!.orgId]
      );
      const org = orgResult.rows[0];
      if (!org) {
        res.status(404).json({ error: { message: 'Organization not found', code: 'NOT_FOUND' } });
        return;
      }

      const priceId = stripeService.getPricesForPlan(plan)[interval];
      if (!priceId || priceId === 'price_placeholder') {
        res.status(503).json({
          error: {
            message: 'Billing not fully configured. Run stripe:seed first.',
            code: 'STRIPE_NOT_CONFIGURED',
          },
        });
        return;
      }

      // web-66b: la promo es para el primer pago: no para quien ya tuvo una suscripción (cliente que vuelve).
      // No se usa `first_time_transaction` de Stripe: también bloquearía a quien compró un paquete de mensajes en la prueba.
      const hadSubscription = isPromoPlan(plan)
        ? (await query<{ had: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM billing_events
                WHERE organization_id = $1
                  AND (event_type LIKE 'customer.subscription.%'
                       OR (event_type = 'checkout.session.completed' AND metadata ? 'plan'))
             ) AS had`,
            [req.user!.orgId]
          )).rows[0]?.had === true
        : true;

      // web-67: `interval` y `session_id` para el evento `purchase` de la web. `{CHECKOUT_SESSION_ID}` lo
      // reemplaza Stripe al redirigir (va sin codificar: https://docs.stripe.com/payments/checkout/custom-success-page)
      const defaultSuccess = `${env.FRONTEND_URL}/dashboard/billing?success=1&plan=${plan}&interval=${interval}&session_id={CHECKOUT_SESSION_ID}`;
      const defaultCancel = `${env.FRONTEND_URL}/dashboard/billing?cancelled=1`;

      // Existing subscription → price + metadata update. Otherwise Checkout, which charges today, also
      // during the GenSmart trial (web-92: the trial ends when the payment goes through; billing-checkout.ts).
      const result = await runCreateCheckout(stripe, {
        orgId: req.user!.orgId,
        org,
        plan,
        interval,
        priceId,
        successUrl: successUrl ?? defaultSuccess,
        cancelUrl: cancelUrl ?? defaultCancel,
        getCustomerId: () => stripeService.getOrCreateCustomer(req.user!.orgId, req.user!.email, org.name),
        now: new Date(),
        prices: stripeService.getPriceMap(),
        prorationDate: acceptedProrationDate(prorationDate, new Date()),
        // web-66b: el de esta petición o el guardado al registrarse, si es el configurado y sigue vigente
        // Solo planes de autoservicio (Enterprise se contrata con ventas) y sin suscripción previa
        promoCode: hadSubscription ? null : checkoutPromoCandidate(
          promo,
          { code: org.checkout_promo_code, expiresAt: org.checkout_promo_expires_at },
          (raw) => acceptPromoCode(raw, env.CHRISTMAS_PROMO_CODE),
          new Date()
        ),
      });

      switch (result.kind) {
        case 'checkout':
          res.json({ url: result.url });
          return;
        case 'updated':
          res.json({ success: true, result: 'updated', subscription: result.subscription });
          return;
        case 'unchanged':
          res.json({ success: true, result: 'unchanged', cancelledScheduled: result.cancelledScheduled });
          return;
        case 'upgraded':
          // web-87: el pago ya pasó: la base toma el plan del precio ya (el webhook lo repite, idempotente)
          await stripeService.syncOrgFromSubscription(stripe, req.user!.orgId, result.subscription, stripeService.getPriceMap());
          res.json({ success: true, result: 'upgraded', plan: result.target.plan, interval: result.target.interval, amountPaid: result.amountPaid, currency: result.currency });
          return;
        case 'requires_action':
        case 'payment_failed':
          // El plan no cambia: se aplica solo si la factura se paga (webhook)
          res.json({ success: false, result: result.kind, plan: result.target.plan, interval: result.target.interval, hostedInvoiceUrl: result.hostedInvoiceUrl, amountDue: result.amountDue, currency: result.currency });
          return;
        case 'canceling':
          res.status(409).json({
            error: {
              message: 'Your subscription is set to cancel. Reactivate it in Manage payment before scheduling a plan change.',
              code: 'SUBSCRIPTION_CANCELING',
            },
          });
          return;
        case 'scheduled':
          res.json({ success: true, result: 'scheduled', plan: result.target.plan, interval: result.target.interval, effectiveAt: new Date(result.effectiveAt * 1000).toISOString() });
          return;
      }
    } catch (err) {
      next(err);
    }
  }
);

// ── POST /api/billing/preview-change (web-87) ─────────────────────────────

router.post(
  '/preview-change',
  requireRole('owner', 'admin'),
  rejectSubAccount,
  rejectInternal,
  validate(previewChangeSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { plan, interval } = req.body as z.infer<typeof previewChangeSchema>;
      const priceId = stripeService.getPricesForPlan(plan)[interval];
      if (!priceId || priceId === 'price_placeholder') {
        res.status(503).json({ error: { message: 'Billing not fully configured. Run stripe:seed first.', code: 'STRIPE_NOT_CONFIGURED' } });
        return;
      }
      const org = (await query<{ stripe_subscription_id: string | null }>(
        'SELECT stripe_subscription_id FROM organizations WHERE id = $1',
        [req.user!.orgId]
      )).rows[0];
      const preview = await previewPlanChange(stripe, {
        subscriptionId: org?.stripe_subscription_id ?? null,
        target: { plan, interval },
        priceId,
        prices: stripeService.getPriceMap(),
        now: new Date(),
      });
      res.json(preview.direction === 'downgrade' ? { ...preview, effectiveAt: new Date(preview.effectiveAt * 1000).toISOString() } : preview);
    } catch (err) {
      next(err);
    }
  }
);

// ── POST /api/billing/cancel-scheduled-change (web-87) ────────────────────

router.post(
  '/cancel-scheduled-change',
  requireRole('owner', 'admin'),
  rejectSubAccount,
  rejectInternal,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const subId = (await query<{ stripe_subscription_id: string | null }>(
        'SELECT stripe_subscription_id FROM organizations WHERE id = $1',
        [req.user!.orgId]
      )).rows[0]?.stripe_subscription_id;
      if (!subId) {
        res.status(400).json({ error: { message: 'No subscription found.', code: 'NO_SUBSCRIPTION' } });
        return;
      }
      res.json({ success: true, cancelled: await cancelScheduledChange(stripe, subId) });
    } catch (err) {
      next(err);
    }
  }
);

// ── POST /api/billing/create-portal ───────────────────────────────────────

router.post(
  '/create-portal',
  requireRole('owner', 'admin'),
  rejectSubAccount,
  rejectInternal,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const orgResult = await query<{ stripe_customer_id: string | null }>(
        'SELECT stripe_customer_id FROM organizations WHERE id = $1',
        [req.user!.orgId]
      );
      const customerId = orgResult.rows[0]?.stripe_customer_id;

      if (!customerId) {
        res.status(400).json({
          error: { message: 'No billing account found. Please subscribe to a plan first.', code: 'NO_CUSTOMER' },
        });
        return;
      }

      const returnUrl = `${env.FRONTEND_URL}/dashboard/billing`;
      const session = await stripeService.createPortalSession(customerId, returnUrl);
      res.json({ url: session.url });
    } catch (err) {
      next(err);
    }
  }
);

// ── GET /api/billing/subscription ─────────────────────────────────────────

router.get(
  '/subscription',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const orgResult = await familyQuery<{
        plan: string;
        stripe_subscription_id: string | null;
        subscription_status: string;
        current_period_start: string | null;
        current_period_end: string | null;
        stripe_customer_id: string | null;
        trial_ends_at: string | null;
        billing_source: string;
        has_coexistence: boolean;
      }>(
        // web-101: también los números de las subcuentas, que usan el plan de esta organización
        `SELECT plan, stripe_subscription_id, subscription_status,
                current_period_start, current_period_end, stripe_customer_id, trial_ends_at, billing_source,
                EXISTS (
                  SELECT 1 FROM agents a
                  WHERE a.organization_id = ANY($2::uuid[]) AND a.partner_demo_of IS NULL
                    AND a.whatsapp_config->>'connection_mode' = 'coexistence'
                    AND a.whatsapp_config->>'connected' = 'true'
                ) AS has_coexistence
         FROM organizations WHERE id = $1`,
        [req.user!.orgId, (await billingFamily(req.user!.orgId)).orgIds]
      );
      const org = orgResult.rows[0];
      if (!org) {
        res.status(404).json({ error: { message: 'Organization not found', code: 'NOT_FOUND' } });
        return;
      }

      let cancelAtPeriodEnd = false;
      let interval: string | null = null;
      let firstChargeAt: string | null = null;
      let cancelAt: string | null = null;
      let changes: PlanChangeView = { scheduledChange: null, pendingChange: null };

      if (org.stripe_subscription_id) {
        try {
          // web-87: con el schedule (cambio programado) y la última factura (subida pendiente de pago)
          const sub = await stripe.subscriptions.retrieve(org.stripe_subscription_id, { expand: ['schedule', 'latest_invoice'] });
          const schedule = sub.schedule && typeof sub.schedule === 'object' ? sub.schedule : null;
          changes = planChangeView(sub, schedule, stripeService.getPriceMap(), new Date());
          // Paid during the GenSmart trial: Stripe trial until the first charge (firstChargeAt).
          // web-73: cancelación programada por `cancel_at_period_end` o `cancel_at`, con la fecha de Stripe.
          ({ cancelAtPeriodEnd, cancelAt, firstChargeAt } = subscriptionBillingView(sub));
          interval = sub.items.data[0]?.plan?.interval ?? null;
        } catch {
          // Subscription might not exist in Stripe — ignore
        }
      }

      res.json({
        plan: org.plan,
        status: org.subscription_status,
        /** web-88: cuenta interna de GenSmart (sin cobro): sin badges de pago, sin cambio de plan ni paquetes. */
        internal: org.billing_source === 'internal',
        subscriptionId: org.stripe_subscription_id,
        customerId: org.stripe_customer_id,
        currentPeriodStart: org.current_period_start,
        currentPeriodEnd: org.current_period_end,
        cancelAtPeriodEnd,
        /** web-73: fecha en que termina si está cancelada (la misma que muestra Stripe). */
        cancelAt,
        interval,
        // Same rule as the dashboard trial banner; null once a subscription exists.
        trialEndsAt: org.stripe_subscription_id
          ? null
          : visibleTrialEndsAt({
              trial_ends_at: org.trial_ends_at,
              has_stripe_subscription: false,
              subscription_status: org.subscription_status,
            }),
        firstChargeAt,
        /** web-87: cambio a un plan inferior programado para la fecha de corte. */
        scheduledChange: changes.scheduledChange,
        /** web-87: subida esperando el pago (3-D Secure o tarjeta rechazada). */
        pendingChange: changes.pendingChange,
        hasCoexistence: org.has_coexistence,
      });
    } catch (err) {
      next(err);
    }
  }
);

// ── GET /api/billing/invoices ──────────────────────────────────────────────

router.get(
  '/invoices',
  requireRole('owner', 'admin'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const orgResult = await query<{ stripe_customer_id: string | null }>(
        'SELECT stripe_customer_id FROM organizations WHERE id = $1',
        [req.user!.orgId]
      );
      const customerId = orgResult.rows[0]?.stripe_customer_id;

      if (!customerId) {
        res.json({ invoices: [] });
        return;
      }

      res.json({ invoices: await listInvoices(stripe, customerId, 20) });
    } catch (err) {
      next(err);
    }
  }
);

// ── GET /api/billing/usage ─────────────────────────────────────────────────

router.get(
  '/usage',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const orgId = req.user!.orgId;
      // web-60: el uso de la familia (madre + subcuentas) contra el plan de la madre. Las
      // subcuentas reflejan ese plan; sin subcuentas, la familia es solo esta organización.
      const family = await billingFamily(orgId);
      const usage = await getFamilyMessageUsage(orgId, req.org!.plan);
      const limits = planLimitsOf(usage.plan);

      const messagesUsed = usage.used;
      const addonMessages = usage.addonMessages;
      const messagesLimit = usage.limit;
      const messagesPercent = messagesLimit === Infinity
        ? 0
        : Math.round((messagesUsed / messagesLimit) * 100);

      // Agents, contacts and knowledge files of the family, by organization
      const [agentsResult, contactsResult, filesResult] = await Promise.all([
        familyQuery<{ organization_id: string; count: string }>(
          `SELECT organization_id, COUNT(*) as count FROM agents
            WHERE organization_id = ANY($1::uuid[]) AND partner_demo_of IS NULL GROUP BY organization_id`,
          [family.orgIds]
        ),
        familyQuery<{ organization_id: string; count: string }>(
          `SELECT c.organization_id, COUNT(*) as count FROM contacts c
            WHERE c.organization_id = ANY($1::uuid[])
              AND NOT EXISTS (SELECT 1 FROM agents a WHERE a.id = c.agent_id AND a.partner_demo_of IS NOT NULL)
            GROUP BY c.organization_id`,
          [family.orgIds]
        ),
        familyQuery<{ count: string }>(
          `SELECT COUNT(*) as count FROM knowledge_files kf
           JOIN agents a ON kf.agent_id = a.id
           WHERE a.organization_id = ANY($1::uuid[]) AND a.partner_demo_of IS NULL`,
          [family.orgIds]
        ),
      ]);
      const byOrg = (rows: Array<{ organization_id: string; count: string }>): Map<string, number> =>
        new Map(rows.map((r) => [r.organization_id, parseInt(r.count, 10) || 0]));
      const agentsByOrg = byOrg(agentsResult.rows);
      const contactsByOrg = byOrg(contactsResult.rows);
      const sum = (m: Map<string, number>): number => [...m.values()].reduce((a, b) => a + b, 0);

      const agentsUsed = sum(agentsByOrg);
      const agentsLimit = limits.agents;
      const contactsUsed = sum(contactsByOrg);
      const contactsLimit = limits.contacts;
      const filesUsed = parseInt(filesResult.rows[0]?.count ?? '0', 10);
      const filesLimit = limits.knowledgeFiles;

      // Names only when there is a family to show
      const isSub = family.billingOrgId !== orgId;
      const hasFamily = family.orgIds.length > 1;
      const names = hasFamily
        ? new Map(
            (
              await familyQuery<{ id: string; name: string }>('SELECT id, name FROM organizations WHERE id = ANY($1::uuid[])', [
                family.orgIds,
              ])
            ).rows.map((r) => [r.id, r.name])
          )
        : new Map<string, string>();
      const messagesByOrg = new Map(usage.perOrg.map((p) => [p.orgId, p.messages]));

      res.json({
        messages: {
          used: messagesUsed,
          limit: messagesLimit === Infinity ? null : messagesLimit,
          percent: messagesPercent,
          addonMessages,
        },
        agents: {
          used: agentsUsed,
          limit: agentsLimit === Infinity ? null : agentsLimit,
          percent: agentsLimit === Infinity ? 0 : Math.round((agentsUsed / agentsLimit) * 100),
        },
        contacts: {
          used: contactsUsed,
          limit: contactsLimit === Infinity ? null : contactsLimit,
          percent: contactsLimit === Infinity ? 0 : Math.round((contactsUsed / contactsLimit) * 100),
        },
        knowledgeFiles: {
          used: filesUsed,
          limit: filesLimit === Infinity ? null : filesLimit,
          percent: filesLimit === Infinity ? 0 : Math.round((filesUsed / filesLimit) * 100),
        },
        // web-60, aditivo: en una subcuenta, de quién es el plan y lo que gastó ella
        ...(isSub
          ? {
              plan: usage.plan,
              parentName: names.get(family.billingOrgId) ?? '',
              ownUsage: {
                messages: messagesByOrg.get(orgId) ?? 0,
                agents: agentsByOrg.get(orgId) ?? 0,
                contacts: contactsByOrg.get(orgId) ?? 0,
              },
            }
          : {}),
        // web-60, aditivo: en una madre con subcuentas, el desglose (la madre primero)
        ...(!isSub && hasFamily
          ? {
              breakdown: family.orgIds.map((id) => ({
                orgId: id,
                name: names.get(id) ?? '',
                messages: messagesByOrg.get(id) ?? 0,
                agents: agentsByOrg.get(id) ?? 0,
                contacts: contactsByOrg.get(id) ?? 0,
              })),
            }
          : {}),
      });
    } catch (err) {
      next(err);
    }
  }
);

// ── POST /api/billing/addon ────────────────────────────────────────────────

router.post(
  '/addon',
  requireRole('owner', 'admin'),
  rejectSubAccount,
  rejectInternal,
  validate(addonSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      // web-65: con el plan interno `partner` no se venden paquetes (no tiene mensajes propios)
      if (!canBuyMessageAddons(req.org?.plan)) {
        res.status(403).json({
          error: { message: 'Message packs are not available on the partner plan. Choose a plan first.', code: 'ADDONS_NOT_AVAILABLE' },
        });
        return;
      }
      const { addon, successUrl, cancelUrl } = req.body as z.infer<typeof addonSchema>;

      const orgResult = await query<{ name: string; stripe_customer_id: string | null }>(
        'SELECT name, stripe_customer_id FROM organizations WHERE id = $1',
        [req.user!.orgId]
      );
      const org = orgResult.rows[0];
      if (!org) {
        res.status(404).json({ error: { message: 'Organization not found', code: 'NOT_FOUND' } });
        return;
      }

      const customerId = await stripeService.getOrCreateCustomer(
        req.user!.orgId,
        req.user!.email,
        org.name
      );

      const defaultSuccess = `${env.FRONTEND_URL}/dashboard/billing?addon_success=1`;
      const defaultCancel = `${env.FRONTEND_URL}/dashboard/billing`;

      const session = await stripeService.createAddOnCheckout({
        customerId,
        addon,
        orgId: req.user!.orgId,
        successUrl: successUrl ?? defaultSuccess,
        cancelUrl: cancelUrl ?? defaultCancel,
      });

      res.json({ url: session.url });
    } catch (err) {
      next(err);
    }
  }
);


export default router;
