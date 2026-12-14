/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-65: socios (2 de 2).
 * - Siempre: plan interno `partner` fuera de PLAN_LIMITS/PRICING, `limitsForAgent` (demo con Pro),
 *   esquemas (país, ajuste, pago), CSV del corte sin fórmulas.
 * - Con WEB65_DB_TEST=1 (solo filas `@example.test` propias, se borran al final; Stripe simulado; SMTP_HOST
 *   vacío; los correos se capturan con dobles):
 *   Admin (aprobar, rechazar, suspender, reactivar; condiciones propias solo en nuevas; anular y ajuste;
 *   corte con ajustes negativos; pago marca `paid` y no se paga dos veces; alertas de reembolso parcial),
 *   directorio (solo publicado y aprobado; logo con tipo y tamaño inválidos), agente de demo (uno; Pro en
 *   Solo y en `partner`; fuera de los límites del plan; topes propios; "Funciona con GenSmart" fijo;
 *   limpiar datos una vez al día), plan `partner` (aprobar sin y con Stripe, prueba vigente, suspender,
 *   comprar, cancelar) y registro de socio en un paso (correo, Google, correo existente, rollback,
 *   autorreferido).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type Stripe from 'stripe';
import {
  PARTNER_PLAN_ID,
  PARTNER_PROGRAM,
  PLAN_LIMITS,
  PRICING,
  canBuyMessageAddons,
  isPlanId,
  limitsForAgent,
  partnerAdjustmentSchema,
  partnerApplicationSchema,
  partnerPayoutSchema,
  planLimitsOf,
} from '@gensmart/shared';

test('plan partner: interno, fuera de PLAN_LIMITS y PRICING; 0 agentes, 0 mensajes y 0 subcuentas', () => {
  assert.ok(!(PARTNER_PLAN_ID in PLAN_LIMITS));
  assert.ok(!(PARTNER_PLAN_ID in PRICING));
  assert.equal(isPlanId(PARTNER_PLAN_ID), false);
  const l = planLimitsOf(PARTNER_PLAN_ID);
  assert.deepEqual([l.agents, l.messagesPerMonth, l.subAccounts], [0, 0, 0]);
  assert.equal(planLimitsOf('desconocido'), PLAN_LIMITS.solo);
});

test('paquetes de mensajes: solo con un plan que se vende (no con partner)', () => {
  for (const p of ['solo', 'starter', 'pro', 'enterprise']) assert.equal(canBuyMessageAddons(p), true, p);
  assert.equal(canBuyMessageAddons(PARTNER_PLAN_ID), false);
  assert.equal(canBuyMessageAddons(null), false);
});

test('limitsForAgent: el demo tiene las funciones de Pro y sus topes, sin importar el plan', () => {
  const demo = { partnerDemoOf: 'p1' };
  for (const plan of ['solo', PARTNER_PLAN_ID, 'starter']) {
    const l = limitsForAgent(plan, demo);
    assert.equal(l.imageVision, true, plan);
    assert.equal(l.voiceMessages, true, plan);
    assert.equal(l.humanTakeover, true, plan);
    assert.equal(l.mcpServers, PLAN_LIMITS.pro.mcpServers, plan);
    assert.equal(l.customFunctions, PLAN_LIMITS.pro.customFunctions, plan);
    assert.equal(l.knowledgeFiles, PLAN_LIMITS.pro.knowledgeFiles, plan);
    assert.deepEqual(l.allowedModels, PLAN_LIMITS.pro.allowedModels, plan);
    assert.equal(l.maxTokensPerResponse, PLAN_LIMITS.pro.maxTokensPerResponse, plan);
    assert.equal(l.contextWindowMessages, PLAN_LIMITS.pro.contextWindowMessages, plan);
    assert.equal(l.messagesPerMonth, PARTNER_PROGRAM.demoAgent.messagesPerMonth, plan);
    assert.equal(l.contacts, PARTNER_PROGRAM.demoAgent.contacts, plan);
  }
  assert.equal(limitsForAgent('solo', { partner_demo_of: null }).imageVision, false, 'un agente normal sigue su plan');
  assert.equal(limitsForAgent('solo', null), PLAN_LIMITS.solo);
});

test('esquemas: país del selector (o "other"), ajuste con centavos y distinto de 0, pago positivo', () => {
  const base = { displayName: 'Agencia', website: '', promotionPlan: 'Con mis clientes de la agencia.', language: 'es', acceptTerms: true };
  assert.ok(partnerApplicationSchema.safeParse({ ...base, country: 'co' }).success);
  assert.ok(partnerApplicationSchema.safeParse({ ...base, country: 'other' }).success);
  assert.ok(!partnerApplicationSchema.safeParse({ ...base, country: 'Colombia' }).success, 'el texto libre ya no entra');
  assert.ok(partnerAdjustmentSchema.safeParse({ amountUsd: -12.5, note: 'reembolso' }).success);
  assert.ok(!partnerAdjustmentSchema.safeParse({ amountUsd: 0, note: 'nada' }).success);
  assert.ok(!partnerAdjustmentSchema.safeParse({ amountUsd: 1.005, note: 'medio centavo' }).success);
  assert.ok(!partnerPayoutSchema.safeParse({ paidAt: '2027-01-05', amountUsd: -1, reference: 'TRX' }).success);
  assert.ok(partnerPayoutSchema.safeParse({ paidAt: '2027-01-05', amountUsd: 10.25, reference: 'TRX' }).success);
});

// ---------- con base de datos ----------

const dbEnabled = process.env['WEB65_DB_TEST'] === '1';

test('web-65 con la base', { skip: !dbEnabled }, async (t) => {
  const express = (await import('express')).default;
  const sharp = (await import('sharp')).default;
  const { query, pool } = await import('../config/database');
  const { redis } = await import('../config/redis');
  const { stripe } = await import('../config/stripe');
  const { generateAccessToken } = await import('../config/jwt');
  const { errorHandler } = await import('../middleware/errorHandler');
  const { createAccount, PARTNER_SIGNUP_TRIAL_PLAN } = await import('./auth.service');
  const { applyToProgram, getPartnerMe } = await import('./partner.service');
  const admin = await import('./partner-admin.service');
  const planSvc = await import('./partner-plan.service');
  const demoSvc = await import('./partner-demo.service');
  const dir = await import('./partner-directory.service');
  const signup = await import('./partner-signup.service');
  const agentService = await import('./agent.service');
  const { checkContactLimit, getContactUsage } = await import('./contact.service');
  const { replyGate } = await import('./reply-gate');
  const usage = await import('./usage.service');
  const { widgetPublicConfig } = await import('./widget-config');
  const { resolveOAuthIdentity } = await import('./social-auth.service');
  const { recordPlanInvoiceCommission, planInvoiceFacts } = await import('./partner-commissions.service');
  const stripeService = await import('./stripe.service');
  const adminRouter = (await import('../routes/admin')).default;
  const authRouter = (await import('../routes/auth')).default;
  const billingRouter = (await import('../routes/billing')).default;
  const cookieParser = (await import('cookie-parser')).default;

  const customers = stripe.customers as unknown as { create: (p: { metadata: { orgId: string } }) => Promise<{ id: string }> };
  customers.create = async (p) => ({ id: `cus_w65_${p.metadata.orgId}` });
  const piToInvoice = new Map<string, string>();
  (stripe as unknown as { invoicePayments: { list: (p: { payment: { payment_intent: string } }) => Promise<{ data: Array<{ invoice: string }> }> } }).invoicePayments = {
    list: async (p) => ({ data: piToInvoice.has(p.payment.payment_intent) ? [{ invoice: piToInvoice.get(p.payment.payment_intent)! }] : [] }),
  };

  const tag = crypto.randomBytes(4).toString('hex');
  const mail = (n: string) => `w65-${n}-${tag}@example.test`;
  const userIds: string[] = [];
  const orgIds: string[] = [];
  const profileIds: string[] = [];
  const noMail = { sendInternal: async () => undefined, sendConfirmation: async () => undefined };
  const sent: Array<{ kind: string; to: string; extra?: unknown }> = [];
  const statusMailer: Parameters<typeof admin.setPartnerStatus>[2] = {
    approved: async (to, code) => { sent.push({ kind: 'approved', to: to.email, extra: code }); },
    rejected: async (to, reason) => { sent.push({ kind: 'rejected', to: to.email, extra: reason }); },
  };
  const payoutMailer: Parameters<typeof admin.registerPayout>[3] = {
    paid: async (to, p) => { sent.push({ kind: 'paid', to: to.email, extra: p.amountUsd }); },
  };

  async function waitCustomer(orgId: string) {
    for (let i = 0; i < 50; i++) {
      const c = await query<{ stripe_customer_id: string | null }>('SELECT stripe_customer_id FROM organizations WHERE id = $1', [orgId]);
      if (c.rows[0]?.stripe_customer_id) return;
      await new Promise((res) => setTimeout(res, 20));
    }
  }
  async function account(n: string, opts: { plan?: string; trialDays?: number | null } = {}) {
    const r = await createAccount({
      email: mail(n), name: `Persona ${n}`, organizationName: `W65 ${n} ${tag}`, passwordHash: 'x', passwordSet: true,
      emailVerified: true, language: 'es',
    });
    userIds.push(r.user.id);
    orgIds.push(r.org.id);
    await waitCustomer(r.org.id);
    // Por defecto: prueba vencida y suspendida (sin plan pagado), salvo que se pida otra cosa
    const trial = opts.trialDays === undefined ? null : opts.trialDays;
    await query(
      `UPDATE organizations SET plan = $2, trial_ends_at = $3, is_suspended = $4 WHERE id = $1`,
      [r.org.id, opts.plan ?? 'solo', trial === null ? null : new Date(Date.now() + trial * 86400000).toISOString(), trial === null]
    );
    return { userId: r.user.id, orgId: r.org.id, customer: `cus_w65_${r.org.id}` };
  }
  async function applied(n: string, opts: { plan?: string; trialDays?: number | null } = {}) {
    const a = await account(n, opts);
    await applyToProgram(a.userId, {
      displayName: `Socio ${n}`, country: 'co', website: '', promotionPlan: 'Lo recomiendo a mis clientes.', language: 'es', acceptTerms: true,
    }, noMail);
    const id = (await query<{ id: string }>('SELECT id FROM partners WHERE user_id = $1', [a.userId])).rows[0]!.id;
    return { ...a, partnerId: id };
  }
  const org = async (id: string) =>
    (await query<{ plan: string; is_suspended: boolean; plan_before_partner: string | null; trial_ends_at: string | null; subscription_status: string }>(
      'SELECT plan, is_suspended, plan_before_partner, trial_ends_at, subscription_status FROM organizations WHERE id = $1', [id]
    )).rows[0]!;
  async function makeAgent(orgId: string, name: string, partnerDemoOf: string | null = null) {
    const r = await query<{ id: string }>(
      `INSERT INTO agents (organization_id, name, system_prompt, llm_provider, llm_model, status, partner_demo_of)
       VALUES ($1, $2, 'Eres un agente.', 'openai', 'gpt-4o-mini', 'active', $3) RETURNING id`,
      [orgId, name, partnerDemoOf]
    );
    return r.rows[0]!.id;
  }
  async function commission(partnerId: string, orgId: string, n: number, status: string, amount: number, kind = 'commission') {
    await query(
      `INSERT INTO partner_commissions (partner_id, organization_id, organization_name, kind, stripe_invoice_id, invoice_number, plan,
         billing_interval, list_price_usd, percent, amount_usd, status, hold_until)
       VALUES ($1, $2, 'Cliente', $3, $4, $5, 'starter', 'monthly', 29, 25, $6, $7, NOW())`,
      [partnerId, orgId, kind, `in_w65_${tag}_${partnerId.slice(0, 6)}_${n}_${kind}`, n, amount, status]
    );
  }

  // Super admin para las rutas HTTP (logo)
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/auth', authRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/billing', billingRouter);
  app.use(errorHandler);
  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}/api/admin/partners`;

  try {
    const superAdmin = await account('admin', { trialDays: 10 });
    await query('UPDATE users SET is_super_admin = true WHERE id = $1', [superAdmin.userId]);
    const token = generateAccessToken({ userId: superAdmin.userId, orgId: superAdmin.orgId, role: 'owner', email: mail('admin'), isSuperAdmin: true });

    await t.test('session-status: sin sesión o con una cookie inválida responde 200 limpio, nunca 500', async () => {
      const url = `http://127.0.0.1:${port}/api/auth/session-status`;
      const origin = { Origin: 'http://localhost:3000' };
      for (const headers of [origin, { ...origin, Cookie: 'refresh_token=basura' }, { ...origin, Cookie: 'refresh_token=' }]) {
        const res = await fetch(url, { headers });
        assert.equal(res.status, 200, JSON.stringify(headers));
        assert.deepEqual(await res.json(), { signedIn: false });
      }
      const many = await Promise.all(Array.from({ length: 10 }, () => fetch(url, { headers: origin }).then((r) => r.status)));
      assert.ok(many.every((s) => s === 200), `a la vez: ${many.join(',')}`);
      assert.equal((await fetch(url, { headers: { Origin: 'https://otro.example' } })).status, 403);
    });

    await t.test('paquetes de mensajes: con el plan partner la API los rechaza; con un plan pagado vuelven', async () => {
      // Stripe simulado: la sesión de Checkout de un paquete (nunca la API real)
      const sessions = stripe.checkout.sessions as unknown as { create: (p: unknown) => Promise<{ id: string; url: string }> };
      const realCreate = sessions.create;
      sessions.create = async () => ({ id: 'cs_w65', url: 'https://checkout.example/cs_w65' });
      try {
        const s = await applied('paquetes');
        await admin.setPartnerStatus(s.partnerId, { action: 'approve' }, statusMailer); // pasa a partner
        const tok = generateAccessToken({ userId: s.userId, orgId: s.orgId, role: 'owner', email: mail('paquetes'), isSuperAdmin: false });
        const buy = () => fetch(`http://127.0.0.1:${port}/api/billing/addon`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ addon: 'messages_500' }),
        });
        let res = await buy();
        assert.equal(res.status, 403);
        assert.equal(((await res.json()) as { error: { code: string } }).error.code, 'ADDONS_NOT_AVAILABLE');
        // Compra un plan: el pagado reemplaza a partner y los paquetes vuelven
        await stripeService.updateOrgSubscription({ orgId: s.orgId, plan: 'starter', subscriptionId: `sub_w65p_${tag}`, status: 'active', periodStart: null, periodEnd: null });
        res = await buy();
        assert.equal(res.status, 200, await res.clone().text());
      } finally {
        sessions.create = realCreate;
      }
    });

    // ── Admin: estado y plan `partner` ──
    await t.test('aprobar sin Stripe ni prueba: pasa a partner, activa; manda el correo con el código', async () => {
      const s = await applied('sinplan');
      const r = await admin.setPartnerStatus(s.partnerId, { action: 'approve' }, statusMailer);
      assert.equal(r.status, 'approved');
      assert.equal(r.plan, 'to_partner');
      const o = await org(s.orgId);
      assert.deepEqual([o.plan, o.is_suspended, o.plan_before_partner], [PARTNER_PLAN_ID, false, 'solo']);
      assert.ok(sent.some((m) => m.kind === 'approved' && m.to === mail('sinplan')));
      await assert.rejects(admin.setPartnerStatus(s.partnerId, { action: 'approve' }, statusMailer), { code: 'INVALID_TRANSITION' });
    });

    await t.test('aprobar con Stripe activo no toca el plan; con prueba vigente la conserva y al vencer pasa a partner', async () => {
      const paid = await applied('pagado', { plan: 'starter', trialDays: null });
      await query(`UPDATE organizations SET stripe_subscription_id = 'sub_w65', subscription_status = 'active', is_suspended = false WHERE id = $1`, [paid.orgId]);
      assert.equal((await admin.setPartnerStatus(paid.partnerId, { action: 'approve' }, statusMailer)).plan, 'kept_paid');
      assert.equal((await org(paid.orgId)).plan, 'starter');

      const trial = await applied('prueba', { plan: 'pro', trialDays: 5 });
      assert.equal((await admin.setPartnerStatus(trial.partnerId, { action: 'approve' }, statusMailer)).plan, 'kept_trial');
      assert.equal((await org(trial.orgId)).plan, 'pro');
      // Vence: expireTrials la pasa a partner (no la suspende); un no socio con la prueba vencida no se mueve
      const normal = await account('normal', { plan: 'pro', trialDays: 5 });
      await query(`UPDATE organizations SET trial_ends_at = NOW() - INTERVAL '1 minute' WHERE id = ANY($1::uuid[])`, [[trial.orgId, normal.orgId]]);
      const moved = await planSvc.moveExpiredPartnerTrials();
      assert.ok(moved.includes(trial.orgId));
      assert.ok(!moved.includes(normal.orgId));
      const o = await org(trial.orgId);
      assert.deepEqual([o.plan, o.is_suspended, o.trial_ends_at], [PARTNER_PLAN_ID, false, null]);
    });

    await t.test('rechazar con motivo (correo); suspender pausa el demo, quita partner y despublica la ficha; reactivar', async () => {
      const r = await applied('rechazo');
      await admin.setPartnerStatus(r.partnerId, { action: 'reject', reason: 'Sin sitio publicado.' }, statusMailer);
      assert.deepEqual(sent.find((m) => m.kind === 'rejected' && m.to === mail('rechazo'))?.extra, 'Sin sitio publicado.');

      const s = await applied('suspende');
      await admin.setPartnerStatus(s.partnerId, { action: 'approve' }, statusMailer);
      const demo = await makeAgent(s.orgId, 'Demo', s.partnerId);
      const p = await dir.createDirectoryProfile({
        partnerId: s.partnerId, name: `Ficha ${tag}`, url: 'https://agencia.example', services: ['training'], countries: ['co'],
        languages: ['es'], tagEs: 'Agencia', tagEn: 'Agency', descriptionEs: 'Agencia de pruebas.', descriptionEn: 'Test agency.',
        published: true, sortOrder: 500,
      });
      profileIds.push(p.id);
      const res = await admin.setPartnerStatus(s.partnerId, { action: 'suspend' }, statusMailer);
      assert.deepEqual([res.demoPaused, res.leftPartnerPlan], [true, true]);
      const o = await org(s.orgId);
      assert.deepEqual([o.plan, o.is_suspended], ['solo', true], 'vuelve a su plan anterior, suspendida');
      assert.equal((await query<{ status: string }>('SELECT status FROM agents WHERE id = $1', [demo])).rows[0]!.status, 'draft');
      assert.equal((await dir.getDirectoryProfile(p.id)).published, false);
      const me = await getPartnerMe(s.userId);
      assert.equal('dashboard' in me ? me.dashboard : null, null);
      // El demo no se puede volver a publicar mientras esté suspendido
      await assert.rejects(agentService.publishAgent(s.orgId, demo, s.userId), { code: 'DEMO_AGENT_PAUSED' });
      await admin.setPartnerStatus(s.partnerId, { action: 'reactivate' }, statusMailer);
      assert.equal((await org(s.orgId)).plan, PARTNER_PLAN_ID);
    });

    // ── Stripe frente a partner ──
    await t.test('comprar reemplaza a partner; cancelar vuelve a partner mientras siga aprobado', async () => {
      const s = await applied('compra');
      await admin.setPartnerStatus(s.partnerId, { action: 'approve' }, statusMailer);
      await stripeService.updateOrgSubscription({ orgId: s.orgId, plan: 'starter', subscriptionId: `sub_w65_${tag}`, status: 'active', periodStart: null, periodEnd: null });
      let o = await org(s.orgId);
      assert.deepEqual([o.plan, o.plan_before_partner], ['starter', null]);
      await stripeService.handleWebhookEvent({
        id: `evt_w65_${tag}_del`, type: 'customer.subscription.deleted',
        data: { object: { id: `sub_w65_${tag}`, metadata: { orgId: s.orgId }, status: 'canceled' } },
      } as unknown as Stripe.Event);
      o = await org(s.orgId);
      assert.deepEqual([o.plan, o.is_suspended], [PARTNER_PLAN_ID, false]);
      // Un no socio que cancela se suspende como siempre
      const n = await account('cancela', { plan: 'starter', trialDays: 3 });
      await stripeService.handleWebhookEvent({
        id: `evt_w65_${tag}_del2`, type: 'customer.subscription.deleted',
        data: { object: { id: 'sub_x', metadata: { orgId: n.orgId }, status: 'canceled' } },
      } as unknown as Stripe.Event);
      o = await org(n.orgId);
      assert.deepEqual([o.plan, o.is_suspended], ['starter', true]);
    });

    // ── Condiciones, anular, ajuste, corte y pago ──
    await t.test('condiciones propias: aplican solo a las comisiones nuevas', async () => {
      const s = await applied('terminos');
      await admin.setPartnerStatus(s.partnerId, { action: 'approve' }, statusMailer);
      const client = await account('cliente-t', { plan: 'starter', trialDays: 3 });
      await query('UPDATE organizations SET referred_by_partner_id = $2 WHERE id = $1', [client.orgId, s.partnerId]);
      const facts = (n: number) => planInvoiceFacts({
        id: `in_w65t_${tag}_${n}`, amount_paid: 2900, billing_reason: 'subscription_cycle', discounts: [], total_discount_amounts: [],
        parent: { subscription_details: { subscription: 's', metadata: { plan: 'starter', interval: 'monthly' } } },
      } as unknown as Stripe.Invoice);
      await recordPlanInvoiceCommission(client.orgId, facts(1));
      await query(`INSERT INTO billing_events (organization_id, stripe_event_id, event_type, amount, metadata) VALUES ($1, $2, 'invoice.payment_succeeded', 2900, $3)`,
        [client.orgId, `evt_w65t_${tag}_1`, JSON.stringify({ invoiceId: `in_w65t_${tag}_1`, planInvoice: true })]);
      await admin.setPartnerTerms(s.partnerId, { tier: 'expert', commissionPercent: 30, commissionInvoices: 6 });
      await recordPlanInvoiceCommission(client.orgId, facts(2));
      const rows = (await query<{ invoice_number: number; percent: string }>(
        `SELECT invoice_number, percent FROM partner_commissions WHERE partner_id = $1 AND kind = 'commission' ORDER BY invoice_number`, [s.partnerId]
      )).rows;
      assert.deepEqual(rows.map((r) => [r.invoice_number, Number(r.percent)]), [[1, 25], [2, 30]]);
      const d = await admin.getPartnerDetail(s.partnerId);
      assert.deepEqual([d.tier, d.effectiveTerms.percent, d.effectiveTerms.invoices], ['expert', 30, 6]);
    });

    await t.test('anular (pendiente sí, pagada no), ajustes positivo y negativo, corte y pago', async () => {
      const s = await applied('corte');
      await admin.setPartnerStatus(s.partnerId, { action: 'approve' }, statusMailer);
      await commission(s.partnerId, s.orgId, 1, 'approved', 19.75);
      await commission(s.partnerId, s.orgId, 2, 'approved', 19.75);
      await commission(s.partnerId, s.orgId, 2, 'approved', 20, 'bonus');
      await commission(s.partnerId, s.orgId, 3, 'pending', 19.75);
      await commission(s.partnerId, s.orgId, 4, 'paid', 19.75);
      const list = (await admin.getPartnerDetail(s.partnerId)).commissions;
      const pending = list.find((c) => c.status === 'pending')!;
      const paid = list.find((c) => c.status === 'paid')!;
      await admin.voidCommission(s.partnerId, pending.id, { note: 'Cliente de prueba' }, superAdmin.userId);
      await assert.rejects(admin.voidCommission(s.partnerId, paid.id, { note: 'Ya pagada' }, superAdmin.userId), { code: 'INVALID_TRANSITION' });
      await admin.addAdjustment(s.partnerId, { amountUsd: -9.5, note: 'Reembolso parcial de la factura 2' }, superAdmin.userId);
      await admin.addAdjustment(s.partnerId, { amountUsd: 5, note: 'Bono por evento' }, superAdmin.userId);

      // web-86: sin documento fiscal aprobado ni método de pago no sale el pago (ni se puede registrar)
      const blocked = (await admin.payoutCut()).rows.find((r) => r.partnerId === s.partnerId)!;
      assert.deepEqual([blocked.payable, blocked.payoutBlockers], [false, ['missing_document', 'missing_method']]);
      await assert.rejects(
        admin.registerPayout(s.partnerId, { paidAt: '2027-01-05', amountUsd: 55, reference: 'TRX-0' }, superAdmin.userId, payoutMailer),
        { code: 'PAYOUT_NOT_READY' }
      );
      await query(
        `INSERT INTO partner_documents (partner_id, kind, form_type, entity_type, us_person, status, storage_key, size_bytes, sha256)
         VALUES ($1, 'tax_form', 'W-8BEN', 'person', false, 'approved', $2, 10, 'x')`,
        [s.partnerId, `w65/${s.partnerId}.pdf`]
      );
      await query(
        `INSERT INTO partner_payout_methods (partner_id, method, masked, ciphertext, iv, key_version) VALUES ($1, 'wise', 'a***@b.co', $2, $3, 1)`,
        [s.partnerId, Buffer.alloc(32), Buffer.alloc(12)]
      );

      const cut = await admin.payoutCut();
      const row = cut.rows.find((r) => r.partnerId === s.partnerId)!;
      assert.equal(row.totalUsd, 55); // 19.75 + 19.75 + 20 - 9.5 + 5
      assert.equal(row.adjustmentsUsd, -4.5);
      assert.equal(row.payable, true);
      const csv = await admin.payoutCutCsv();
      assert.match(csv, /55\.00/);

      await assert.rejects(
        admin.registerPayout(s.partnerId, { paidAt: '2027-01-05', amountUsd: 54.99, reference: 'TRX-1' }, superAdmin.userId, payoutMailer),
        { code: 'AMOUNT_MISMATCH' }
      );
      const p = await admin.registerPayout(s.partnerId, { paidAt: '2027-01-05', amountUsd: 55, reference: 'TRX-1', note: 'Enero' }, superAdmin.userId, payoutMailer);
      assert.equal(p.items, 5);
      const after = (await query<{ status: string; n: string }>(
        `SELECT status, COUNT(*) AS n FROM partner_commissions WHERE partner_id = $1 AND payout_id = $2 GROUP BY status`, [s.partnerId, p.id]
      )).rows;
      assert.deepEqual(after.map((r) => [r.status, Number(r.n)]), [['paid', 5]]);
      assert.ok(sent.some((m) => m.kind === 'paid' && m.extra === 55));
      await assert.rejects(
        admin.registerPayout(s.partnerId, { paidAt: '2027-01-05', amountUsd: 55, reference: 'TRX-1' }, superAdmin.userId, payoutMailer),
        { code: 'NOTHING_TO_PAY' },
        'no se paga dos veces'
      );
      const me = await getPartnerMe(s.userId);
      assert.ok('dashboard' in me && me.dashboard && me.dashboard.payouts.length === 1);

      // Total negativo: no se paga y se arrastra
      await admin.addAdjustment(s.partnerId, { amountUsd: -3, note: 'Descuento' }, superAdmin.userId);
      const neg = (await admin.payoutCut()).rows.find((r) => r.partnerId === s.partnerId)!;
      assert.deepEqual([neg.totalUsd, neg.payable], [-3, false]);
      await assert.rejects(
        admin.registerPayout(s.partnerId, { paidAt: '2027-02-05', amountUsd: 3, reference: 'TRX-2' }, superAdmin.userId, payoutMailer),
        { code: 'NOTHING_TO_PAY' }
      );
    });

    await t.test('reembolso parcial: alerta en la ficha y el corte hasta "Revisado"; otro parcial la reabre', async () => {
      const s = await applied('parcial');
      await admin.setPartnerStatus(s.partnerId, { action: 'approve' }, statusMailer);
      const client = await account('cliente-p', { plan: 'starter', trialDays: 3 });
      await commission(s.partnerId, client.orgId, 1, 'approved', 7.25);
      const invoiceId = `in_w65_${tag}_${s.partnerId.slice(0, 6)}_1_commission`;
      const pi = `pi_w65_${tag}`;
      piToInvoice.set(pi, invoiceId);
      const refundEvent = (id: string, amount: number) => stripeService.handleWebhookEvent({
        id, type: 'charge.refunded',
        data: { object: { id: `ch_w65_${tag}`, customer: client.customer, payment_intent: pi, refunded: false, amount_refunded: amount } },
      } as unknown as Stripe.Event);
      await refundEvent(`evt_w65_${tag}_p1`, 1000);
      let d = await admin.getPartnerDetail(s.partnerId);
      assert.equal(d.refundAlerts.length, 1);
      assert.deepEqual([d.refundAlerts[0]!.invoiceNumber, d.refundAlerts[0]!.amountRefundedUsd], [1, 10]);
      assert.ok((await admin.payoutCut()).refundAlerts.some((a) => a.partnerId === s.partnerId));
      assert.equal(d.commissions[0]!.status, 'approved', 'el parcial no toca la comisión');
      await admin.reviewRefundAlert(s.partnerId, d.refundAlerts[0]!.id, superAdmin.userId);
      assert.equal((await admin.getPartnerDetail(s.partnerId)).refundAlerts.length, 0);
      await refundEvent(`evt_w65_${tag}_p2`, 1500);
      d = await admin.getPartnerDetail(s.partnerId);
      assert.deepEqual(d.refundAlerts.map((a) => a.amountRefundedUsd), [15]);
    });

    // ── Directorio ──
    await t.test('directorio público: solo publicadas sin socio o con socio aprobado; migradas incluidas', async () => {
      await dir.clearDirectoryCache();
      const es = await dir.getPublicDirectory('es');
      assert.ok(es.some((p) => p.name === 'Dysruptia'));
      assert.ok(es.some((p) => p.name === 'Data Solutions Group'));
      assert.equal(es.find((p) => p.name === 'Dysruptia')!.logo!.src, '/site/img/partners/partner-dys-es.webp');
      const en = await dir.getPublicDirectory('en');
      assert.equal(en.find((p) => p.name === 'Dysruptia')!.logo!.src, '/site/img/partners/partner-dys-en.webp');
      assert.equal(en.find((p) => p.name === 'Dysruptia')!.tag, 'Digital marketing and AI services agency');

      const ap = await applied('ficha');
      const hidden = await dir.createDirectoryProfile({
        partnerId: null, name: `Oculta ${tag}`, url: 'https://oculta.example', services: [], countries: ['latam'], languages: ['es'],
        tagEs: 'Oculta', tagEn: 'Hidden', descriptionEs: 'No publicada todavía.', descriptionEn: 'Not published yet.', published: false, sortOrder: 900,
      });
      profileIds.push(hidden.id);
      await assert.rejects(dir.createDirectoryProfile({
        partnerId: ap.partnerId, name: `Pendiente ${tag}`, url: 'https://p.example', services: [], countries: ['co'], languages: ['es'],
        tagEs: 'Pendiente', tagEn: 'Pending', descriptionEs: 'Socio sin aprobar.', descriptionEn: 'Not approved.', published: true, sortOrder: 900,
      }), { code: 'PARTNER_NOT_APPROVED' });
      const list = await dir.getPublicDirectory('es');
      assert.ok(!list.some((p) => p.name.includes(tag)), 'ni la oculta ni las de socios suspendidos');
    });

    await t.test('guardar o borrar una ficha avisa a la web al momento (con REVALIDATE_SECRET)', async () => {
      const calls: Array<{ url: string; secret: string | null }> = [];
      const fakeFetch = (async (url: string, init?: RequestInit) => {
        calls.push({ url, secret: new Headers(init?.headers).get('x-revalidate-secret') });
        return new Response('{}', { status: 200 });
      }) as unknown as typeof fetch;
      const before = process.env['REVALIDATE_SECRET'];
      process.env['REVALIDATE_SECRET'] = 'secreto-de-prueba';
      try {
        await dir.clearDirectoryCache({ fetch: fakeFetch });
        assert.equal(calls.length, 1);
        assert.match(calls[0]!.url, /\/internal\/revalidate\/partners-directory$/);
        assert.equal(calls[0]!.secret, 'secreto-de-prueba');
        // Si la web no responde, guardar no falla
        await dir.clearDirectoryCache({ fetch: (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch });
        delete process.env['REVALIDATE_SECRET'];
        await dir.clearDirectoryCache({ fetch: fakeFetch });
        assert.equal(calls.length, 1, 'sin secreto no avisa');
      } finally {
        if (before === undefined) delete process.env['REVALIDATE_SECRET'];
        else process.env['REVALIDATE_SECRET'] = before;
      }
    });

    await t.test('logo: tipo y tamaño inválidos se rechazan; uno válido guarda sus medidas', async () => {
      const p = await dir.createDirectoryProfile({
        partnerId: null, name: `Logo ${tag}`, url: 'https://logo.example', services: [], countries: [], languages: ['en'],
        tagEs: 'Logo', tagEn: 'Logo', descriptionEs: 'Ficha con logo.', descriptionEn: 'Profile with logo.', published: false, sortOrder: 900,
      });
      profileIds.push(p.id);
      const upload = (body: Buffer, name: string, type: string, lang = 'es') => {
        const form = new FormData();
        form.append('logo', new Blob([new Uint8Array(body)], { type }), name);
        return fetch(`${base}/directory/${p.id}/logo/${lang}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
      };
      let res = await upload(Buffer.from('no soy una imagen'), 'logo.png', 'image/png');
      assert.equal(res.status, 400);
      assert.equal(((await res.json()) as { error: { code: string } }).error.code, 'INVALID_IMAGE');
      res = await upload(Buffer.from('<svg/>'), 'logo.svg', 'image/svg+xml');
      assert.equal(res.status, 400);
      res = await upload(Buffer.alloc(1024 * 1024 + 10, 1), 'grande.png', 'image/png');
      assert.equal(res.status, 413);
      const png = await sharp({ create: { width: 240, height: 120, channels: 3, background: '#ffffff' } }).png().toBuffer();
      res = await upload(png, 'logo.png', 'image/png', 'en');
      assert.equal(res.status, 200);
      const saved = await dir.getDirectoryProfile(p.id);
      assert.deepEqual([saved.logoEn?.width, saved.logoEn?.height], [240, 120]);
      assert.equal(saved.logoEs, null);
      // Una ficha sin logo en ES usa el de EN
      assert.equal(dir.toPublic({ ...(await query('SELECT * FROM partner_directory_profiles WHERE id = $1', [p.id])).rows[0] } as never, 'es').logo?.width, 240);
      await dir.deleteDirectoryProfile(p.id, `${process.cwd()}/uploads/avatars`, process.env['API_BASE_URL'] ?? 'http://localhost:4000');
      profileIds.splice(profileIds.indexOf(p.id), 1);
    });

    // ── Agente de demo ──
    await t.test('demo: uno por socio aprobado; fuera del límite de agentes; el duplicado sí cuenta', async () => {
      const s = await applied('demo', { plan: 'solo', trialDays: 10 });
      await assert.rejects(demoSvc.resolveDemoCreation(s.userId, s.orgId), { code: 'NOT_APPROVED_PARTNER' });
      await admin.setPartnerStatus(s.partnerId, { action: 'approve' }, statusMailer);
      const pid = await demoSvc.resolveDemoCreation(s.userId, s.orgId);
      const demo = await agentService.createAgent(s.orgId, 'solo', {
        name: 'Demo', systemPrompt: 'Hola', llmProvider: 'openai', llmModel: 'gpt-4o-mini',
      }, { partnerDemoOf: pid });
      assert.equal(demo.partnerDemoOf, pid);
      assert.equal((demo.webConfig as Record<string, unknown>)['show_powered_by'], true);
      await assert.rejects(demoSvc.resolveDemoCreation(s.userId, s.orgId), { code: 'DEMO_AGENT_EXISTS' });
      // Solo permite 1 agente: el demo no cuenta, así que todavía cabe uno normal
      const normal = await agentService.createAgent(s.orgId, 'solo', { name: 'Normal', systemPrompt: 'x', llmProvider: 'openai', llmModel: 'gpt-4o-mini' });
      await assert.rejects(agentService.duplicateAgent(s.orgId, demo.id, 'solo'), { code: 'PLAN_LIMIT_REACHED' }, 'el duplicado es normal y cuenta');
      assert.equal(normal.partnerDemoOf, null);

      // "Funciona con GenSmart" no se puede apagar
      const updated = await agentService.updateAgent(s.orgId, demo.id, { webConfig: { show_powered_by: false, primary_color: '#000000' } });
      assert.equal((updated.webConfig as Record<string, unknown>)['show_powered_by'], true);
      const cfg = widgetPublicConfig({ id: demo.id, name: 'Demo', avatar_url: null, avatar_initials: null, partner_demo_of: pid },
        { show_powered_by: false }, 'Hola', { plan: 'solo', slug: 'x' });
      assert.equal(cfg.show_powered_by, true);
      assert.deepEqual(cfg.accepts, { images: true, voice: true }, 'Pro en una organización Solo');

      // web-75: el aviso de IA tampoco se puede apagar en el agente de demo
      const noNotice = await agentService.updateAgent(s.orgId, demo.id, { webConfig: { show_ai_notice: false } }, { userId: s.userId });
      assert.equal((noNotice.webConfig as Record<string, unknown>)['show_ai_notice'], true);
      assert.equal('ai_notice_hidden_by' in (noNotice.webConfig as Record<string, unknown>), false);
      const cfg75 = widgetPublicConfig({ id: demo.id, name: 'Demo', avatar_url: null, avatar_initials: null, partner_demo_of: pid },
        { show_ai_notice: false }, 'Hola', { plan: 'solo', slug: 'x' });
      assert.equal(cfg75.show_ai_notice, true);
    });

    await t.test('demo: mensajes y contactos con topes propios, fuera del plan', async () => {
      const s = await applied('topes');
      await admin.setPartnerStatus(s.partnerId, { action: 'approve' }, statusMailer); // pasa a partner (0 mensajes)
      const demoId = await makeAgent(s.orgId, 'Demo', s.partnerId);
      const orgRow = { plan: PARTNER_PLAN_ID, is_suspended: false, byo_openai_key_encrypted: null, byo_anthropic_key_encrypted: null };
      assert.equal((await replyGate(s.orgId, orgRow, 'openai')).kind, 'usage_limit', 'partner no tiene mensajes propios');
      assert.equal((await replyGate(s.orgId, orgRow, 'openai', undefined, { agentId: demoId })).kind, 'ok', 'el demo usa su tope');
      const before = await redis.get(`usage:${s.orgId}:${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}:messages`);
      await usage.incrementDemoMessages(demoId);
      const after = await redis.get(`usage:${s.orgId}:${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}:messages`);
      assert.equal(after, before, 'no suma al plan');
      await redis.set(usage.demoUsageKey(demoId), String(PARTNER_PROGRAM.demoAgent.messagesPerMonth));
      const gate = await replyGate(s.orgId, orgRow, 'openai', undefined, { agentId: demoId });
      assert.deepEqual(gate, { kind: 'usage_limit', current: PARTNER_PROGRAM.demoAgent.messagesPerMonth, limit: PARTNER_PROGRAM.demoAgent.messagesPerMonth });
      await redis.del(usage.demoUsageKey(demoId));

      await query(`INSERT INTO contacts (organization_id, agent_id, name) VALUES ($1, $2, 'A'), ($1, $2, 'B')`, [s.orgId, demoId]);
      const own = await checkContactLimit(s.orgId, demoId);
      assert.deepEqual([own.current, own.limit, own.demoAgentId], [2, PARTNER_PROGRAM.demoAgent.contacts, demoId]);
      assert.equal((await getContactUsage(s.orgId, PARTNER_PLAN_ID)).used, 0, 'no cuentan en el plan');
      assert.equal((await checkContactLimit(s.orgId)).current, 0);
    });

    await t.test('limpiar datos de la demo: borra conversaciones, contactos y citas del agente; una vez al día', async () => {
      const s = await applied('limpia');
      await admin.setPartnerStatus(s.partnerId, { action: 'approve' }, statusMailer);
      const demoId = await makeAgent(s.orgId, 'Demo', s.partnerId);
      const other = await makeAgent(s.orgId, 'Otro');
      await query(`INSERT INTO agent_tools (agent_id, type, name, config, is_enabled) VALUES ($1, 'capture_variable', 'Captura', '{}', true)`, [demoId]).catch(() => undefined);
      const c1 = (await query<{ id: string }>(`INSERT INTO contacts (organization_id, agent_id, name) VALUES ($1, $2, 'Demo C') RETURNING id`, [s.orgId, demoId])).rows[0]!.id;
      const c2 = (await query<{ id: string }>(`INSERT INTO contacts (organization_id, agent_id, name) VALUES ($1, $2, 'Otro C') RETURNING id`, [s.orgId, other])).rows[0]!.id;
      const conv = (await query<{ id: string }>(`INSERT INTO conversations (organization_id, agent_id, contact_id, channel, status) VALUES ($1, $2, $3, 'web', 'active') RETURNING id`, [s.orgId, demoId, c1])).rows[0]!.id;
      await query(`INSERT INTO conversations (organization_id, agent_id, contact_id, channel, status) VALUES ($1, $2, $3, 'web', 'active')`, [s.orgId, other, c2]);
      await query(`INSERT INTO messages (conversation_id, role, content) VALUES ($1, 'user', 'hola')`, [conv]);
      const r = await demoSvc.resetDemoData(s.userId, s.orgId, demoId);
      assert.deepEqual([r.conversations, r.contacts], [1, 1]);
      assert.equal((await query('SELECT 1 FROM contacts WHERE id = $1', [c2])).rowCount, 1, 'lo de otro agente se queda');
      assert.equal((await query('SELECT 1 FROM agents WHERE id = $1', [demoId])).rowCount, 1, 'el agente y su configuración se quedan');
      await assert.rejects(demoSvc.resetDemoData(s.userId, s.orgId, demoId), { code: 'DEMO_RESET_TOO_SOON' });
      const view = await demoSvc.getDemoAgentView(s.partnerId);
      assert.ok(view?.resetAt);
      // Otro usuario no puede limpiar el demo ajeno
      await assert.rejects(demoSvc.resetDemoData(superAdmin.userId, s.orgId, demoId), { code: 'NOT_FOUND' });
    });

    // ── Registro de socio en un paso ──
    await t.test('registro por correo: usuario, organización (prueba Pro, sin cuestionario) y solicitud applied', async () => {
      const r = await signup.registerPartner({
        email: mail('nuevo'), password: 'Clave1234', displayName: `Agencia Nueva ${tag}`, country: 'mx', website: '',
        promotionPlan: 'Con mis clientes de la agencia.', language: 'es', acceptTerms: true, acceptServiceTerms: true, turnstileToken: 'x',
      }, 'es', { ...noMail, sendVerification: async () => undefined });
      const u = (await query<{ id: string; organization_id: string; email_verified: boolean }>('SELECT id, organization_id, email_verified FROM users WHERE email = $1', [mail('nuevo')])).rows[0]!;
      userIds.push(u.id);
      orgIds.push(u.organization_id);
      assert.equal(u.email_verified, false, 'verificación de correo de siempre');
      const o = (await query<{ plan: string; trial_ends_at: string | null; onboarding_survey_eligible: boolean }>(
        'SELECT plan, trial_ends_at, onboarding_survey_eligible FROM organizations WHERE id = $1', [u.organization_id]
      )).rows[0]!;
      assert.deepEqual([o.plan, o.onboarding_survey_eligible], [PARTNER_SIGNUP_TRIAL_PLAN, false]);
      const days = Number((await query<{ value: string }>("SELECT value FROM platform_settings WHERE key = 'trial_duration_days'")).rows[0]!.value);
      const diff = (new Date(o.trial_ends_at!).getTime() - Date.now()) / 86400000;
      assert.ok(Math.abs(diff - days) < 0.01, 'la duración de siempre');
      const p = (await query<{ status: string; signup_from_partners: boolean; code: string }>('SELECT status, signup_from_partners, code FROM partners WHERE user_id = $1', [u.id])).rows[0]!;
      assert.deepEqual([p.status, p.signup_from_partners, p.code], ['applied', true, r.code]);
      const info = await planSvc.partnerSessionInfo(u.id, u.organization_id);
      assert.deepEqual(info, { status: 'applied', home: true, calmNotice: false }, 'va directo a Socios');
    });

    await t.test('registro: correo existente no crea nada; si la solicitud falla, no queda la cuenta', async () => {
      await assert.rejects(signup.registerPartner({
        email: mail('nuevo'), password: 'Clave1234', displayName: `Otra ${tag}`, country: 'co', website: '',
        promotionPlan: 'Con mis clientes de la agencia.', language: 'es', acceptTerms: true, acceptServiceTerms: true, turnstileToken: 'x',
      }, 'es', { ...noMail, sendVerification: async () => undefined }), { code: 'EMAIL_TAKEN' });
      assert.equal((await query('SELECT 1 FROM organizations WHERE name = $1', [`Otra ${tag}`])).rowCount, 0);
      // `language` inválido pasa el tipo pero no el CHECK de partners: falla dentro de la transacción
      await assert.rejects(createAccount({
        email: mail('rollback'), name: 'Rollback', organizationName: `Rollback ${tag}`, passwordHash: 'x', passwordSet: true,
        emailVerified: false, language: 'es',
        partnerApplication: { displayName: 'Rollback', country: 'co', website: '', promotionPlan: 'xxxxxxxxxxxx', language: 'fr' as 'es', acceptTerms: true },
      }));
      assert.equal((await query('SELECT 1 FROM users WHERE email = $1', [mail('rollback')])).rowCount, 0);
      assert.equal((await query('SELECT 1 FROM organizations WHERE name = $1', [`Rollback ${tag}`])).rowCount, 0);
    });

    await t.test('registro con Google: la cuenta y la solicitud al volver; quien ya tenía cuenta va a Socios prellenado', async () => {
      const store = new Map<string, string>();
      const kv = {
        async set(k: string, v: string) { store.set(k, v); return 'OK'; },
        async get(k: string) { return store.get(k) ?? null; },
        async getdel(k: string) { const v = store.get(k) ?? null; store.delete(k); return v; },
        async del(k: string) { store.delete(k); return 1; },
      };
      const draft = await signup.savePartnerDraft({
        displayName: `Google Socio ${tag}`, country: 'pe', website: 'https://g.example', promotionPlan: 'En mis redes y talleres.',
        language: 'en', acceptTerms: true, acceptServiceTerms: true,
      }, kv);
      const provider = { id: 'google' } as unknown as Parameters<typeof resolveOAuthIdentity>[0];
      const state = { provider: 'google' as const, nonce: 'n', codeVerifier: 'v', intent: 'register' as const, from: '/dashboard', lang: 'en' as const, partnerDraft: draft };
      const out = await resolveOAuthIdentity(provider, { sub: `sub-w65-${tag}`, email: mail('google'), emailVerified: true, name: 'G' }, state, kv);
      assert.equal(out.kind, 'session');
      if (out.kind === 'session') assert.equal(out.from, '/dashboard/partners');
      // sign_up: cuenta nueva → la web recibe `signup=google` en /auth/google/done
      if (out.kind === 'session') assert.equal(out.newAccount, true);
      const u = (await query<{ id: string; organization_id: string }>('SELECT id, organization_id FROM users WHERE email = $1', [mail('google')])).rows[0]!;
      userIds.push(u.id);
      orgIds.push(u.organization_id);
      const p = (await query<{ status: string; language: string }>('SELECT status, language FROM partners WHERE user_id = $1', [u.id])).rows[0]!;
      assert.deepEqual([p.status, p.language], ['applied', 'en']);
      assert.equal((await org(u.organization_id)).plan, PARTNER_SIGNUP_TRIAL_PLAN);
      // El token ya se usó: otra vuelta con el mismo borrador y otra identidad no crea nada
      await assert.rejects(resolveOAuthIdentity(provider, { sub: `sub-w65b-${tag}`, email: mail('google2'), emailVerified: true, name: 'G' }, state, kv), { code: 'expired' });
      // Ya tenía cuenta: entra y va a Socios con el formulario prellenado
      const again = await resolveOAuthIdentity(provider, { sub: `sub-w65-${tag}`, email: mail('google'), emailVerified: true, name: 'G' }, state, kv);
      assert.ok(again.kind === 'session' && again.from === '/dashboard/partners?prefill=1');
    });

    await t.test('autorreferido sigue bloqueado en el registro de socio', async () => {
      const s = await applied('auto');
      await admin.setPartnerStatus(s.partnerId, { action: 'approve' }, statusMailer);
      const code = (await query<{ code: string }>('SELECT code FROM partners WHERE id = $1', [s.partnerId])).rows[0]!.code;
      const self = mail('auto').replace('@', '+otro@');
      await signup.registerPartner({
        email: self, password: 'Clave1234', displayName: `Auto ${tag}`, country: 'co', website: '', promotionPlan: 'Me recomiendo a mí mismo.',
        language: 'es', acceptTerms: true, acceptServiceTerms: true, turnstileToken: 'x', ref: code,
      }, 'es', { ...noMail, sendVerification: async () => undefined });
      const u = (await query<{ id: string; organization_id: string }>('SELECT id, organization_id FROM users WHERE email = $1', [self])).rows[0]!;
      userIds.push(u.id);
      orgIds.push(u.organization_id);
      const r = (await query<{ referred_by_partner_id: string | null }>('SELECT referred_by_partner_id FROM organizations WHERE id = $1', [u.organization_id])).rows[0]!;
      assert.equal(r.referred_by_partner_id, null);
    });

    await t.test('sesión: aviso tranquilo solo para el socio con la cuenta suspendida; rechazado sin él', async () => {
      const s = await applied('sesion'); // prueba vencida y suspendida
      assert.deepEqual(await planSvc.partnerSessionInfo(s.userId, s.orgId), { status: 'applied', home: true, calmNotice: true });
      await query('UPDATE partners SET status = $2 WHERE id = $1', [s.partnerId, 'rejected']);
      assert.deepEqual(await planSvc.partnerSessionInfo(s.userId, s.orgId), { status: 'rejected', home: false, calmNotice: false });
      // Un miembro que no es socio no tiene nada
      assert.equal(await planSvc.partnerSessionInfo(superAdmin.userId, s.orgId), null);
      const paid = await applied('sesion-paga', { plan: 'pro', trialDays: null });
      await query(`UPDATE organizations SET is_suspended = false, stripe_subscription_id = 'sub_p', subscription_status = 'active' WHERE id = $1`, [paid.orgId]);
      assert.deepEqual(await planSvc.partnerSessionInfo(paid.userId, paid.orgId), { status: 'applied', home: false, calmNotice: false });
    });
  } finally {
    server.close();
    const partners = await query<{ id: string }>('SELECT id FROM partners WHERE user_id = ANY($1::uuid[])', [userIds]);
    const pIds = partners.rows.map((r) => r.id);
    if (profileIds.length) await query('DELETE FROM partner_directory_profiles WHERE id = ANY($1::uuid[])', [profileIds]);
    await query('DELETE FROM partner_directory_profiles WHERE partner_id = ANY($1::uuid[])', [pIds]);
    await query('DELETE FROM partner_refund_alerts WHERE partner_id = ANY($1::uuid[])', [pIds]);
    await query('DELETE FROM partner_commissions WHERE partner_id = ANY($1::uuid[])', [pIds]);
    await query('DELETE FROM partner_payouts WHERE partner_id = ANY($1::uuid[])', [pIds]);
    await query('DELETE FROM billing_events WHERE organization_id = ANY($1::uuid[])', [orgIds]);
    await query('DELETE FROM conversations WHERE organization_id = ANY($1::uuid[])', [orgIds]);
    await query('DELETE FROM contacts WHERE organization_id = ANY($1::uuid[])', [orgIds]);
    await query('DELETE FROM agents WHERE organization_id = ANY($1::uuid[])', [orgIds]);
    await query('UPDATE organizations SET referred_by_partner_id = NULL WHERE id = ANY($1::uuid[])', [orgIds]);
    await query('DELETE FROM partners WHERE id = ANY($1::uuid[])', [pIds]);
    await query('DELETE FROM email_verification_tokens WHERE user_id = ANY($1::uuid[])', [userIds]).catch(() => undefined);
    await query('DELETE FROM user_organizations WHERE user_id = ANY($1::uuid[]) OR organization_id = ANY($1::uuid[])', [[...userIds, ...orgIds]]);
    await query('DELETE FROM refresh_tokens WHERE user_id = ANY($1::uuid[])', [userIds]).catch(() => undefined);
    await query('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
    await query('DELETE FROM organizations WHERE id = ANY($1::uuid[])', [orgIds]);
    await dir.clearDirectoryCache();
    redis.disconnect();
    await pool.end();
  }
});
