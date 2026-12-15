/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-88: cuentas internas de GenSmart (sin cobro).
 *
 * - Sin base: reglas de `setInternalAccount` con dobles (con y sin suscripción viva en Stripe, subcuenta,
 *   Tiendanube, ya interna, Stripe sin respuesta) y el cableado del SQL (estado, Finanzas, comisiones).
 * - Con WEB88_DB_TEST=1 (Postgres + Redis locales, sin Stripe): la ruta PUT /internal (403, limpieza de
 *   campos, `billing_events`), la ficha y la lista de Admin, /api/billing, los webhooks de suscripción
 *   para una organización interna (no cambian el plan) y Finanzas (fuera de los KPI, costo aparte).
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  SQL_MARK_INTERNAL,
  SQL_UNMARK_INTERNAL,
  setInternalAccount,
  stripeSubscriptionIsLive,
  type InternalAccountDeps,
  type InternalOrgState,
} from './internal-account.service';
import { SQL_ORG_STATUS, ORG_STATUSES } from './admin-orgs.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const ADMIN = '33333333-3333-4333-8333-333333333333';

function harness(org: InternalOrgState | null, stripe: () => Promise<string | null> = async () => null) {
  const calls: string[] = [];
  const emitted: string[] = [];
  const deps: InternalAccountDeps = {
    load: async () => org,
    stripeStatus: async (id) => {
      calls.push(`stripe:${id}`);
      return stripe();
    },
    mark: async (plan, orgId, _admin, expected) => {
      calls.push(`mark:${plan}:${expected ?? 'null'}`);
      return { id: orgId, previous_plan: 'pro', was_suspended: true, had_trial: true, updated: true, audit_event_id: 'evt' };
    },
    unmark: async (orgId) => {
      calls.push('unmark');
      return { id: orgId, previous_plan: 'enterprise', was_suspended: false, had_trial: false, updated: true, audit_event_id: 'evt' };
    },
    emitReactivated: (id) => emitted.push(id),
    log: { info: () => {} },
  };
  return { deps, calls, emitted };
}

const stripeOrg = (over: Partial<InternalOrgState> = {}): InternalOrgState => ({
  id: ORG, billingSource: 'stripe', stripeSubscriptionId: null, isSubAccount: false, ...over,
});

describe('setInternalAccount', () => {
  test('sin suscripción → marca con Enterprise por defecto, sin preguntar a Stripe, y reactiva', async () => {
    const h = harness(stripeOrg());
    const out = await setInternalAccount({ orgId: ORG, internal: true, adminUserId: ADMIN }, h.deps);
    assert.deepEqual(out, { kind: 'ok', internal: true, plan: 'enterprise', reactivated: true });
    assert.deepEqual(h.calls, ['mark:enterprise:null']);
    assert.deepEqual(h.emitted, [ORG]);
  });

  test('suscripción viva en Stripe (active, trialing, past_due, unpaid) → "Cancela primero", nada cambia', async () => {
    for (const status of ['active', 'trialing', 'past_due', 'unpaid', 'paused']) {
      const h = harness(stripeOrg({ stripeSubscriptionId: 'sub_x' }), async () => status);
      const out = await setInternalAccount({ orgId: ORG, internal: true, plan: 'pro', adminUserId: ADMIN }, h.deps);
      assert.deepEqual(out, { kind: 'stripe_active', status });
      assert.deepEqual(h.calls, ['stripe:sub_x'], status);
    }
  });

  test('suscripción cancelada en Stripe (o que Stripe ya no tiene) → marca y pasa la suscripción esperada', async () => {
    for (const status of ['canceled', 'incomplete_expired', null]) {
      const h = harness(stripeOrg({ stripeSubscriptionId: 'sub_old' }), async () => status);
      const out = await setInternalAccount({ orgId: ORG, internal: true, plan: 'pro', adminUserId: ADMIN }, h.deps);
      assert.equal(out.kind, 'ok');
      assert.deepEqual(h.calls, ['stripe:sub_old', 'mark:pro:sub_old']);
    }
  });

  test('Stripe no responde → no se marca', async () => {
    const h = harness(stripeOrg({ stripeSubscriptionId: 'sub_x' }), async () => { throw new Error('down'); });
    assert.deepEqual(await setInternalAccount({ orgId: ORG, internal: true, adminUserId: ADMIN }, h.deps), { kind: 'stripe_unreachable' });
    assert.ok(!h.calls.some((c) => c.startsWith('mark')));
  });

  test('subcuenta, Tiendanube, ya interna, id inválido', async () => {
    assert.deepEqual(await setInternalAccount({ orgId: ORG, internal: true, adminUserId: ADMIN }, harness(stripeOrg({ isSubAccount: true })).deps), { kind: 'sub_account' });
    assert.deepEqual(
      await setInternalAccount({ orgId: ORG, internal: true, adminUserId: ADMIN }, harness(stripeOrg({ billingSource: 'tiendanube' })).deps),
      { kind: 'not_stripe', billingSource: 'tiendanube' }
    );
    assert.deepEqual(
      await setInternalAccount({ orgId: ORG, internal: true, adminUserId: ADMIN }, harness(stripeOrg({ billingSource: 'internal' })).deps),
      { kind: 'already', internal: true }
    );
    assert.deepEqual(await setInternalAccount({ orgId: ORG, internal: false, adminUserId: ADMIN }, harness(stripeOrg()).deps), { kind: 'already', internal: false });
    let loaded = false;
    const out = await setInternalAccount({ orgId: "x' OR 1=1", internal: true, adminUserId: ADMIN }, { ...harness(null).deps, load: async () => { loaded = true; return null; } });
    assert.deepEqual(out, { kind: 'not_found' });
    assert.equal(loaded, false);
  });

  test('desmarcar una interna', async () => {
    const h = harness(stripeOrg({ billingSource: 'internal' }));
    assert.deepEqual(await setInternalAccount({ orgId: ORG, internal: false, adminUserId: ADMIN }, h.deps), { kind: 'ok', internal: false, plan: null, reactivated: false });
    assert.deepEqual(h.calls, ['unmark']);
  });

  test('stripeSubscriptionIsLive', () => {
    assert.equal(stripeSubscriptionIsLive(null), false);
    assert.equal(stripeSubscriptionIsLive('canceled'), false);
    assert.equal(stripeSubscriptionIsLive('past_due'), true);
  });
});

describe('cableado', () => {
  const src = (p: string) => readFileSync(join(__dirname, p), 'utf8');

  test('SQL de marcar: limpia la suscripción, conserva el cliente, quita prueba y suspensión, audita', () => {
    for (const piece of [
      "billing_source = 'internal'", 'stripe_subscription_id = NULL', "subscription_status = 'active'",
      'current_period_start = NULL', 'current_period_end = NULL', 'cancel_at = NULL', 'trial_ends_at = NULL',
      'is_suspended = false', 'FOR UPDATE', "'admin_internal_account'", "prev.billing_source = 'stripe'",
      'IS NOT DISTINCT FROM $4',
    ]) assert.ok(SQL_MARK_INTERNAL.includes(piece), piece);
    assert.ok(!SQL_MARK_INTERNAL.includes('stripe_customer_id'), 'el cliente de Stripe se conserva');
    assert.ok(SQL_UNMARK_INTERNAL.includes("billing_source = 'stripe'") && SQL_UNMARK_INTERNAL.includes("'unmark'"));
  });

  test("estado 'internal' antes de 'past_due'", () => {
    assert.ok(ORG_STATUSES.includes('internal'));
    const i = SQL_ORG_STATUS.indexOf("THEN 'internal'");
    assert.ok(i > 0 && i < SQL_ORG_STATUS.indexOf("THEN 'past_due'"));
    assert.ok(SQL_ORG_STATUS.indexOf("THEN 'deletion_scheduled'") < i);
  });

  test('webhooks, comisiones, Finanzas, plan de socio y facturación conocen las internas', () => {
    const stripe = src('stripe.service.ts');
    assert.equal(stripe.match(/ignoredForInternalOrg\(orgId, event/g)?.length, 4, 'checkout de plan, updated, deleted, payment_failed');
    assert.ok(src('partner-commissions.service.ts').includes("reason: 'internal_account'"));
    assert.ok(src('partner-plan.service.ts').includes("'kept_internal'"));
    const fin = src('admin-finance.service.ts');
    assert.ok(fin.includes('internalUsd') && fin.includes("NOT_INTERNAL('o')"));
    const billing = src('../routes/billing.ts');
    assert.equal(billing.match(/\n {2}rejectInternal,/g)?.length, 5);
  });
});

// ── Con base ────────────────────────────────────────────────────────────────

const dbEnabled = process.env['WEB88_DB_TEST'] === '1';

test('web-88 con la base', { skip: !dbEnabled }, async (t) => {
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const fx = await startInboxFixture('w88');
  const { redis } = await import('../config/redis');
  const { generateAccessToken } = await import('../config/jwt');
  const express = (await import('express')).default;
  const { errorHandler } = await import('../middleware/errorHandler');
  const adminRouter = (await import('../routes/admin')).default;
  const billingRouter = (await import('../routes/billing')).default;
  const { handleWebhookEvent } = await import('./stripe.service');
  const { getSummary, getHealth } = await import('./admin-finance.service');
  const { recordPlanInvoiceCommission } = await import('./partner-commissions.service');

  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminRouter);
  app.use('/api/billing', billingRouter);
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
  const code = (r: { json: Record<string, unknown> }) => (r.json['error'] as { code?: string } | undefined)?.code;

  let partnerId = '';
  const orgsForEvents: string[] = [];
  try {
    const adminOrg = await fx.makeOrg('pro');
    const adminUser = await fx.makeUser(adminOrg, 'Admin', 'owner');
    await fx.query('UPDATE users SET is_super_admin = true WHERE id = $1', [adminUser.id]);
    const adminToken = generateAccessToken({ userId: adminUser.id, orgId: adminOrg, role: 'owner', email: 'a@example.com', isSuperAdmin: true });
    const plain = await fx.makeUser(adminOrg, 'Normal', 'owner');

    // La organización tipo Dysruptia: suscripción cancelada en Stripe pero "Pago vencido" guardado
    const D = await fx.makeOrg('pro');
    orgsForEvents.push(D);
    await fx.query(
      `UPDATE organizations SET stripe_customer_id = 'cus_w88', stripe_subscription_id = NULL, subscription_status = 'past_due',
         current_period_start = NOW() - interval '40 days', current_period_end = NOW() - interval '10 days',
         cancel_at = NOW() - interval '10 days', trial_ends_at = NOW() + interval '3 days', is_suspended = true
       WHERE id = $1`,
      [D]
    );
    const owner = await fx.makeUser(D, 'Dueno', 'owner');
    const ownerToken = generateAccessToken({ userId: owner.id, orgId: D, role: 'owner', email: 'o@example.com', isSuperAdmin: false });

    await t.test('quien no es superadmin recibe 403', async () => {
      const r = await call(plain.token, 'PUT', `/admin/organizations/${D}/internal`, { internal: true });
      assert.equal(r.status, 403);
      const o = await fx.query<{ billing_source: string }>('SELECT billing_source FROM organizations WHERE id = $1', [D]);
      assert.equal(o.rows[0]!.billing_source, 'stripe');
    });

    await t.test('antes: Admin la muestra suspendida y, sin suspensión, con "Pago vencido"', async () => {
      const r = await call(adminToken, 'GET', `/admin/organizations/${D}`);
      assert.equal((r.json['organization'] as Record<string, unknown>)['status'], 'suspended');
      await fx.query('UPDATE organizations SET is_suspended = false WHERE id = $1', [D]);
      const r2 = await call(adminToken, 'GET', `/admin/organizations/${D}`);
      assert.equal((r2.json['organization'] as Record<string, unknown>)['status'], 'past_due');
      await fx.query('UPDATE organizations SET is_suspended = true WHERE id = $1', [D]);
    });

    await t.test('marcar: limpia la suscripción, conserva el cliente, quita prueba y suspensión, audita', async () => {
      const r = await call(adminToken, 'PUT', `/admin/organizations/${D}/internal`, { internal: true });
      assert.equal(r.status, 200);
      assert.deepEqual(r.json, { internal: true, plan: 'enterprise', reactivated: true });
      const o = (await fx.query<Record<string, unknown>>(
        `SELECT billing_source, plan, stripe_customer_id, stripe_subscription_id, subscription_status, current_period_start,
                current_period_end, cancel_at, trial_ends_at, is_suspended FROM organizations WHERE id = $1`, [D]
      )).rows[0]!;
      assert.deepEqual(o, {
        billing_source: 'internal', plan: 'enterprise', stripe_customer_id: 'cus_w88', stripe_subscription_id: null,
        subscription_status: 'active', current_period_start: null, current_period_end: null, cancel_at: null,
        trial_ends_at: null, is_suspended: false,
      });
      const ev = await fx.query<{ metadata: Record<string, unknown>; stripe_event_id: string | null }>(
        `SELECT metadata, stripe_event_id FROM billing_events WHERE organization_id = $1 AND event_type = 'admin_internal_account'`, [D]
      );
      assert.equal(ev.rows.length, 1);
      assert.equal(ev.rows[0]!.stripe_event_id, null);
      assert.equal(ev.rows[0]!.metadata['action'], 'mark');
      assert.equal(ev.rows[0]!.metadata['previous_plan'], 'pro');
      assert.equal(ev.rows[0]!.metadata['new_plan'], 'enterprise');
      assert.equal(ev.rows[0]!.metadata['admin_user_id'], adminUser.id);
      assert.equal(ev.rows[0]!.metadata['cleared_subscription_status'], 'past_due');
      // Otra vez → 409
      assert.equal(code(await call(adminToken, 'PUT', `/admin/organizations/${D}/internal`, { internal: true })), 'INTERNAL_UNCHANGED');
    });

    await t.test('Admin: ficha y lista con "Interna"', async () => {
      const r = await call(adminToken, 'GET', `/admin/organizations/${D}`);
      const org = r.json['organization'] as Record<string, unknown>;
      assert.equal(org['status'], 'internal');
      assert.equal(org['billingSource'], 'internal');
      const list = await call(adminToken, 'GET', `/admin/organizations?status=internal&search=w88`);
      const ids = (list.json['organizations'] as Array<{ id: string; status: string }> | undefined ?? []).map((o) => o.id);
      assert.ok(ids.includes(D), JSON.stringify(Object.keys(list.json)));
    });

    await t.test('Plan y facturación: internal = true; sin cambio de plan, paquetes ni portal', async () => {
      const sub = await call(ownerToken, 'GET', '/billing/subscription');
      assert.equal(sub.status, 200);
      assert.equal(sub.json['internal'], true);
      assert.equal(sub.json['plan'], 'enterprise');
      for (const [path, body] of [
        ['/billing/create-checkout', { plan: 'pro', interval: 'monthly' }],
        ['/billing/preview-change', { plan: 'pro', interval: 'monthly' }],
        ['/billing/addon', { addon: 'messages_500' }],
        ['/billing/create-portal', undefined],
        ['/billing/cancel-scheduled-change', undefined],
      ] as const) {
        const r = await call(ownerToken, 'POST', path, body);
        assert.equal(r.status, 409, path);
        assert.equal(code(r), 'INTERNAL_ACCOUNT', path);
      }
    });

    await t.test('webhooks de suscripción para una interna: se registran, no cambian el plan, avisan al superadmin', async () => {
      const evId = (s: string) => `evt_w88_${s}_${Math.random().toString(36).slice(2)}`;
      const sub = { id: 'sub_w88_mistake', status: 'active', metadata: { orgId: D, plan: 'solo' }, items: { data: [] } };
      const events = [
        { id: evId('upd'), type: 'customer.subscription.updated', data: { object: sub } },
        { id: evId('chk'), type: 'checkout.session.completed', data: { object: { id: 'cs_w88', metadata: { orgId: D, type: 'subscription', plan: 'solo' }, subscription: 'sub_w88_mistake', amount_total: 2000 } } },
        { id: evId('fail'), type: 'invoice.payment_failed', data: { object: { id: 'in_w88', customer: 'cus_w88', amount_due: 2000, billing_reason: 'subscription_cycle' } } },
        { id: evId('del'), type: 'customer.subscription.deleted', data: { object: { ...sub, status: 'canceled' } } },
      ];
      for (const e of events) await handleWebhookEvent(e as never);
      const o = (await fx.query<Record<string, unknown>>(
        'SELECT plan, billing_source, stripe_subscription_id, subscription_status, is_suspended FROM organizations WHERE id = $1', [D]
      )).rows[0]!;
      assert.deepEqual(o, { plan: 'enterprise', billing_source: 'internal', stripe_subscription_id: null, subscription_status: 'active', is_suspended: false });
      const rec = await fx.query<{ stripe_event_id: string; metadata: Record<string, unknown> }>(
        `SELECT stripe_event_id, metadata FROM billing_events WHERE organization_id = $1 AND event_type = 'internal_account_stripe_event'`, [D]
      );
      assert.deepEqual(new Set(rec.rows.map((r) => r.metadata['stripeEventType'])), new Set(events.map((e) => e.type)));
      const notes = await fx.query<{ type: string }>(
        `SELECT type FROM notifications WHERE user_id = $1 AND data->>'organizationId' = $2`, [adminUser.id, D]
      );
      assert.equal(notes.rows.length, events.length);
      assert.ok(notes.rows.every((n) => n.type === 'internal_account_stripe_event'));
      // Idempotente: el mismo evento otra vez no se registra dos veces
      await handleWebhookEvent(events[0] as never);
      const again = await fx.query(`SELECT 1 FROM billing_events WHERE stripe_event_id = $1`, [events[0]!.id]);
      assert.equal(again.rows.length, 1);
    });

    await t.test('socios: una interna nunca genera comisión', async () => {
      const partnerUser = await fx.makeUser(adminOrg, 'Socio', 'member');
      const pcode = Array.from({ length: 10 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join('');
      partnerId = (await fx.query<{ id: string }>(
        `INSERT INTO partners (user_id, code, status, display_name, country, promotion_plan, language, terms_version, terms_accepted_at, approved_at)
         VALUES ($1, $2, 'approved', 'Socio W88', 'CO', 'x', 'es', 'v1', NOW(), NOW()) RETURNING id`,
        [partnerUser.id, pcode]
      )).rows[0]!.id;
      await fx.query('UPDATE organizations SET referred_by_partner_id = $2 WHERE id = $1', [D, partnerId]);
      const out = await recordPlanInvoiceCommission(D, {
        invoiceId: 'in_w88_paid', countsAsPlanInvoice: true, billingReason: 'subscription_cycle', amountPaidCents: 7900,
        plan: 'pro', interval: 'monthly', discounted: false, cycleChange: false, periodCredit: false, cycleLineAmountCents: null,
      });
      assert.deepEqual(out, { created: false, reason: 'internal_account' });
      const c = await fx.query('SELECT 1 FROM partner_commissions WHERE organization_id = $1', [D]);
      assert.equal(c.rows.length, 0);
    });

    await t.test('Finanzas: fuera de pruebas y Salud; su costo de IA va aparte', async () => {
      // Una prueba del mismo socio que sí cuenta, y la interna con prueba (a mano) y costo de IA
      const T = await fx.makeOrg('starter');
      await fx.query(`UPDATE organizations SET referred_by_partner_id = $2, trial_ends_at = NOW() + interval '5 days' WHERE id = $1`, [T, partnerId]);
      await fx.query(`UPDATE organizations SET trial_ends_at = NOW() + interval '5 days' WHERE id = $1`, [D]);
      const agent = await fx.makeAgent(D, 'Interno');
      const conv = await fx.makeConversation(D, agent);
      await fx.query(
        `INSERT INTO messages (conversation_id, role, content, metadata, created_at) VALUES ($1, 'assistant', 'r', $2, NOW() - interval '1 hour')`,
        [conv, JSON.stringify({ model: 'claude-haiku-5-5', costUsd: 2.5 })]
      );
      const s = await getSummary({ partnerId });
      assert.equal(s.customers.trial, 1, 'solo la prueba T');
      assert.equal(s.mrr.payingCustomers, 0);
      assert.equal(s.aiCost.totalUsd, 0);
      assert.equal(s.aiCost.internalUsd, 2.5);
      assert.deepEqual(s.aiCost.internalOrgs.map((o) => [o.id, o.costUsd]), [[D, 2.5]]);
      assert.equal(s.margin.usd, 0, 'el costo interno no resta margen');
      const h = await getHealth({ partnerId });
      const healthIds = [...h.trialsWithoutAgent, ...h.trialsWithoutChannel].map((r) => r.id);
      assert.ok(healthIds.includes(T) && !healthIds.includes(D));
      assert.equal(h.agents.created, 0, 'el agente de la interna no cuenta');
    });

    await t.test('desmarcar: vuelve a Stripe con el mismo plan y audita', async () => {
      const r = await call(adminToken, 'PUT', `/admin/organizations/${D}/internal`, { internal: false });
      assert.equal(r.status, 200);
      const o = (await fx.query<{ billing_source: string; plan: string }>('SELECT billing_source, plan FROM organizations WHERE id = $1', [D])).rows[0]!;
      assert.deepEqual(o, { billing_source: 'stripe', plan: 'enterprise' });
      const ev = await fx.query(`SELECT 1 FROM billing_events WHERE organization_id = $1 AND event_type = 'admin_internal_account' AND metadata->>'action' = 'unmark'`, [D]);
      assert.equal(ev.rows.length, 1);
    });

    await t.test('SQL de marcar: si la suscripción cambió entretanto (webhook), no toca nada', async () => {
      const X = await fx.makeOrg('pro');
      await fx.query(`UPDATE organizations SET stripe_subscription_id = 'sub_w88_new', subscription_status = 'active' WHERE id = $1`, [X]);
      const r = await fx.query<{ updated: boolean; audit_event_id: string | null }>(SQL_MARK_INTERNAL, ['enterprise', X, adminUser.id, 'sub_w88_old']);
      assert.equal(r.rows[0]!.updated, false);
      assert.equal(r.rows[0]!.audit_event_id, null);
      const o = (await fx.query<{ billing_source: string }>('SELECT billing_source FROM organizations WHERE id = $1', [X])).rows[0]!;
      assert.equal(o.billing_source, 'stripe');
    });
  } finally {
    server.close();
    const keys = await redis.keys('admin-finance:v1:*');
    if (keys.length) await redis.del(...keys);
    for (const id of orgsForEvents) {
      await fx.query('DELETE FROM billing_events WHERE organization_id = $1', [id]);
      await fx.query(`DELETE FROM notifications WHERE data->>'organizationId' = $1`, [id]);
    }
    if (partnerId) {
      await fx.query('UPDATE organizations SET referred_by_partner_id = NULL WHERE referred_by_partner_id = $1', [partnerId]);
      await fx.query('DELETE FROM partners WHERE id = $1', [partnerId]);
    }
    await fx.cleanup();
    redis.disconnect();
  }
});
