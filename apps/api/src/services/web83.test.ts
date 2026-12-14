/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-83: Admin › Finanzas.
 * - Siempre: los cálculos puros (MRR normalizado, movimientos, churn, conversión de prueba, margen,
 *   cohortes, cortes de mes en America/Bogota, CSV, balance de Stripe).
 * - Con WEB83_DB_TEST=1 (Postgres + Redis): organizaciones, planes, un socio, comisiones y mensajes con
 *   `costUsd` sembrados (todo referido por un socio propio, para aislar los números con `partnerId`);
 *   cada endpoint, el 403 para quien no es superadmin y que el CSV no lleve datos de clientes finales.
 *   Nunca llama a Stripe (con filtro de socio el bloque de Stripe no aplica).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addMonths,
  arpaUsd,
  buildCohorts,
  classifyMovement,
  csvCell,
  customerChurnPercent,
  grossMargin,
  marginTone,
  monthCuts,
  monthlyEquivalentUsd,
  mrrChurnPercent,
  mrrPriceTable,
  periodRange,
  sumBalanceTransactions,
  sumMovements,
  toCsv,
  trialConversionPercent,
  zonedMidnight,
  zonedYmd,
} from './admin-finance-calc';

// ── Unitarias ───────────────────────────────────────────────────────────────

test('MRR: mensual, trimestral y anual con su descuento, normalizados a mes', () => {
  assert.equal(monthlyEquivalentUsd('solo', 'monthly'), 20);
  assert.equal(monthlyEquivalentUsd('solo', 'quarterly'), 18); // 54 / 3 (10 % menos)
  assert.equal(monthlyEquivalentUsd('solo', 'yearly'), 16); // 192 / 12 (20 % menos)
  assert.equal(monthlyEquivalentUsd('starter', 'yearly'), 23.2);
  assert.equal(monthlyEquivalentUsd('pro', 'quarterly'), 71.1);
  assert.equal(monthlyEquivalentUsd('enterprise', 'yearly'), 159.2);
  // Intervalo desconocido → mensual; plan sin precio → null
  assert.equal(monthlyEquivalentUsd('pro', null), 79);
  assert.equal(monthlyEquivalentUsd('partner', 'monthly'), null);
  assert.equal(monthlyEquivalentUsd(null, 'monthly'), null);
  const table = mrrPriceTable();
  assert.equal(table.length, 12);
  assert.ok(table.every((r) => r.monthlyUsd > 0 && r.listUsd >= r.monthlyUsd));
});

test('Movimientos: nuevo, baja, expansión y contracción cuadran con el MRR final', () => {
  assert.equal(classifyMovement(0, 79), 'new');
  assert.equal(classifyMovement(20, 0), 'churned');
  assert.equal(classifyMovement(29, 79), 'expansion');
  assert.equal(classifyMovement(79, 29), 'contraction');
  assert.equal(classifyMovement(79, 79), 'unchanged');
  assert.equal(classifyMovement(0, 0), 'none');
  const m = sumMovements([
    { startUsd: 79, endUsd: 79 },
    { startUsd: 0, endUsd: 23.2 },
    { startUsd: 20, endUsd: 0 },
    { startUsd: 29, endUsd: 79 },
    { startUsd: 79, endUsd: 71.1 },
  ]);
  assert.equal(m.startMrr, 207);
  assert.equal(m.endMrr, 252.3);
  assert.equal(m.newMrr, 23.2);
  assert.equal(m.churnedMrr, 20);
  assert.equal(m.expansionMrr, 50);
  assert.equal(m.contractionMrr, 7.9);
  assert.equal(Math.round((m.startMrr + m.newMrr + m.expansionMrr - m.churnedMrr - m.contractionMrr) * 100) / 100, m.endMrr);
  assert.equal(m.newCustomers, 1);
  assert.equal(m.churnedCustomers, 1);
  assert.equal(m.startCustomers, 4);
  assert.equal(m.endCustomers, 4);
});

test('Churn, conversión de prueba y ARPA: sin base → null (nunca 0 %)', () => {
  assert.equal(customerChurnPercent(1, 3), 33.3);
  assert.equal(customerChurnPercent(0, 0), null);
  assert.equal(mrrChurnPercent(20, 128), 15.6);
  assert.equal(trialConversionPercent(1, 1), 50);
  assert.equal(trialConversionPercent(3, 1), 75);
  assert.equal(trialConversionPercent(0, 0), null);
  assert.equal(arpaUsd(181.2, 3), 60.4);
  assert.equal(arpaUsd(0, 0), null);
});

test('Margen bruto = netos − IA − comisiones; colores 70 / 50', () => {
  const m = grossMargin(407.4, 2, 29.75);
  assert.equal(m.usd, 375.65);
  assert.equal(m.percent, 92.2);
  assert.equal(m.tone, 'ok');
  assert.equal(grossMargin(100, 25, 10).tone, 'warn'); // 65 %
  assert.equal(grossMargin(100, 40, 20).tone, 'err'); // 40 %
  assert.deepEqual(grossMargin(0, 3, 0), { usd: -3, percent: null, tone: 'none' });
  assert.equal(marginTone(70), 'ok');
  assert.equal(marginTone(69.9), 'warn');
  assert.equal(marginTone(50), 'warn');
  assert.equal(marginTone(49.9), 'err');
});

test('Cohortes: % pagando por mes desde el registro; los meses que no han llegado van en null', () => {
  const rows = buildCohorts(
    [{ cohort: '2026-11', size: 4 }, { cohort: '2026-10', size: 2 }],
    [
      { cohort: '2026-10', k: 0, paying: 1 },
      { cohort: '2026-10', k: 1, paying: 2 },
      { cohort: '2026-10', k: 2, paying: 1 },
      { cohort: '2026-11', k: 1, paying: 1 },
    ],
    4,
    '2026-12-14'
  );
  assert.deepEqual(rows.map((r) => r.cohort), ['2026-10', '2026-11']);
  assert.deepEqual(rows[0]!.retention, [50, 100, 50, null]);
  assert.deepEqual(rows[1]!.retention, [0, 25, null, null]);
  assert.deepEqual(rows[1]!.paying, [0, 1, null, null]);
  assert.equal(addMonths('2026-11', 3), '2027-02');
  assert.equal(addMonths('2026-01', -1), '2025-12');
});

test('Cortes de día y mes en America/Bogota (UTC−5)', () => {
  assert.equal(zonedMidnight('2026-12-01').toISOString(), '2026-12-01T05:00:00.000Z');
  // 3 a. m. UTC del 1 de diciembre todavía es 30 de noviembre en Bogotá
  const now = new Date('2026-12-01T03:00:00Z');
  assert.equal(zonedYmd(now), '2026-11-30');
  const r = periodRange(undefined, undefined, now);
  assert.equal(r.from, '2026-11-01');
  assert.equal(r.to, '2026-11-30');
  assert.equal(r.start.toISOString(), '2026-11-01T05:00:00.000Z');
  assert.equal(r.end.toISOString(), '2026-12-01T05:00:00.000Z');
  assert.equal(r.effectiveEnd.toISOString(), now.toISOString());
  // Rango explícito: días completos, ambos incluidos
  const r2 = periodRange('2026-01-01', '2026-01-31', now);
  assert.equal(r2.end.toISOString(), '2026-02-01T05:00:00.000Z');
  assert.equal(r2.effectiveEnd.toISOString(), r2.end.toISOString());
  // 12 meses: el primer punto es el inicio del primer mes; el último, ahora
  const cuts = monthCuts(12, new Date('2026-12-14T12:00:00Z'));
  assert.equal(cuts.months.length, 12);
  assert.equal(cuts.months[0], '2026-01');
  assert.equal(cuts.months[11], '2026-12');
  assert.equal(cuts.points.length, 13);
  assert.equal(cuts.points[0]!.toISOString(), '2026-01-01T05:00:00.000Z');
  assert.equal(cuts.points[1]!.toISOString(), '2026-02-01T05:00:00.000Z');
  assert.equal(cuts.points[12]!.toISOString(), '2026-12-14T12:00:00.000Z');
});

test('Stripe: bruto, comisión, reembolsos y neto de balance transactions (solo USD)', () => {
  const s = sumBalanceTransactions([
    { type: 'charge', amount: 7900, fee: 259, net: 7641, currency: 'usd' },
    { type: 'payment', amount: 2000, fee: 88, net: 1912, currency: 'usd' },
    { type: 'refund', amount: -1000, fee: 0, net: -1000, currency: 'usd' },
    { type: 'stripe_fee', amount: -50, fee: 0, net: -50, currency: 'usd' },
    { type: 'payout', amount: -5000, fee: 0, net: -5000, currency: 'usd' },
    { type: 'charge', amount: 9999, fee: 1, net: 9998, currency: 'eur' },
  ]);
  assert.equal(s.grossUsd, 99);
  assert.equal(s.feeUsd, 3.97);
  assert.equal(s.refundsUsd, 10);
  assert.equal(s.netUsd, 85.03);
  assert.equal(s.transactions, 4);
});

test('CSV: comillas y sin fórmulas', () => {
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(csvCell('Acme, S.A.'), '"Acme, S.A."');
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(1.5), '1.5');
  assert.equal(toCsv(['a', 'b'], [[1, 'x']]), 'a,b\n1,x\n');
});

// ── Con base ────────────────────────────────────────────────────────────────

const dbEnabled = process.env['WEB83_DB_TEST'] === '1';

test('web-83 Finanzas con la base', { skip: !dbEnabled }, async (t) => {
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const fx = await startInboxFixture('w83');
  const { redis } = await import('../config/redis');
  const { generateAccessToken } = await import('../config/jwt');
  const { planLimitsOf } = await import('@gensmart/shared');
  const { monthSuffix } = await import('./admin-orgs.service');
  const express = (await import('express')).default;
  const { errorHandler } = await import('../middleware/errorHandler');
  const { requireAuth } = await import('../middleware/auth');
  const { requireSuperAdmin } = await import('../middleware/superAdmin');
  const financeRouter = (await import('../routes/admin-finance')).default;

  // Igual que routes/admin.ts: requireAuth + requireSuperAdmin delante
  const app = express();
  app.use('/api/admin/finance', requireAuth, requireSuperAdmin, financeRouter);
  app.use(errorHandler);
  const server = app.listen(0);
  await new Promise<void>((r) => server.once('listening', () => r()));
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}/api/admin/finance`;

  let partnerId = '';
  const redisKeys: string[] = [];
  const day = 86_400_000;
  const ago = (d: number): string => new Date(Date.now() - d * day).toISOString();

  try {
    const adminOrg = await fx.makeOrg('pro');
    const admin = await fx.makeUser(adminOrg, 'Admin', 'owner');
    const token = generateAccessToken({ userId: admin.id, orgId: adminOrg, role: 'owner', email: 'a@example.com', isSuperAdmin: true });
    const plain = await fx.makeUser(adminOrg, 'Normal', 'owner');

    // Socio propio (aísla los números con partnerId)
    const partnerUser = await fx.makeUser(adminOrg, 'Socio', 'member');
    const code = Array.from({ length: 10 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join('');
    const p = await fx.query<{ id: string }>(
      `INSERT INTO partners (user_id, code, status, display_name, country, promotion_plan, language, terms_version, terms_accepted_at, approved_at)
       VALUES ($1, $2, 'approved', 'Socio W83', 'CO', 'x', 'es', 'v1', NOW(), NOW()) RETURNING id`,
      [partnerUser.id, code]
    );
    partnerId = p.rows[0]!.id;

    const org = async (plan: string, sql: string, params: unknown[] = []): Promise<string> => {
      const id = await fx.makeOrg(plan);
      await fx.query(`UPDATE organizations SET referred_by_partner_id = $2, ${sql} WHERE id = $1`, [id, partnerId, ...params]);
      return id;
    };
    const ev = (orgId: string, type: string, amount: number | null, meta: Record<string, unknown>, at: string) =>
      fx.query(
        `INSERT INTO billing_events (organization_id, stripe_event_id, event_type, amount, metadata, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [orgId, `evt_w83_${Math.random().toString(36).slice(2)}`, type, amount, JSON.stringify(meta), at]
      );

    // A: Pro mensual, paga desde hace 60 días; renovó hace 10; paquete y reembolso parcial en el periodo
    const A = await org('pro', `subscription_status = 'active', stripe_subscription_id = 'sub_w83_a'`);
    await ev(A, 'checkout.session.completed', 7900, { plan: 'pro', interval: 'monthly' }, ago(60));
    await ev(A, 'invoice.payment_succeeded', 7900, { invoiceId: 'in_w83_a1' }, ago(60));
    await ev(A, 'invoice.payment_succeeded', 7900, { invoiceId: 'in_w83_a2' }, ago(10));
    await ev(A, 'checkout.session.completed', 1000, { addon: 'messages_500' }, ago(8));
    await ev(A, 'charge.refunded', 1000, { chargeId: 'ch_w83', fullRefund: false }, ago(4));
    // B: Starter anual, nuevo en el periodo (primera factura pagada hace 10 días: prueba convertida)
    const B = await org('starter', `subscription_status = 'active', stripe_subscription_id = 'sub_w83_b'`);
    await ev(B, 'checkout.session.completed', 0, { plan: 'starter', interval: 'yearly' }, ago(12));
    await ev(B, 'invoice.payment_succeeded', 27840, { invoiceId: 'in_w83_b1' }, ago(10));
    // C: Solo mensual que se dio de baja hace 5 días
    const C = await org('solo', `subscription_status = 'canceled', is_suspended = true`);
    await ev(C, 'checkout.session.completed', 2000, { plan: 'solo', interval: 'monthly' }, ago(90));
    await ev(C, 'invoice.payment_succeeded', 2000, { invoiceId: 'in_w83_c1' }, ago(90));
    await ev(C, 'customer.subscription.deleted', null, { reason: 'subscription_deleted' }, ago(5));
    // D: Starter → Pro hace 3 días (expansión de 29 a 79)
    const D = await org('pro', `subscription_status = 'active', stripe_subscription_id = 'sub_w83_d'`);
    await ev(D, 'checkout.session.completed', 2900, { plan: 'starter', interval: 'monthly' }, ago(90));
    await ev(D, 'invoice.payment_succeeded', 2900, { invoiceId: 'in_w83_d1' }, ago(90));
    await ev(D, 'customer.subscription.updated', null, { plan: 'pro', status: 'active' }, ago(3));
    await ev(D, 'invoice.payment_succeeded', 5000, { invoiceId: 'in_w83_d2' }, ago(3));
    // E: prueba vencida hace 2 días sin pagar; G: prueba con agente sin canal
    const E = await org('pro', `trial_ends_at = $3`, [ago(2)]);
    const G = await org('starter', `trial_ends_at = $3`, [ago(-5)]);
    await fx.makeAgent(G, 'Agente sin canal');

    // Costo de IA en A: dos respuestas con costo y una sin costo (no suma)
    const agentA = await fx.makeAgent(A, 'Ventas A');
    const conv = await fx.makeConversation(A, agentA);
    const meta = (cost: number) =>
      JSON.stringify({ model: 'claude-haiku-5-5', costUsd: cost, inputTokens: 1000, outputTokens: 200, cacheReadTokens: 500, cacheWriteTokens: 100 });
    await fx.query(`INSERT INTO messages (conversation_id, role, content, metadata, created_at) VALUES ($1, 'assistant', 'r1', $2, $3)`, [conv, meta(1.5), ago(1)]);
    await fx.query(`INSERT INTO messages (conversation_id, role, content, metadata, created_at) VALUES ($1, 'assistant', 'r2', $2, $3)`, [conv, meta(0.5), ago(1)]);
    await fx.query(`INSERT INTO messages (conversation_id, role, content, metadata, created_at) VALUES ($1, 'assistant', 'r3', '{}', $2)`, [conv, ago(1)]);

    // Comisiones de A: pendiente y pagada cuentan; la anulada no
    const comm = (status: string, amount: number, at: string, extra = '') =>
      fx.query(
        `INSERT INTO partner_commissions (partner_id, organization_id, organization_name, kind, stripe_invoice_id, invoice_number, plan,
           billing_interval, list_price_usd, percent, amount_usd, status, hold_until, created_at${extra ? `, ${extra.split('=')[0]}` : ''})
         VALUES ($1, $2, 'A', 'commission', $3, 1, 'pro', 'monthly', 79, 25, $4, $5, NOW(), $6${extra ? `, ${extra.split('=')[1]}` : ''})`,
        [partnerId, A, `in_w83_c_${Math.random().toString(36).slice(2)}`, amount, status, at]
      );
    await comm('pending', 19.75, ago(10));
    await comm('paid', 10, ago(20), 'paid_at=NOW()');
    await comm('voided', 5, ago(4), "void_reason='admin'");

    // Cupo: D al 90 % del Pro
    const limitD = planLimitsOf('pro').messagesPerMonth;
    const kD = `usage:${D}:${monthSuffix()}:messages`;
    redisKeys.push(kD);
    await redis.set(kD, String(Math.round(limitD * 0.9)), 'EX', 600);

    const now = new Date();
    const from = zonedYmd(new Date(now.getTime() - 29 * day));
    const to = zonedYmd(now);
    const qs = `from=${from}&to=${to}&partnerId=${partnerId}`;
    const get = async (path: string, tok = token): Promise<{ status: number; json: Record<string, unknown>; text: string }> => {
      const res = await fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${tok}` } });
      const text = await res.text();
      let json: Record<string, unknown> = {};
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        /* CSV */
      }
      return { status: res.status, json, text };
    };

    await t.test('quien no es superadmin recibe 403 en todos los endpoints', async () => {
      for (const path of ['/summary', '/organizations', '/organizations.csv', '/ai-costs', '/ai-costs.csv', '/partners', '/health', '/cohorts', '/partner-options']) {
        assert.equal((await get(path, plain.token)).status, 403, path);
      }
      const anon = await fetch(`${base}/summary`);
      assert.equal(anon.status, 401);
    });

    await t.test('filtros inválidos → 400', async () => {
      assert.equal((await get('/summary?from=2026-13-40')).status, 400);
      assert.equal((await get('/summary?from=2026-12-10&to=2026-12-01')).status, 400);
      assert.equal((await get('/summary?plan=gold')).status, 400);
      assert.equal((await get('/summary?partnerId=nope')).status, 400);
      assert.equal((await get('/organizations?sort=drop')).status, 400);
    });

    await t.test('/summary: MRR, movimientos, ingresos, conversión, IA, comisiones y margen', async () => {
      const r = await get(`/summary?${qs}`);
      assert.equal(r.status, 200);
      const s = r.json as Record<string, Record<string, unknown>>;
      const mrr = s['mrr'] as Record<string, unknown>;
      assert.equal(mrr['mrrUsd'], 181.2); // 79 + 23.2 + 79
      assert.equal(mrr['arrUsd'], 2174.4);
      assert.equal(mrr['payingCustomers'], 3);
      assert.equal(mrr['arpaUsd'], 60.4);
      const mv = mrr['movements'] as Record<string, number>;
      assert.equal(mv['startMrrUsd'], 128); // A 79 + C 20 + D 29
      assert.equal(mv['endMrrUsd'], 181.2);
      assert.equal(mv['newMrrUsd'], 23.2);
      assert.equal(mv['churnedMrrUsd'], 20);
      assert.equal(mv['expansionMrrUsd'], 50);
      assert.equal(mv['contractionMrrUsd'], 0);
      assert.equal(mv['churnedCustomers'], 1);
      assert.equal(mv['customerChurnPercent'], 33.3);
      assert.equal(mv['mrrChurnPercent'], 15.6);
      const series = mrr['series'] as Array<{ month: string; mrrUsd: number }>;
      assert.equal(series.length, 12);
      assert.equal(series[11]!.mrrUsd, 181.2);

      const rev = s['revenue'] as Record<string, unknown>;
      assert.deepEqual(rev['db'], { invoicesUsd: 407.4, addonsUsd: 10, refundsUsd: 10, grossUsd: 417.4, netUsd: 407.4 });
      assert.equal((rev['stripe'] as Record<string, unknown>)['measured'], false); // con filtro de socio
      assert.equal(rev['netSource'], 'db');

      const cust = s['customers'] as Record<string, unknown>;
      assert.deepEqual(cust['payingByPlan'], [{ plan: 'pro', count: 2 }, { plan: 'starter', count: 1 }]);
      assert.deepEqual(cust['trialConversion'], { converted: 1, expiredUnpaid: 1, percent: 50 });
      assert.equal(cust['trial'], 2);
      const churned = cust['churned'] as Array<{ id: string }>;
      assert.deepEqual(churned.map((c) => c.id), [C]);

      const ai = s['aiCost'] as Record<string, unknown>;
      assert.equal(ai['totalUsd'], 2);
      assert.equal(ai['responsesWithoutCost'], 1);
      assert.deepEqual(ai['byModel'], [{ model: 'claude-haiku-5-5', costUsd: 2, responses: 2 }]);
      assert.equal((ai['internalTasks'] as Record<string, unknown>)['measured'], false);

      const commissions = s['commissions'] as Record<string, unknown>;
      assert.deepEqual(commissions['byStatus'], { pending: 19.75, approved: 0, paid: 10, voided: 5 });
      assert.equal(commissions['countedUsd'], 29.75);

      const margin = s['margin'] as Record<string, unknown>;
      assert.equal(margin['usd'], 375.65);
      assert.equal(margin['percent'], 92.2);
      assert.equal(margin['tone'], 'ok');
      assert.equal(margin['targetPercent'], 70);
      void E;
    });

    await t.test('/organizations: fila de A, filtros (estado, margen < 70 %), orden y top 10', async () => {
      const r = await get(`/organizations?${qs}&limit=100`);
      assert.equal(r.status, 200);
      const items = r.json['items'] as Array<Record<string, unknown>>;
      assert.equal(r.json['total'], 6);
      const a = items.find((i) => i['id'] === A)!;
      assert.equal(a['mrrUsd'], 79);
      assert.equal(a['interval'], 'monthly');
      assert.equal(a['netRevenueUsd'], 79); // 79 + 10 − 10
      assert.equal(a['aiCostUsd'], 2);
      assert.equal(a['aiCostPercentOfPlan'], 2.5);
      assert.equal(a['commissionUsd'], 29.75);
      assert.equal(a['marginUsd'], 47.25);
      assert.equal(a['marginPercent'], 59.8);
      assert.deepEqual(a['partner'], { id: partnerId, name: 'Socio W83' });
      const b = items.find((i) => i['id'] === B)!;
      assert.equal(b['interval'], 'yearly');
      assert.equal(b['mrrUsd'], 23.2);
      const d = items.find((i) => i['id'] === D)!;
      assert.equal(d['messagesPercent'], 90);
      // Orden por costo: A primero
      assert.equal(items[0]!['id'], A);
      assert.deepEqual((r.json['topCost'] as Array<{ id: string }>).map((x) => x.id), [A]);

      const low = await get(`/organizations?${qs}&lowMargin=1`);
      assert.deepEqual((low.json['items'] as Array<{ id: string }>).map((x) => x.id), [A]);
      const trials = await get(`/organizations?${qs}&status=trial&sort=name&dir=asc`);
      assert.deepEqual((trials.json['items'] as Array<{ id: string }>).map((x) => x.id).sort(), [E, G].sort());
      const paged = await get(`/organizations?${qs}&limit=2&page=2&sort=mrr`);
      assert.equal((paged.json['items'] as unknown[]).length, 2);
      assert.equal(paged.json['total'], 6);
    });

    await t.test('/ai-costs: organización → agente → modelo con tokens y costo por respuesta', async () => {
      const r = await get(`/ai-costs?${qs}`);
      assert.equal(r.status, 200);
      const rows = r.json['rows'] as Array<Record<string, unknown>>;
      assert.equal(rows.length, 1);
      assert.equal(rows[0]!['organizationId'], A);
      assert.equal(rows[0]!['agentName'], 'Ventas A');
      assert.equal(rows[0]!['model'], 'claude-haiku-5-5');
      assert.equal(rows[0]!['responses'], 2);
      assert.equal(rows[0]!['inputTokens'], 2000);
      assert.equal(rows[0]!['cacheReadTokens'], 1000);
      assert.equal(rows[0]!['cacheWriteTokens'], 200);
      assert.equal(rows[0]!['outputTokens'], 400);
      assert.equal(rows[0]!['costUsd'], 2);
      assert.equal(rows[0]!['costPerResponseUsd'], 1);
      const daily = r.json['daily'] as Array<{ day: string; aiCostUsd: number }>;
      assert.equal(daily.length, 30);
      assert.equal(daily.reduce((s, x) => s + x.aiCostUsd, 0), 2);
    });

    await t.test('/partners: referidos, MRR referido, comisiones por estado y neto', async () => {
      const r = await get(`/partners?${qs}`);
      const partners = r.json['partners'] as Array<Record<string, unknown>>;
      assert.equal(partners.length, 1);
      const p0 = partners[0]!;
      assert.equal(p0['name'], 'Socio W83');
      assert.equal(p0['referredCustomers'], 6);
      assert.equal(p0['referredPaying'], 3);
      assert.equal(p0['referredMrrUsd'], 181.2);
      assert.equal(p0['referredRevenueUsd'], 417.4);
      assert.deepEqual(p0['commissions'], { pending: 19.75, approved: 0, paid: 10, voided: 5 });
      assert.equal(p0['netAfterCommissionUsd'], 387.65);
    });

    await t.test('/health: riesgo de baja, pruebas sin activar, agentes, cupo y derivaciones', async () => {
      const r = await get(`/health?${qs}`);
      assert.equal(r.status, 200);
      const ids = (k: string) => (r.json[k] as Array<{ id: string }>).map((x) => x.id).sort();
      assert.deepEqual(ids('inactive14'), [B, D].sort()); // sin conversaciones nunca
      assert.deepEqual(ids('trialsWithoutAgent'), [E]);
      assert.deepEqual(ids('trialsWithoutChannel'), [G]);
      const agents = r.json['agents'] as Record<string, number>;
      assert.equal(agents['created'], 2);
      assert.equal(agents['activeLast7Days'], 1);
      const quota = (r.json['quota'] as { orgs: Array<{ id: string; percent: number }> }).orgs;
      assert.deepEqual(quota.map((q) => [q.id, q.percent]), [[D, 90]]);
      const conv = r.json['conversations'] as Record<string, unknown>;
      assert.equal(conv['total'], 1);
      assert.equal(conv['aiOnlyPercent'], 100);
      assert.equal((conv['daily'] as unknown[]).length, 30);
    });

    await t.test('/cohorts: la cohorte del mes en curso con 3 de 6 pagando', async () => {
      const r = await get(`/cohorts?partnerId=${partnerId}`);
      assert.equal(r.status, 200);
      const cohorts = r.json['cohorts'] as Array<{ cohort: string; size: number; retention: Array<number | null> }>;
      const current = cohorts.find((c) => c.cohort === zonedYmd(new Date()).slice(0, 7))!;
      assert.equal(current.size, 6);
      assert.equal(current.retention[0], 50);
      assert.equal(current.retention[1], null);
    });

    await t.test('CSV de clientes y de costos: mismos filtros y sin datos personales de clientes finales', async () => {
      const orgs = await get(`/organizations.csv?${qs}`);
      assert.equal(orgs.status, 200);
      const lines = orgs.text.replace(/^\uFEFF/, '').trim().split('\n');
      assert.equal(lines.length, 1 + 6);
      assert.match(lines[0]!, /^organization_id,organization,plan,interval,status,partner,mrr_usd/);
      const costs = await get(`/ai-costs.csv?${qs}`);
      assert.equal(costs.status, 200);
      for (const text of [orgs.text, costs.text]) {
        assert.ok(!/@/.test(text), 'sin correos');
        assert.ok(!/Cliente /.test(text), 'sin nombres de contactos');
        assert.ok(!/\b(hola|r1|r2)\b/.test(text), 'sin contenido de conversaciones');
      }
    });
  } finally {
    server.close();
    const keys = await redis.keys('admin-finance:v1:*');
    if (keys.length) await redis.del(...keys);
    if (redisKeys.length) await redis.del(...redisKeys);
    if (partnerId) {
      await fx.query('DELETE FROM partner_commissions WHERE partner_id = $1', [partnerId]);
      await fx.query('UPDATE organizations SET referred_by_partner_id = NULL WHERE referred_by_partner_id = $1', [partnerId]);
      await fx.query('DELETE FROM partners WHERE id = $1', [partnerId]);
    }
    await fx.cleanup();
    redis.disconnect();
  }
});
