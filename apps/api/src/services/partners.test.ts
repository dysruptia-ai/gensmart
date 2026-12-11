/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-64: programa de socios (núcleo).
 * - Siempre: código legible sin ambiguos, normalización del enlace, autorreferido por correo, precio de
 *   lista y monto, qué factura cuenta como "del plan" (paquete, 0 USD, prorrateo, descuento).
 * - Con PARTNERS_DB_TEST=1 (solo filas `@example.test` propias, se borran al final; Stripe simulado,
 *   nunca la API real; SMTP_HOST vacío): clics, atribución por correo y por Google, último enlace,
 *   autorreferido, subcuenta, facturas 1–13, trimestral y anual, 0 USD, webhook repetido, bono con y sin
 *   cupón, reembolso antes y después de pagar, aprobación a los 15 días y condiciones propias del socio.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type Stripe from 'stripe';
import { PARTNER_CODE_REGEX, PARTNER_PROGRAM, PRICING, commissionAmount, normalizePartnerCode, partnerListPrice } from '@gensmart/shared';
import { generatePartnerCode, normalizeEmailForSelfReferral } from './partner.service';
import { planInvoiceFacts } from './partner-commissions.service';

test('código (web-78): 10 caracteres al azar sin I, O, 0 ni 1, sin el nombre del socio', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 500; i++) {
    const code = generatePartnerCode();
    assert.match(code, PARTNER_CODE_REGEX);
    assert.equal(code.length, 10);
    assert.doesNotMatch(code, /[01OI]/);
    seen.add(code);
  }
  assert.equal(seen.size, 500, '32^10 combinaciones: 500 seguidos no se repiten');
  // con un azar fijo, sale del alfabeto en orden
  let n = 0;
  assert.equal(generatePartnerCode(() => n++), 'ABCDEFGHJK');
});

test('normalización: minúsculas, espacios y guiones al escribirlo a mano; el formato viejo ya no sirve', () => {
  assert.equal(normalizePartnerCode(' k7m2qx9prt '), 'K7M2QX9PRT');
  assert.equal(normalizePartnerCode('k7m2 qx9p rt'), 'K7M2QX9PRT');
  assert.equal(normalizePartnerCode('K7M2-QX9P-RT'), 'K7M2QX9PRT');
  assert.equal(normalizePartnerCode('K7M2QX9PR0'), null, 'sin 0');
  assert.equal(normalizePartnerCode('K7M2QX9PRI'), null, 'sin I');
  assert.equal(normalizePartnerCode('K7M2QX9PR'), null, 'corto');
  assert.equal(normalizePartnerCode('K7M2QX9PRTA'), null, 'largo');
  assert.equal(normalizePartnerCode('GENNER-3Y2'), null, 'formato viejo');
  assert.equal(normalizePartnerCode('PRUEBA-JVL'), null, 'formato viejo');
  assert.equal(normalizePartnerCode(null), null);
});

test('autorreferido: mismo correo sin etiqueta + ni puntos de Gmail', () => {
  assert.equal(normalizeEmailForSelfReferral('Juan.Perez+socio@gmail.com'), 'juanperez@gmail.com');
  assert.equal(normalizeEmailForSelfReferral('ana+x@empresa.co'), 'ana@empresa.co');
  assert.notEqual(normalizeEmailForSelfReferral('a.b@empresa.co'), normalizeEmailForSelfReferral('ab@empresa.co'));
});

test('precio de lista y monto salen de PRICING y del porcentaje', () => {
  assert.equal(partnerListPrice('pro', 'yearly'), PRICING.pro.yearly);
  assert.equal(partnerListPrice('pro', 'weekly'), null);
  assert.equal(partnerListPrice('free', 'monthly'), null);
  assert.equal(commissionAmount(PRICING.starter.quarterly, 25), Math.round(PRICING.starter.quarterly * 25) / 100);
});

function invoice(over: Partial<Record<string, unknown>> = {}): Stripe.Invoice {
  return {
    id: 'in_x',
    customer: 'cus_x',
    amount_paid: 2900,
    billing_reason: 'subscription_cycle',
    discounts: [],
    total_discount_amounts: [],
    parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_x', metadata: { plan: 'starter', interval: 'monthly' } } },
    ...over,
  } as unknown as Stripe.Invoice;
}

test('factura del plan: suscripción + alta o renovación + monto > 0', () => {
  assert.equal(planInvoiceFacts(invoice()).countsAsPlanInvoice, true);
  assert.equal(planInvoiceFacts(invoice({ billing_reason: 'subscription_create' })).countsAsPlanInvoice, true);
  assert.equal(planInvoiceFacts(invoice({ amount_paid: 0 })).countsAsPlanInvoice, false, '0 USD');
  assert.equal(planInvoiceFacts(invoice({ billing_reason: 'subscription_update' })).countsAsPlanInvoice, false, 'prorrateo');
  assert.equal(planInvoiceFacts(invoice({ parent: null, billing_reason: 'manual' })).countsAsPlanInvoice, false, 'sin suscripción (paquete)');
  assert.equal(planInvoiceFacts(invoice({ discounts: ['di_1'] })).discounted, true);
  assert.equal(planInvoiceFacts(invoice({ total_discount_amounts: [{ amount: 290, discount: 'di_1' }] })).discounted, true);
  const f = planInvoiceFacts(invoice());
  assert.deepEqual([f.plan, f.interval, f.discounted], ['starter', 'monthly', false]);
});

// ---------- con base de datos ----------

const dbEnabled = process.env['PARTNERS_DB_TEST'] === '1';

test('socios con la base', { skip: !dbEnabled }, async (t) => {
  const { query, pool } = await import('../config/database');
  const { redis } = await import('../config/redis');
  const { stripe } = await import('../config/stripe');
  const { createAccount } = await import('./auth.service');
  const { resolveOAuthIdentity, completeOAuthSignup } = await import('./social-auth.service');
  const { applyToProgram, getPartnerMe, recordPartnerClick } = await import('./partner.service');
  const { approveDueCommissions } = await import('./partner-commissions.service');
  const stripeService = await import('./stripe.service');
  const subAccounts = await import('./sub-account.service');

  // Stripe simulado: el cliente nace con un id conocido; el cobro apunta a la factura del fixture
  const customers = stripe.customers as unknown as { create: (p: { metadata: { orgId: string } }) => Promise<{ id: string }> };
  customers.create = async (p) => ({ id: `cus_ip64_${p.metadata.orgId}` });
  const piToInvoice = new Map<string, string>();
  (stripe as unknown as { invoicePayments: { list: (p: { payment: { payment_intent: string } }) => Promise<{ data: Array<{ invoice: string }> }> } }).invoicePayments = {
    list: async (p) => ({ data: piToInvoice.has(p.payment.payment_intent) ? [{ invoice: piToInvoice.get(p.payment.payment_intent)! }] : [] }),
  };

  const tag = crypto.randomBytes(4).toString('hex');
  const mail = (n: string) => `ip64-${n}-${tag}@example.test`;
  const userIds: string[] = [];
  const orgIds: string[] = [];
  const noMail = { sendInternal: async () => undefined, sendConfirmation: async () => undefined };

  async function account(n: string, ref?: string, email = mail(n)) {
    const r = await createAccount({
      email, name: `Persona ${n}`, organizationName: `IP64 ${n} ${tag}`, passwordHash: 'x', passwordSet: true,
      emailVerified: true, language: 'es', ref,
    });
    userIds.push(r.user.id);
    orgIds.push(r.org.id);
    // createCustomer corre en segundo plano: se espera a que deje el id simulado
    for (let i = 0; i < 50; i++) {
      const c = await query<{ stripe_customer_id: string | null }>('SELECT stripe_customer_id FROM organizations WHERE id = $1', [r.org.id]);
      if (c.rows[0]?.stripe_customer_id) break;
      await new Promise((res) => setTimeout(res, 20));
    }
    return { userId: r.user.id, orgId: r.org.id, customer: `cus_ip64_${r.org.id}` };
  }
  async function makePartner(n: string, status: 'approved' | 'applied' | 'suspended' = 'approved') {
    const a = await account(n);
    const { code } = await applyToProgram(a.userId, {
      displayName: `Socio ${n}`, country: 'co', website: '', promotionPlan: 'Lo recomiendo a mis clientes de la agencia.', language: 'es', acceptTerms: true,
    }, noMail);
    await query(`UPDATE partners SET status = $2, approved_at = NOW() WHERE user_id = $1`, [a.userId, status]);
    const id = (await query<{ id: string }>('SELECT id FROM partners WHERE user_id = $1', [a.userId])).rows[0]!.id;
    return { ...a, code, partnerId: id };
  }
  const referredBy = async (orgId: string) =>
    (await query<{ referred_by_partner_id: string | null }>('SELECT referred_by_partner_id FROM organizations WHERE id = $1', [orgId])).rows[0]!.referred_by_partner_id;

  let evt = 0;
  async function payInvoice(customer: string, n: string, over: Record<string, unknown> = {}, eventId = `evt_ip64_${tag}_${++evt}`) {
    const plan = (over['plan'] as string) ?? 'starter';
    const interval = (over['interval'] as string) ?? 'monthly';
    const inv = invoice({
      id: `in_ip64_${tag}_${n}`, customer,
      amount_paid: Math.round(partnerListPrice(plan, interval)! * 100),
      parent: { type: 'subscription_details', subscription_details: { subscription: `sub_ip64_${tag}`, metadata: { plan, interval } } },
      ...over,
    });
    await stripeService.handleWebhookEvent({ id: eventId, type: 'invoice.payment_succeeded', data: { object: inv } } as unknown as Stripe.Event);
    return eventId;
  }
  async function refund(customer: string, n: string, full = true) {
    const pi = `pi_ip64_${tag}_${n}_${++evt}`;
    piToInvoice.set(pi, `in_ip64_${tag}_${n}`);
    await stripeService.handleWebhookEvent({
      id: `evt_ip64_${tag}_r${evt}`, type: 'charge.refunded',
      data: { object: { id: `ch_${evt}`, customer, payment_intent: pi, refunded: full, amount_refunded: 100 } },
    } as unknown as Stripe.Event);
  }
  const rows = async (partnerId: string) =>
    (await query<{ kind: string; status: string; invoice_number: number; amount_usd: string; stripe_invoice_id: string; void_reason: string | null }>(
      `SELECT kind, status, invoice_number, amount_usd, stripe_invoice_id, void_reason FROM partner_commissions
       WHERE partner_id = $1 ORDER BY invoice_number, kind`, [partnerId]
    )).rows;

  try {
    const socio = await makePartner('socio');
    const otro = await makePartner('otro');
    const pendiente = await makePartner('pendiente', 'applied');

    await t.test('solicitud: una por usuario; queda applied con su código', async () => {
      const fresh = await account('aplica');
      const r = await applyToProgram(fresh.userId, {
        displayName: 'Agencia Uno', country: 'mx', website: 'https://agencia.example', promotionPlan: 'En mis talleres y con mis clientes.', language: 'en', acceptTerms: true,
      }, noMail);
      assert.equal(r.status, 'applied');
      assert.match(r.code, PARTNER_CODE_REGEX);
      await assert.rejects(applyToProgram(fresh.userId, {
        displayName: 'Agencia Uno', country: 'mx', promotionPlan: 'Otra vez la misma solicitud.', language: 'en', acceptTerms: true,
      }, noMail), (e: Error & { code?: string }) => e.code === 'ALREADY_APPLIED');
      await assert.rejects(applyToProgram(fresh.userId, { displayName: 'X' }, noMail), (e: Error & { code?: string }) => e.code === 'VALIDATION_ERROR');
      const me = await getPartnerMe(fresh.userId);
      assert.equal(me.partner?.status, 'applied');
      assert.equal(me.partner?.code, '', 'el código no se muestra hasta aprobar');
      assert.ok('dashboard' in me && me.dashboard === null);
    });

    await t.test('clic: válido una vez por red y día; inválido o no aprobado no guarda nada', async () => {
      const meta = { ip: '203.0.113.64', userAgent: 'test', secret: 'k' };
      assert.equal(await recordPartnerClick({ code: socio.code.toLowerCase(), path: '/precios' }, meta), true);
      assert.equal(await recordPartnerClick({ code: socio.code }, meta), false, 'misma red, mismo día');
      assert.equal(await recordPartnerClick({ code: socio.code }, { ...meta, ip: '203.0.113.65' }), true);
      assert.equal(await recordPartnerClick({ code: 'NADIEZZZZZ' }, meta), false, 'inexistente');
      assert.equal(await recordPartnerClick({ code: pendiente.code }, meta), false, 'no aprobado');
      assert.equal(await recordPartnerClick({ code: '<script>' }, meta), false, 'formato inválido');
      const n = await query<{ n: string }>('SELECT COUNT(*) AS n FROM partner_clicks WHERE partner_id = ANY($1::uuid[])', [[socio.partnerId, pendiente.partnerId]]);
      assert.equal(Number(n.rows[0]!.n), 2);
    });

    await t.test('registro por correo: atribuye a un socio aprobado; no aprobado, autorreferido o código raro no', async () => {
      const a = await account('cliente1', socio.code.toLowerCase());
      assert.equal(await referredBy(a.orgId), socio.partnerId);
      const sig = await query<{ signup_ref_code: string; referred_at: string | null }>('SELECT signup_ref_code, referred_at FROM organizations WHERE id = $1', [a.orgId]);
      assert.equal(sig.rows[0]!.signup_ref_code, socio.code.toLowerCase(), 'signup_ref_code guarda lo que llegó');
      assert.ok(sig.rows[0]!.referred_at);
      assert.equal(await referredBy((await account('cliente-nop', pendiente.code)).orgId), null, 'socio no aprobado');
      assert.equal(await referredBy((await account('cliente-raro', 'GENNER-3Y2')).orgId), null, 'código con el formato viejo');
      // autorreferido: el correo del socio con una etiqueta +
      const selfEmail = mail('socio').replace('@', '+yo@');
      assert.equal(await referredBy((await account('autoref', socio.code, selfEmail)).orgId), null, 'autorreferido');
    });

    await t.test('el último enlace gana: el ref que llega al registro es el de la cookie más reciente', async () => {
      // La web sobrescribe `gs_ref` con cada enlace y manda ese valor: la API atribuye a ese socio
      const a = await account('ultimo', otro.code);
      assert.equal(await referredBy(a.orgId), otro.partnerId);
    });

    await t.test('registro con Google: el ref del estado llega a la organización', async () => {
      const store = new Map<string, string>();
      const kv = {
        async set(k: string, v: string) { store.set(k, v); return 'OK' as const; },
        async get(k: string) { return store.get(k) ?? null; },
        async getdel(k: string) { const v = store.get(k) ?? null; store.delete(k); return v; },
        async del(k: string) { store.delete(k); return 1; },
      };
      const email = mail('google');
      const out = await resolveOAuthIdentity(
        { id: 'google' } as unknown as Parameters<typeof resolveOAuthIdentity>[0],
        { sub: `sub-ip64-${tag}`, email, emailVerified: true, name: 'Google' },
        { provider: 'google', nonce: 'n', codeVerifier: 'v', intent: 'register', from: '/dashboard', lang: 'es', ref: socio.code },
        kv
      );
      assert.equal(out.kind, 'signup');
      if (out.kind !== 'signup') return;
      await completeOAuthSignup({ token: out.token, name: 'Google Persona', organizationName: `IP64 google ${tag}`, acceptTerms: true, language: 'es' }, kv);
      const u = await query<{ id: string; organization_id: string }>('SELECT id, organization_id FROM users WHERE email = $1', [email]);
      userIds.push(u.rows[0]!.id);
      orgIds.push(u.rows[0]!.organization_id);
      assert.equal(await referredBy(u.rows[0]!.organization_id), socio.partnerId);
    });

    await t.test('facturas del plan 1–12 con comisión, la 13 sin; 0 USD y prorrateo no cuentan; repetido sin duplicar', async () => {
      const c = await account('doce', socio.code);
      const ev1 = await payInvoice(c.customer, 'doce-1', { billing_reason: 'subscription_create' });
      await payInvoice(c.customer, 'doce-1', { billing_reason: 'subscription_create' }, `${ev1}-retry`); // reintento con otro id de evento
      await payInvoice(c.customer, 'doce-1', { billing_reason: 'subscription_create' }, ev1); // mismo evento
      await payInvoice(c.customer, 'doce-cero', { amount_paid: 0 });
      await payInvoice(c.customer, 'doce-prorr', { billing_reason: 'subscription_update', amount_paid: 1500 });
      for (let i = 2; i <= 13; i++) await payInvoice(c.customer, `doce-${i}`);
      const r = (await rows(socio.partnerId)).filter((x) => x.stripe_invoice_id.startsWith(`in_ip64_${tag}_doce`));
      const commissions = r.filter((x) => x.kind === 'commission');
      assert.deepEqual(commissions.map((x) => x.invoice_number), Array.from({ length: PARTNER_PROGRAM.commissionInvoices }, (_, i) => i + 1));
      assert.ok(commissions.every((x) => Number(x.amount_usd) === commissionAmount(PRICING.starter.monthly, PARTNER_PROGRAM.commissionPercent)));
      assert.ok(commissions.every((x) => x.status === 'pending'));
      assert.ok(!r.some((x) => x.stripe_invoice_id.endsWith('doce-13')), 'la 13 no');
      const bonus = r.filter((x) => x.kind === 'bonus');
      assert.equal(bonus.length, 1);
      assert.equal(bonus[0]!.invoice_number, PARTNER_PROGRAM.bonusOnInvoice);
      assert.equal(Number(bonus[0]!.amount_usd), PARTNER_PROGRAM.bonusUsd);
    });

    await t.test('trimestral y anual: sobre su precio de lista', async () => {
      const q = await account('trim', otro.code);
      await payInvoice(q.customer, 'trim-1', { plan: 'pro', interval: 'quarterly', billing_reason: 'subscription_create' });
      const y = await account('anual', otro.code);
      await payInvoice(y.customer, 'anual-1', { plan: 'solo', interval: 'yearly', billing_reason: 'subscription_create' });
      const r = await rows(otro.partnerId);
      const pct = PARTNER_PROGRAM.commissionPercent;
      assert.equal(Number(r.find((x) => x.stripe_invoice_id.endsWith('trim-1'))!.amount_usd), commissionAmount(PRICING.pro.quarterly, pct));
      assert.equal(Number(r.find((x) => x.stripe_invoice_id.endsWith('anual-1'))!.amount_usd), commissionAmount(PRICING.solo.yearly, pct));
    });

    await t.test('bono: sin bono si la 2.ª factura trae cupón; paquete (sin suscripción) sin comisión', async () => {
      const c = await account('cupon', otro.code);
      await payInvoice(c.customer, 'cupon-1', { billing_reason: 'subscription_create' });
      await payInvoice(c.customer, 'cupon-2', { discounts: ['di_1'], amount_paid: 1450 });
      await payInvoice(c.customer, 'cupon-pack', { parent: null, billing_reason: 'manual', amount_paid: 1000 });
      const r = (await rows(otro.partnerId)).filter((x) => x.stripe_invoice_id.includes('cupon'));
      assert.deepEqual(r.map((x) => `${x.kind}:${x.invoice_number}`), ['commission:1', 'commission:2']);
      // La comisión sigue siendo sobre la lista, aunque se cobró con descuento
      assert.equal(Number(r[1]!.amount_usd), commissionAmount(PRICING.starter.monthly, PARTNER_PROGRAM.commissionPercent));
    });

    await t.test('subcuenta: nunca genera comisión ni queda atribuida', async () => {
      const parent = await account('madre', otro.code);
      await query(`UPDATE organizations SET plan = 'pro' WHERE id = $1`, [parent.orgId]);
      const child = await subAccounts.createSubAccount(parent.orgId, { name: `IP64 hija ${tag}`, label: 'Hija' });
      orgIds.push(child.childOrgId);
      assert.equal(await referredBy(child.childOrgId), null);
      await query('UPDATE organizations SET stripe_customer_id = $2, referred_by_partner_id = $3 WHERE id = $1', [child.childOrgId, `cus_ip64_child_${tag}`, otro.partnerId]);
      await payInvoice(`cus_ip64_child_${tag}`, 'hija-1', { billing_reason: 'subscription_create' });
      assert.equal((await rows(otro.partnerId)).filter((x) => x.stripe_invoice_id.endsWith('hija-1')).length, 0);
    });

    await t.test('reembolso antes de pagar: voided; después de pagar: ajuste negativo pending; parcial: nada', async () => {
      const c = await account('reemb', otro.code);
      await payInvoice(c.customer, 'reemb-1', { billing_reason: 'subscription_create' });
      await payInvoice(c.customer, 'reemb-2');
      await refund(c.customer, 'reemb-2', false); // parcial
      let r = (await rows(otro.partnerId)).filter((x) => x.stripe_invoice_id.includes('reemb'));
      assert.ok(r.every((x) => x.status === 'pending'), 'el parcial no cambia nada');
      await refund(c.customer, 'reemb-2');
      r = (await rows(otro.partnerId)).filter((x) => x.stripe_invoice_id.endsWith('reemb-2'));
      assert.deepEqual(r.map((x) => `${x.kind}:${x.status}:${x.void_reason}`).sort(), ['bonus:voided:refunded', 'commission:voided:refunded']);
      // la 1 se paga (web-65) y luego se reembolsa dos veces
      await query(`UPDATE partner_commissions SET status = 'paid', paid_at = NOW() WHERE stripe_invoice_id = $1`, [`in_ip64_${tag}_reemb-1`]);
      await refund(c.customer, 'reemb-1');
      await refund(c.customer, 'reemb-1');
      r = (await rows(otro.partnerId)).filter((x) => x.stripe_invoice_id.endsWith('reemb-1'));
      const paid = r.find((x) => x.kind === 'commission')!;
      const adj = r.filter((x) => x.kind === 'adjustment');
      assert.equal(paid.status, 'paid', 'lo pagado no se toca');
      assert.equal(adj.length, 1, 'un solo ajuste');
      assert.equal(Number(adj[0]!.amount_usd), -Number(paid.amount_usd));
      assert.equal(adj[0]!.status, 'pending');
    });

    await t.test('aprobación a los 15 días, solo de socios aprobados', async () => {
      const c = await account('aprob', otro.code);
      await payInvoice(c.customer, 'aprob-1', { billing_reason: 'subscription_create' });
      const inv = `in_ip64_${tag}_aprob-1`;
      const status = async () => (await query<{ status: string }>('SELECT status FROM partner_commissions WHERE stripe_invoice_id = $1 AND kind = $2', [inv, 'commission'])).rows[0]!.status;
      await approveDueCommissions(new Date(Date.now() + 14 * 86400000));
      assert.equal(await status(), 'pending', 'a los 14 días sigue pendiente');
      await query(`UPDATE partners SET status = 'suspended' WHERE id = $1`, [otro.partnerId]);
      await approveDueCommissions(new Date(Date.now() + 16 * 86400000));
      assert.equal(await status(), 'pending', 'socio suspendido: espera a Admin');
      await query(`UPDATE partners SET status = 'approved' WHERE id = $1`, [otro.partnerId]);
      await approveDueCommissions(new Date(Date.now() + 16 * 86400000));
      assert.equal(await status(), 'approved');
    });

    await t.test('condiciones propias del socio: porcentaje y número de facturas', async () => {
      const p = await makePartner('propio');
      await query('UPDATE partners SET commission_percent = 30, commission_invoices = 3 WHERE id = $1', [p.partnerId]);
      const c = await account('propio-cliente', p.code);
      await payInvoice(c.customer, 'propio-1', { billing_reason: 'subscription_create' });
      for (let i = 2; i <= 4; i++) await payInvoice(c.customer, `propio-${i}`);
      const r = (await rows(p.partnerId)).filter((x) => x.kind === 'commission');
      assert.deepEqual(r.map((x) => x.invoice_number), [1, 2, 3]);
      assert.equal(Number(r[0]!.amount_usd), commissionAmount(PRICING.starter.monthly, 30));
      const me = await getPartnerMe(p.userId);
      assert.equal(me.partner?.terms.percent, 30);
      assert.equal(me.partner?.terms.invoices, 3);
    });

    await t.test('panel: totales por estado, clics, registros y clientes que pagan; sin correos del cliente', async () => {
      const me = await getPartnerMe(socio.userId);
      assert.ok('dashboard' in me && me.dashboard);
      if (!('dashboard' in me) || !me.dashboard) return;
      assert.equal(me.partner.code, socio.code);
      assert.equal(me.dashboard.total.clicks, 2);
      assert.ok(me.dashboard.total.signups >= 3);
      assert.equal(me.dashboard.total.payingCustomers, 1);
      const expected = PARTNER_PROGRAM.commissionInvoices * commissionAmount(PRICING.starter.monthly, PARTNER_PROGRAM.commissionPercent) + PARTNER_PROGRAM.bonusUsd;
      // La prueba de aprobación (16 días) ya las pasó a `approved`
      assert.equal(Math.round((me.dashboard.totals.pending + me.dashboard.totals.approved) * 100), Math.round(expected * 100));
      assert.ok(!JSON.stringify(me).includes('@example.test'), 'sin correos');
    });
  } finally {
    const partners = await query<{ id: string }>('SELECT id FROM partners WHERE user_id = ANY($1::uuid[])', [userIds]);
    const pIds = partners.rows.map((r) => r.id);
    await query('DELETE FROM partner_commissions WHERE partner_id = ANY($1::uuid[])', [pIds]);
    await query('DELETE FROM billing_events WHERE organization_id = ANY($1::uuid[])', [orgIds]);
    await query('DELETE FROM sub_accounts WHERE child_organization_id = ANY($1::uuid[]) OR parent_organization_id = ANY($1::uuid[])', [orgIds]);
    await query('UPDATE organizations SET referred_by_partner_id = NULL WHERE id = ANY($1::uuid[])', [orgIds]);
    await query('DELETE FROM partners WHERE id = ANY($1::uuid[])', [pIds]);
    await query('DELETE FROM user_organizations WHERE user_id = ANY($1::uuid[]) OR organization_id = ANY($1::uuid[])', [[...userIds, ...orgIds]]);
    await query('DELETE FROM refresh_tokens WHERE user_id = ANY($1::uuid[])', [userIds]).catch(() => undefined);
    await query('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
    await query('DELETE FROM organizations WHERE id = ANY($1::uuid[])', [orgIds]);
    redis.disconnect();
    await pool.end();
  }
});
