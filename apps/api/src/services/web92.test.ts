/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-92: Pro por defecto al registrarse, cobro inmediato al pagar en la prueba y suspensión manual.
 *
 * - Sin base: plan del registro, Checkout de una organización en prueba (sin `trial_end`, `trial=0`, con
 *   y sin promo), suscripción `trialing` existente sin cambios, reglas de suspender / quitar la suspensión
 *   con dobles y el cableado del SQL (trigger, estado de Admin, Finanzas, 403 del cliente).
 * - Con WEB92_DB_TEST=1 (Postgres + Redis locales, sin Stripe): rutas de Admin (403, motivo obligatorio,
 *   `billing_events`), el trigger frente a webhook sano, Cambiar plan, socio y cuenta interna, la prueba
 *   vencida sin pago, las subcuentas y el pago durante la prueba (webhook `active` termina la prueba).
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type Stripe from 'stripe';
import { resolveRegistrationPlan, DEFAULT_REGISTRATION_PLAN } from './registration-plan';
import { runCreateCheckout, type CheckoutStripeClient } from './billing-checkout';
import {
  SQL_ADMIN_SUSPEND,
  SQL_ADMIN_UNSUSPEND,
  cleanReason,
  suspendOrganization,
  unsuspendOrganization,
  type AdminSuspensionDeps,
  type UnsuspendRow,
} from './admin-suspension.service';
import { SQL_ORG_STATUS, ORG_STATUSES } from './admin-orgs.service';
import { requireActiveSubscription } from '../middleware/suspension';

const ORG = '11111111-1111-4111-8111-111111111111';
const ADMIN = '33333333-3333-4333-8333-333333333333';

// ── Parte 1: plan del registro ────────────────────────────────────────────────

describe('registro: plan por defecto', () => {
  test('sin plan → Pro', () => {
    assert.equal(DEFAULT_REGISTRATION_PLAN, 'pro');
    assert.equal(resolveRegistrationPlan(undefined), 'pro');
    assert.equal(resolveRegistrationPlan(''), 'pro');
  });
  test('?plan=solo|starter|pro → ese plan', () => {
    for (const p of ['solo', 'starter', 'pro']) assert.equal(resolveRegistrationPlan(p), p);
  });
  test('enterprise, partner o basura → Pro', () => {
    for (const p of ['enterprise', 'partner', 'free', 'PRO', 'x'.repeat(50)]) assert.equal(resolveRegistrationPlan(p), 'pro');
  });
  test('la ruta de registro no tiene su propio "solo" por defecto', () => {
    const auth = readFileSync(join(__dirname, 'auth.service.ts'), 'utf8');
    assert.match(auth, /resolveRegistrationPlan\(input\.plan\)/);
    assert.doesNotMatch(auth, /: 'solo';\n\}/);
  });
});

// ── Parte 2: Checkout durante la prueba ──────────────────────────────────────

function fakeStripe(opts: { promos?: Record<string, string>; status?: Stripe.Subscription.Status } = {}) {
  const sessions: Stripe.Checkout.SessionCreateParams[] = [];
  const updates: Array<{ id: string; params: Stripe.SubscriptionUpdateParams }> = [];
  const sub = (status: Stripe.Subscription.Status) =>
    ({
      id: 'sub_1',
      status,
      schedule: null,
      metadata: {},
      cancel_at_period_end: false,
      cancel_at: null,
      items: { data: [{ id: 'si_1', price: { id: 'price_starter_m' } }] },
    }) as unknown as Stripe.Subscription;
  const client = {
    checkout: {
      sessions: {
        create: async (p: Stripe.Checkout.SessionCreateParams) => {
          sessions.push(p);
          return { url: 'https://checkout.test/s' } as Stripe.Checkout.Session;
        },
      },
    },
    subscriptions: {
      retrieve: async () => sub(opts.status ?? 'trialing'),
      update: async (id: string, params: Stripe.SubscriptionUpdateParams) => {
        updates.push({ id, params });
        return sub(opts.status ?? 'trialing');
      },
    },
    subscriptionSchedules: {
      retrieve: async () => { throw new Error('no schedule'); },
      create: async () => { throw new Error('no schedule'); },
      update: async () => { throw new Error('no schedule'); },
      release: async () => { throw new Error('no schedule'); },
    },
    promotionCodes: {
      list: async (p: Stripe.PromotionCodeListParams) => {
        const id = opts.promos?.[p.code ?? ''];
        return { data: id ? [{ id, active: true } as Stripe.PromotionCode] : [] };
      },
    },
    invoices: { createPreview: async () => { throw new Error('no preview'); }, retrieve: async () => { throw new Error('no invoice'); } },
    paymentIntents: { retrieve: async () => { throw new Error('no pi'); } },
  } as unknown as CheckoutStripeClient;
  return { client, sessions, updates };
}

const PRICES = {
  solo: { monthly: 'price_solo_m', quarterly: 'price_solo_q', yearly: 'price_solo_y' },
  starter: { monthly: 'price_starter_m', quarterly: 'price_starter_q', yearly: 'price_starter_y' },
  pro: { monthly: 'price_pro_m', quarterly: 'price_pro_q', yearly: 'price_pro_y' },
  enterprise: { monthly: 'price_ent_m', quarterly: 'price_ent_q', yearly: 'price_ent_y' },
};
const SUCCESS = 'https://app.test/dashboard/billing?success=1&plan=pro&interval=monthly&session_id={CHECKOUT_SESSION_ID}';
const checkoutInput = (over: Partial<Parameters<typeof runCreateCheckout>[1]> = {}): Parameters<typeof runCreateCheckout>[1] => ({
  orgId: ORG,
  org: { stripe_subscription_id: null },
  plan: 'pro',
  interval: 'monthly',
  priceId: 'price_pro_m',
  successUrl: SUCCESS,
  cancelUrl: 'https://app.test/no',
  getCustomerId: async () => 'cus_1',
  now: new Date('2026-12-18T12:00:00Z'),
  prices: PRICES,
  ...over,
});

describe('Checkout de una organización en su prueba (sin suscripción)', () => {
  test('sin trial_end: se cobra hoy; success_url con trial=0', async () => {
    const s = fakeStripe();
    const r = await runCreateCheckout(s.client, checkoutInput());
    assert.equal(r.kind, 'checkout');
    const p = s.sessions[0]!;
    assert.equal('trial_end' in (p.subscription_data ?? {}), false);
    assert.equal(p.success_url, `${SUCCESS}&trial=0`);
    assert.equal(p.mode, 'subscription');
  });

  test('con la promo de Navidad: el cupón va al primer cobro (inmediato)', async () => {
    const s = fakeStripe({ promos: { NAVIDAD25: 'promo_xmas' } });
    await runCreateCheckout(s.client, checkoutInput({ promoCode: 'NAVIDAD25' }));
    const p = s.sessions[0]!;
    assert.deepEqual(p.discounts, [{ promotion_code: 'promo_xmas' }]);
    assert.equal('trial_end' in (p.subscription_data ?? {}), false);
    assert.equal(p.success_url, `${SUCCESS}&trial=0`);
  });

  test('suscripción trialing existente (pagó antes de web-92) → cambio inmediato sin cobro, sin Checkout', async () => {
    const s = fakeStripe({ status: 'trialing' });
    const r = await runCreateCheckout(s.client, checkoutInput({ org: { stripe_subscription_id: 'sub_1' } }));
    assert.equal(r.kind, 'updated');
    assert.equal(s.sessions.length, 0);
    assert.equal(s.updates.length, 1);
    assert.deepEqual(s.updates[0]!.params.items, [{ id: 'si_1', price: 'price_pro_m' }]);
    assert.equal('trial_end' in s.updates[0]!.params, false, 'la fecha de su primer cobro no cambia');
  });

  test('ya no existe la regla de 48 h ni checkoutTrialEnd', () => {
    const src = readFileSync(join(__dirname, 'billing-checkout.ts'), 'utf8');
    assert.doesNotMatch(src, /checkoutTrialEnd|TRIAL_DEFERRED_CHARGE_MIN_HOURS|trial_end:/);
  });
});

// ── Parte 3: suspensión manual (reglas con dobles) ───────────────────────────

function harness(unsuspendRow: Partial<UnsuspendRow> = {}, opts: { partner?: boolean; updated?: boolean } = {}) {
  const calls: string[] = [];
  const emitted: Array<[string, string, Record<string, unknown>]> = [];
  const deps: AdminSuspensionDeps = {
    suspend: async (orgId, reason) => {
      calls.push(`suspend:${reason}`);
      return { id: orgId, was_suspended: false, updated: opts.updated ?? true, audit_event_id: 'evt' };
    },
    unsuspend: async (orgId) => {
      calls.push('unsuspend');
      return { id: orgId, updated: true, still_suspended: false, trial_expired: false, is_sub_account: false, audit_event_id: 'evt', ...unsuspendRow };
    },
    movePartnerTrial: async () => {
      calls.push('partner');
      return opts.partner ?? false;
    },
    emit: (orgId, event, payload) => emitted.push([orgId, event, payload]),
    log: { info: () => {} },
  };
  return { deps, calls, emitted };
}

describe('suspendOrganization / unsuspendOrganization', () => {
  test('motivo obligatorio (vacío, espacios, no texto, más de 500) → invalid_reason, nada cambia', async () => {
    for (const reason of ['', '   ', undefined, 42, 'x'.repeat(501)]) {
      const h = harness();
      assert.deepEqual(await suspendOrganization({ orgId: ORG, reason, adminUserId: ADMIN }, h.deps), { kind: 'invalid_reason' });
      assert.deepEqual(h.calls, []);
    }
    assert.equal(cleanReason('  fraude  '), 'fraude');
  });

  test('suspender → org:suspended con reason=admin (el motivo no viaja al cliente)', async () => {
    const h = harness();
    assert.deepEqual(await suspendOrganization({ orgId: ORG, reason: 'Contracargo', adminUserId: ADMIN }, h.deps), { kind: 'ok' });
    assert.deepEqual(h.calls, ['suspend:Contracargo']);
    assert.deepEqual(h.emitted, [[ORG, 'org:suspended', { reason: 'admin' }]]);
  });

  test('ya suspendida a mano → already; id no UUID → not_found', async () => {
    const h = harness({}, { updated: false });
    assert.deepEqual(await suspendOrganization({ orgId: ORG, reason: 'x', adminUserId: ADMIN }, h.deps), { kind: 'already' });
    assert.deepEqual(await suspendOrganization({ orgId: 'nope', reason: 'x', adminUserId: ADMIN }, h.deps), { kind: 'not_found' });
  });

  test('quitar con el pago al día → reactivada', async () => {
    const h = harness();
    assert.deepEqual(await unsuspendOrganization({ orgId: ORG, adminUserId: ADMIN }, h.deps), { kind: 'ok', stillSuspended: false, billingReason: null });
    assert.deepEqual(h.emitted, [[ORG, 'org:reactivated', {}]]);
  });

  test('quitar con prueba vencida sin pago → sigue suspendida por falta de pago', async () => {
    const h = harness({ still_suspended: true, trial_expired: true });
    assert.deepEqual(await unsuspendOrganization({ orgId: ORG, adminUserId: ADMIN }, h.deps), { kind: 'ok', stillSuspended: true, billingReason: 'trial_expired' });
    assert.deepEqual(h.emitted, [[ORG, 'org:suspended', { reason: 'trial_expired' }]]);
  });

  test('prueba vencida de un socio aprobado → pasa a partner (como expireTrials)', async () => {
    const h = harness({ still_suspended: true, trial_expired: true }, { partner: true });
    assert.deepEqual(await unsuspendOrganization({ orgId: ORG, adminUserId: ADMIN }, h.deps), { kind: 'ok', stillSuspended: false, billingReason: null });
    assert.deepEqual(h.calls, ['unsuspend', 'partner']);
  });

  test('suscripción cancelada → sigue suspendida (billing); subcuenta de madre suspendida → parent', async () => {
    const a = harness({ still_suspended: true });
    assert.deepEqual(await unsuspendOrganization({ orgId: ORG, adminUserId: ADMIN }, a.deps), { kind: 'ok', stillSuspended: true, billingReason: 'billing' });
    const b = harness({ still_suspended: true, is_sub_account: true });
    assert.equal(((await unsuspendOrganization({ orgId: ORG, adminUserId: ADMIN }, b.deps)) as { billingReason: string }).billingReason, 'parent');
  });
});

describe('cableado del SQL', () => {
  test('suspender y quitar registran admin_suspend / admin_unsuspend con motivo y superadmin', () => {
    assert.match(SQL_ADMIN_SUSPEND, /'admin_suspend'/);
    assert.match(SQL_ADMIN_SUSPEND, /'reason', \$2::text/);
    assert.match(SQL_ADMIN_SUSPEND, /'admin_user_id', \$3::text/);
    assert.match(SQL_ADMIN_SUSPEND, /suspended_before_admin = prev\.is_suspended/);
    assert.match(SQL_ADMIN_UNSUSPEND, /'admin_unsuspend'/);
    assert.match(SQL_ADMIN_UNSUSPEND, /'admin_user_id', \$2::text/);
  });

  test('migración 112: trigger que mantiene is_suspended mientras haya suspensión manual', () => {
    const sql = readFileSync(join(__dirname, '../db/migrations/112_admin-manual-suspension.sql'), 'utf8');
    assert.match(sql, /BEFORE UPDATE ON organizations/);
    assert.match(sql, /NEW\.is_suspended := true/);
    assert.match(sql, /-- Down Migration/);
  });

  test('Admin: "suspended_manual" va antes de "suspended"', () => {
    assert.equal(ORG_STATUSES[0], 'suspended_manual');
    assert.ok(SQL_ORG_STATUS.indexOf("'suspended_manual'") < SQL_ORG_STATUS.indexOf("THEN 'suspended'"));
  });

  test('Finanzas: una suspendida a mano que paga en Stripe sigue contando', () => {
    const src = readFileSync(join(__dirname, 'admin-finance.service.ts'), 'utf8');
    assert.match(src, /NOT \$\{o\}\.is_suspended OR \$\{o\}\.suspended_by_admin_at IS NOT NULL/);
  });
});

describe('403 del cliente', () => {
  const run = (org: Record<string, unknown>) => {
    let body: unknown = null;
    let status = 0;
    const res = { status: (s: number) => ({ json: (b: unknown) => { status = s; body = b; } }) };
    requireActiveSubscription()({ method: 'POST', org } as never, res as never, () => { status = 200; });
    return { status, body: body as { error: { code: string; message: string; details?: { byAdmin?: boolean } } } | null };
  };
  test('manual → texto de soporte y details.byAdmin; falta de pago → el texto de siempre', () => {
    const manual = run({ is_suspended: true, suspended_by_admin: true });
    assert.equal(manual.status, 403);
    assert.equal(manual.body!.error.code, 'ORG_SUSPENDED');
    assert.equal(manual.body!.error.details?.byAdmin, true);
    assert.match(manual.body!.error.message, /Contact support/);
    const billing = run({ is_suspended: true });
    assert.match(billing.body!.error.message, /Reactivate your subscription/);
    assert.equal(billing.body!.error.details, undefined);
  });
});

// ── Con la base ─────────────────────────────────────────────────────────────

const dbEnabled = process.env['WEB92_DB_TEST'] === '1';

test('web-92 con la base', { skip: !dbEnabled }, async (t) => {
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const fx = await startInboxFixture('w92');
  const { generateAccessToken } = await import('../config/jwt');
  const express = (await import('express')).default;
  const { errorHandler } = await import('../middleware/errorHandler');
  const adminRouter = (await import('../routes/admin')).default;
  const { updateOrgSubscription, suspendOrgOnCancellation } = await import('./stripe.service');
  const { SQL_ASSIGN_DEFINITIVE_PLAN } = await import('./admin-plan.service');
  const { SQL_MARK_INTERNAL } = await import('./internal-account.service');
  const { toPartnerPlan } = await import('./partner-plan.service');
  const { syncSubAccountsFromParent } = await import('./billing-family.service');
  const { orgContext } = await import('../middleware/orgContext');
  const { createAccount } = await import('./auth.service');

  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminRouter);
  app.use(errorHandler);
  const server = app.listen(0);
  await new Promise<void>((r) => server.once('listening', () => r()));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  const call = async (token: string, method: string, path: string, body?: unknown) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, json: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
  };
  const state = async (id: string) =>
    (
      await fx.query<{ is_suspended: boolean; suspended_by_admin_at: Date | null; suspended_before_admin: boolean | null; trial_ends_at: Date | null; plan: string }>(
        'SELECT is_suspended, suspended_by_admin_at, suspended_before_admin, trial_ends_at, plan FROM organizations WHERE id = $1',
        [id]
      )
    ).rows[0]!;
  const orgs: string[] = [];
  const extraOrgs: string[] = [];
  const mk = async (sql = '') => {
    const id = await fx.makeOrg('pro');
    orgs.push(id);
    if (sql) await fx.query(`UPDATE organizations SET ${sql} WHERE id = $1`, [id]);
    return id;
  };

  try {
    const adminOrg = await mk();
    const adminUser = await fx.makeUser(adminOrg, 'Admin', 'owner');
    await fx.query('UPDATE users SET is_super_admin = true WHERE id = $1', [adminUser.id]);
    const adminToken = generateAccessToken({ userId: adminUser.id, orgId: adminOrg, role: 'owner', email: 'a@example.com', isSuperAdmin: true });
    const plain = await fx.makeUser(adminOrg, 'Normal', 'owner');
    const suspend = (id: string, reason: unknown = 'Contracargo en revisión') => call(adminToken, 'POST', `/admin/organizations/${id}/suspension`, { reason });
    const unsuspend = (id: string) => call(adminToken, 'DELETE', `/admin/organizations/${id}/suspension`);

    await t.test('registro sin plan → Pro; ?plan=starter → Starter; enterprise → Pro (cuentas nuevas)', async () => {
      for (const [plan, expected] of [[undefined, 'pro'], ['starter', 'starter'], ['enterprise', 'pro']] as const) {
        const email = `w92-${Math.random().toString(36).slice(2, 10)}@example.com`;
        const created = await createAccount({
          email, name: 'Prueba', organizationName: `w92 ${email}`, organizationNameFromPerson: true,
          passwordHash: 'x', passwordSet: true, emailVerified: false, plan, language: 'es',
        });
        extraOrgs.push(created.org.id);
        const s = await state(created.org.id);
        assert.equal(s.plan, expected);
        assert.ok(s.trial_ends_at, 'con la prueba de siempre');
      }
    });

    await t.test('403 para no superadmin; motivo obligatorio; billing_events', async () => {
      const O = await mk("trial_ends_at = NOW() + interval '10 days'");
      assert.equal((await call(plain.token, 'POST', `/admin/organizations/${O}/suspension`, { reason: 'x' })).status, 403);
      assert.equal((await call(plain.token, 'DELETE', `/admin/organizations/${O}/suspension`)).status, 403);
      assert.equal((await suspend(O, '   ')).status, 400);
      assert.equal((await call(adminToken, 'POST', `/admin/organizations/${O}/suspension`, {})).status, 400);
      assert.equal((await suspend(O)).status, 200);
      assert.equal((await suspend(O)).status, 409, 'ya suspendida a mano');
      const s = await state(O);
      assert.equal(s.is_suspended, true);
      assert.ok(s.suspended_by_admin_at);
      const ev = (await fx.query<{ metadata: Record<string, unknown> }>(
        `SELECT metadata FROM billing_events WHERE organization_id = $1 AND event_type = 'admin_suspend'`, [O]
      )).rows;
      assert.equal(ev.length, 1);
      assert.equal(ev[0]!.metadata['reason'], 'Contracargo en revisión');
      assert.equal(ev[0]!.metadata['admin_user_id'], adminUser.id);

      // La ficha muestra motivo, quién y cuándo; la lista, "suspended_manual"
      const detail = await call(adminToken, 'GET', `/admin/organizations/${O}`);
      const org = detail.json['organization'] as { status: string; manualSuspension: { reason: string; by: string; at: string } };
      assert.equal(org.status, 'suspended_manual');
      assert.equal(org.manualSuspension.reason, 'Contracargo en revisión');
      assert.equal(org.manualSuspension.by, 'Admin');

      // El cliente: 403 con el texto de soporte
      const req = { user: { userId: adminUser.id, orgId: O, role: 'owner' }, method: 'POST' } as never;
      await fx.query(`INSERT INTO user_organizations (user_id, organization_id, role) VALUES ($1, $2, 'owner')`, [adminUser.id, O]);
      await orgContext(req, {} as never, () => undefined);
      assert.equal((req as { org: { suspended_by_admin: boolean } }).org.suspended_by_admin, true);

      // Prueba vigente: quitar la suspensión la deja activa, con su prueba
      const r = await unsuspend(O);
      assert.equal(r.status, 200);
      assert.equal(r.json['suspended'], false);
      const after = await state(O);
      assert.equal(after.is_suspended, false);
      assert.equal(after.suspended_by_admin_at, null);
      assert.ok(after.trial_ends_at);
      const ev2 = (await fx.query<{ metadata: Record<string, unknown> }>(
        `SELECT metadata FROM billing_events WHERE organization_id = $1 AND event_type = 'admin_unsuspend'`, [O]
      )).rows;
      assert.equal(ev2.length, 1);
      assert.equal(ev2[0]!.metadata['reason'], 'Contracargo en revisión');
      assert.equal(ev2[0]!.metadata['still_suspended'], false);
      assert.equal((await unsuspend(O)).status, 409, 'sin suspensión manual');
    });

    await t.test('con suspensión manual: webhook sano, Cambiar plan, socio y cuenta interna no la quitan', async () => {
      const O = await mk("trial_ends_at = NOW() + interval '5 days'");
      await suspend(O);
      await updateOrgSubscription({ orgId: O, plan: 'starter', subscriptionId: 'sub_w92', status: 'active', periodStart: new Date(), periodEnd: new Date(Date.now() + 30 * 864e5) });
      let s = await state(O);
      assert.equal(s.is_suspended, true, 'webhook sano');
      assert.equal(s.plan, 'starter', 'el plan pagado sí se escribe');
      assert.equal(s.trial_ends_at, null, 'el pago termina la prueba');
      assert.equal(s.suspended_before_admin, false, 'por debajo, el pago está al día');

      const plan = await fx.query<{ now_suspended: boolean; was_suspended: boolean }>(SQL_ASSIGN_DEFINITIVE_PLAN, ['enterprise', O, adminUser.id]);
      assert.equal(plan.rows[0]!.now_suspended, true, 'Cambiar plan');
      await toPartnerPlan(O);
      assert.equal((await state(O)).is_suspended, true, 'aprobar socio');
      await fx.query(`UPDATE organizations SET stripe_subscription_id = NULL, billing_source = 'stripe' WHERE id = $1`, [O]);
      const mark = await fx.query<{ now_suspended: boolean; updated: boolean }>(SQL_MARK_INTERNAL, ['enterprise', O, adminUser.id, null]);
      assert.equal(mark.rows[0]!.updated, true);
      assert.equal(mark.rows[0]!.now_suspended, true, 'marcar interna');
      s = await state(O);
      assert.equal(s.is_suspended, true);

      // Quitarla: la cuenta (interna, sin prueba) queda activa
      const r = await unsuspend(O);
      assert.equal(r.json['suspended'], false);
      assert.equal((await state(O)).is_suspended, false);
    });

    await t.test('cancelación en Stripe durante la suspensión manual → al quitarla sigue suspendida', async () => {
      const O = await mk("stripe_subscription_id = 'sub_w92c', subscription_status = 'active'");
      await suspend(O);
      await suspendOrgOnCancellation(O);
      const r = await unsuspend(O);
      assert.equal(r.json['suspended'], true);
      assert.equal(r.json['billingReason'], 'billing');
      assert.equal((await state(O)).is_suspended, true);
    });

    await t.test('prueba vencida sin pago → al quitar la manual sigue suspendida por falta de pago', async () => {
      const O = await mk("trial_ends_at = NOW() + interval '2 days'");
      await suspend(O);
      await fx.query(`UPDATE organizations SET trial_ends_at = NOW() - interval '1 hour' WHERE id = $1`, [O]);
      const r = await unsuspend(O);
      assert.equal(r.json['suspended'], true);
      assert.equal(r.json['billingReason'], 'trial_expired');
      const s = await state(O);
      assert.equal(s.is_suspended, true);
      assert.equal(s.trial_ends_at, null, 'como expireTrials');
      const ev = (await fx.query<{ metadata: Record<string, unknown> }>(
        `SELECT metadata FROM billing_events WHERE organization_id = $1 AND event_type = 'admin_unsuspend'`, [O]
      )).rows[0]!;
      assert.equal(ev.metadata['billing_reason'], 'trial_expired');
    });

    await t.test('ya suspendida por falta de pago antes → al quitar la manual sigue igual', async () => {
      const O = await mk('is_suspended = true');
      await suspend(O);
      const r = await unsuspend(O);
      assert.equal(r.json['suspended'], true);
    });

    await t.test('subcuentas siguen a la madre (suspender y quitar)', async () => {
      const P = await mk("trial_ends_at = NOW() + interval '10 days'");
      const C = await mk();
      await fx.query('INSERT INTO sub_accounts (parent_organization_id, child_organization_id) VALUES ($1, $2)', [P, C]);
      await syncSubAccountsFromParent(P);
      assert.equal((await state(C)).is_suspended, false);
      await suspend(P);
      assert.equal((await state(C)).is_suspended, true, 'la hija queda suspendida');
      const detail = await call(adminToken, 'GET', `/admin/organizations/${C}`);
      assert.equal((detail.json['organization'] as { status: string }).status, 'suspended', 'en la hija se ve la suspensión copiada');
      await unsuspend(P);
      assert.equal((await state(P)).is_suspended, false);
      assert.equal((await state(C)).is_suspended, false, 'la hija se libera');
    });

    await t.test('pagar durante la prueba: el webhook active termina la prueba y reactiva', async () => {
      const O = await mk("trial_ends_at = NOW() + interval '12 days'");
      await updateOrgSubscription({ orgId: O, plan: 'starter', subscriptionId: 'sub_w92p', status: 'active', periodStart: new Date(), periodEnd: new Date(Date.now() + 30 * 864e5) });
      const s = await state(O);
      assert.equal(s.trial_ends_at, null);
      assert.equal(s.is_suspended, false);
      assert.equal(s.plan, 'starter');
    });
  } finally {
    server.close();
    for (const id of [...orgs, ...extraOrgs]) {
      await fx.query('DELETE FROM billing_events WHERE organization_id = $1', [id]);
      await fx.query('DELETE FROM sub_accounts WHERE parent_organization_id = $1 OR child_organization_id = $1', [id]);
      await fx.query(`DELETE FROM notifications WHERE data->>'organizationId' = $1`, [id]);
    }
    for (const id of extraOrgs) {
      await fx.query('DELETE FROM user_organizations WHERE organization_id = $1', [id]);
      await fx.query('DELETE FROM users WHERE organization_id = $1', [id]);
      await fx.query('DELETE FROM organizations WHERE id = $1', [id]);
    }
    await fx.query('DELETE FROM user_organizations WHERE organization_id = ANY($1::uuid[])', [orgs]);
    await fx.cleanup();
  }
});
