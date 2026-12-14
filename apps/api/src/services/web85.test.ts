/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-85: panel del socio (Clientes, Comisiones, soporte, clic propio, calculadora, día de pago).
 * - Siempre: lógica pura (estados, máscara, próxima comisión, tipos, totales, día de pago, calculadora).
 * - Con WEB85_DB_TEST=1: endpoints reales con socios y clientes sembrados: 403 a quien no es socio, un
 *   socio no ve los clientes de otro, correo enmascarado, CSV sin datos personales, tarjetas con un ajuste
 *   negativo y el clic propio que no cuenta.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PARTNER_DEMO_KNOWLEDGE_URLS,
  nextPartnerPayoutDay,
  partnerEarningsEstimate,
  partnerMovementType,
  partnerPayoutDay,
  partnerTerms,
} from '@gensmart/shared';
import { clientState, maskEmail, movementsSummary, nextCommissionEstimate, type ReferredOrgFacts } from './partner-panel-calc';
import { buildPartnerSupportEmail, missingDemoUrls } from './partner-panel.service';
import { fillDailyClicks } from './partner.service';

const NOW = new Date('2026-12-14T15:00:00Z');
const DAY = 86_400_000;
const TERMS = partnerTerms({ commissionPercent: null, commissionInvoices: null });

const facts = (over: Partial<ReferredOrgFacts> = {}): ReferredOrgFacts => ({
  plan: 'pro',
  subscriptionStatus: 'active',
  trialEndsAt: null,
  cancelAt: null,
  currentPeriodEnd: new Date(NOW.getTime() + 10 * DAY),
  paidInvoices: 0,
  commissionInvoices: 0,
  adminVoided: false,
  hasBonus: false,
  interval: 'monthly',
  ownerEmail: 'cliente@negocio.co',
  ...over,
});

test('máscara del correo: primera letra, *** y el dominio', () => {
  assert.equal(maskEmail('ana.perez@dominio.co'), 'a***@dominio.co');
  assert.equal(maskEmail('Z@X.COM'), 'z***@x.com');
  assert.equal(maskEmail('sin-arroba'), '***');
  assert.equal(maskEmail('@dominio.co'), '***');
  assert.equal(maskEmail(null), '***');
  assert.ok(!maskEmail('ana.perez@dominio.co').includes('perez'));
});

test('estados del cliente', () => {
  const p = 'socio@agencia.co';
  const trial = clientState(facts({ trialEndsAt: new Date(NOW.getTime() + 4.2 * DAY), subscriptionStatus: 'trialing' }), p, NOW);
  assert.deepEqual(trial, { status: 'trial', trialDaysLeft: 5, cancelAt: null });
  assert.equal(clientState(facts({ trialEndsAt: new Date(NOW.getTime() - DAY) }), p, NOW).trialDaysLeft, 0);
  assert.equal(clientState(facts({ paidInvoices: 1 }), p, NOW).status, 'month1');
  assert.equal(clientState(facts({ paidInvoices: 3 }), p, NOW).status, 'active');
  const sched = clientState(facts({ paidInvoices: 2, cancelAt: new Date('2027-01-10T00:00:00Z') }), p, NOW);
  assert.deepEqual(sched, { status: 'canceled', trialDaysLeft: null, cancelAt: '2027-01-10T00:00:00.000Z' });
  assert.equal(clientState(facts({ subscriptionStatus: 'canceled', paidInvoices: 1 }), p, NOW).status, 'canceled');
  // Marcado: anulado por Admin (gana sobre cancelado) o autorreferido con alias +
  assert.equal(clientState(facts({ adminVoided: true, subscriptionStatus: 'canceled' }), p, NOW).status, 'flagged');
  assert.equal(clientState(facts({ ownerEmail: 'Socio+prueba@agencia.co', paidInvoices: 2 }), p, NOW).status, 'flagged');
});

test('próxima comisión estimada', () => {
  const p = 'socio@agencia.co';
  const f1 = facts({ paidInvoices: 1, commissionInvoices: 1 });
  // Factura 2 de Pro mensual: 25 % de 79 = 19,75 + bono de 20
  assert.deepEqual(nextCommissionEstimate(f1, clientState(f1, p, NOW), TERMS), {
    date: f1.currentPeriodEnd!.toISOString(),
    amountUsd: 39.75,
    includesBonus: true,
  });
  const f3 = facts({ paidInvoices: 3, commissionInvoices: 3, hasBonus: true, interval: 'yearly' });
  assert.equal(nextCommissionEstimate(f3, clientState(f3, p, NOW), TERMS)?.amountUsd, 189.6); // 25 % de 758,40
  const done = facts({ paidInvoices: 12, commissionInvoices: 12, hasBonus: true });
  assert.equal(nextCommissionEstimate(done, clientState(done, p, NOW), TERMS), null);
  const canceled = facts({ paidInvoices: 1, cancelAt: new Date(NOW.getTime() + DAY) });
  assert.equal(nextCommissionEstimate(canceled, clientState(canceled, p, NOW), TERMS), null);
  const trial = facts({ trialEndsAt: new Date(NOW.getTime() + 3 * DAY), interval: null });
  assert.equal(nextCommissionEstimate(trial, clientState(trial, p, NOW), TERMS)?.amountUsd, 19.75);
});

test('tipos de movimiento', () => {
  assert.equal(partnerMovementType('commission', 1), 'month1');
  assert.equal(partnerMovementType('commission', 2), 'recurring');
  assert.equal(partnerMovementType('commission', 12), 'recurring');
  assert.equal(partnerMovementType('bonus', 2), 'bonus');
  assert.equal(partnerMovementType('adjustment', 3), 'adjustment');
  assert.equal(partnerMovementType('adjustment', null), 'adjustment');
});

test('tarjetas: listo = aprobado − ajustes pendientes; pendiente con la próxima liberación', () => {
  const s = movementsSummary(
    [
      { type: 'month1', status: 'approved', amountUsd: 19.75, holdUntil: '2026-12-01T00:00:00.000Z' },
      { type: 'bonus', status: 'approved', amountUsd: 20, holdUntil: '2026-12-01T00:00:00.000Z' },
      { type: 'adjustment', status: 'pending', amountUsd: -7.25, holdUntil: '2026-12-01T00:00:00.000Z' },
      { type: 'recurring', status: 'pending', amountUsd: 19.75, holdUntil: '2026-12-20T00:00:00.000Z' },
      { type: 'recurring', status: 'pending', amountUsd: 5, holdUntil: '2026-12-18T00:00:00.000Z' },
      { type: 'recurring', status: 'paid', amountUsd: 19.75, holdUntil: '2026-11-01T00:00:00.000Z' },
      { type: 'recurring', status: 'voided', amountUsd: 19.75, holdUntil: '2026-11-01T00:00:00.000Z' },
    ],
    19.75,
    NOW
  );
  assert.deepEqual(s, {
    readyUsd: 32.5,
    pendingUsd: 24.75,
    nextReleaseAt: '2026-12-18T00:00:00.000Z',
    paidUsd: 19.75,
    nextPayoutDay: '2027-01-11', // 10 de enero de 2027 es domingo → lunes 11
  });
});

test('día de pago: el 10 o el siguiente día hábil', () => {
  assert.equal(partnerPayoutDay(2026, 11), '2026-12-10'); // jueves
  assert.equal(partnerPayoutDay(2027, 0), '2027-01-11'); // domingo → lunes
  assert.equal(partnerPayoutDay(2027, 3), '2027-04-12'); // sábado → lunes
  assert.equal(nextPartnerPayoutDay(new Date('2026-12-10T23:00:00Z')), '2026-12-10');
  assert.equal(nextPartnerPayoutDay(new Date('2026-12-11T00:00:00Z')), '2027-01-11');
  assert.equal(nextPartnerPayoutDay(new Date('2026-12-31T12:00:00Z')), '2027-01-11');
});

test('calculadora: comisión mes a mes 12 meses más bonos', () => {
  const m = partnerEarningsEstimate({ plan: 'pro', interval: 'monthly', newClientsPerMonth: 2 });
  assert.equal(m.months.length, 12);
  assert.deepEqual(m.months[0], { month: 1, commissionUsd: 39.5, bonusUsd: 0, totalUsd: 39.5 });
  assert.deepEqual(m.months[1], { month: 2, commissionUsd: 79, bonusUsd: 40, totalUsd: 119 });
  assert.equal(m.months[11]!.commissionUsd, 474); // 12 cohortes × 2 × 19,75
  assert.equal(m.commissionUsd, 3081); // 19,75 × 2 × (1 + … + 12)
  assert.equal(m.bonusUsd, 440); // 11 cohortes llegan a su factura 2
  assert.equal(m.totalUsd, 3521);
  // Anual: una factura por cohorte en 12 meses (sin factura 2, sin bono)
  const y = partnerEarningsEstimate({ plan: 'solo', interval: 'yearly', newClientsPerMonth: 1 });
  assert.equal(y.months[0]!.commissionUsd, 48);
  assert.equal(y.bonusUsd, 0);
  assert.equal(y.commissionUsd, 576);
  // Trimestral: facturas en los meses 1, 4, 7, 10 de cada cohorte
  const q = partnerEarningsEstimate({ plan: 'starter', interval: 'quarterly', newClientsPerMonth: 1 });
  assert.equal(q.months[3]!.bonusUsd, 20);
  assert.equal(partnerEarningsEstimate({ plan: 'pro', interval: 'monthly', newClientsPerMonth: 0 }).totalUsd, 0);
});

test('clics por día: 30 días con los vacíos en cero', () => {
  const d = fillDailyClicks([{ day: '2026-12-14', count: 3 }, { day: '2026-11-15', count: 1 }, { day: '2026-11-01', count: 9 }], NOW);
  assert.equal(d.length, 30);
  assert.deepEqual(d[0], { date: '2026-11-15', count: 1 });
  assert.deepEqual(d[29], { date: '2026-12-14', count: 3 });
  assert.equal(d.reduce((s, x) => s + x.count, 0), 4);
});

test('soporte: asunto con el código y todo escapado', () => {
  const m = buildPartnerSupportEmail({ code: 'K7M2QX9PRT', displayName: '<b>x</b>', name: 'Ana', email: 'a@b.co' }, 'commission', '<script>1</script>');
  assert.equal(m.subject, '[Socios K7M2QX9PRT] Una comisión no cuadra');
  assert.ok(!m.html.includes('<script>'));
  assert.ok(m.html.includes('&lt;b&gt;x&lt;/b&gt;'));
});

test('agente de demo: inicio y precios en su idioma, sin repetir', () => {
  assert.deepEqual(missingDemoUrls('es', []), [...PARTNER_DEMO_KNOWLEDGE_URLS.es]);
  assert.deepEqual(missingDemoUrls('es', ['https://www.gensmart.co', null, 'https://otro.co']), ['https://www.gensmart.co/precios']);
  assert.deepEqual(missingDemoUrls('en', [...PARTNER_DEMO_KNOWLEDGE_URLS.en]), []);
});

// ── Con base ────────────────────────────────────────────────────────────────

const dbEnabled = process.env['WEB85_DB_TEST'] === '1';

test('web-85 panel del socio con la base', { skip: !dbEnabled }, async () => {
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const fx = await startInboxFixture('w85');
  const express = (await import('express')).default;
  const cookieParser = (await import('cookie-parser')).default;
  const { errorHandler } = await import('../middleware/errorHandler');
  const partnersRouter = (await import('../routes/partners')).default;
  const { generateRefreshToken } = await import('../config/jwt');
  const { redis } = await import('../config/redis');

  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/partners', partnersRouter);
  app.use(errorHandler);
  const server = app.listen(0);
  await new Promise<void>((r) => server.once('listening', () => r()));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/partners`;
  const partnerIds: string[] = [];
  const orgs: string[] = [];

  const get = async (path: string, token: string) => {
    const res = await fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${token}` } });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      /* CSV */
    }
    return { status: res.status, json, text };
  };
  const code = () => Array.from({ length: 10 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join('');

  try {
    const homeOrg = await fx.makeOrg('pro');
    orgs.push(homeOrg);
    const mkPartner = async (name: string) => {
      const u = await fx.makeUser(homeOrg, name, 'owner');
      const c = code();
      const p = await fx.query<{ id: string }>(
        `INSERT INTO partners (user_id, code, status, display_name, country, promotion_plan, language, terms_version, terms_accepted_at, approved_at)
         VALUES ($1, $2, 'approved', $3, 'co', 'x', 'es', 'v1', NOW(), NOW()) RETURNING id`,
        [u.id, c, name]
      );
      partnerIds.push(p.rows[0]!.id);
      return { ...u, partnerId: p.rows[0]!.id, code: c };
    };
    const A = await mkPartner('SocioA');
    const B = await mkPartner('SocioB');
    const plain = await fx.makeUser(homeOrg, 'Normal', 'member');

    // Clientes de A: uno en prueba, uno con factura 1, uno marcado; uno de B
    const client = async (partnerId: string, owner: string, sql: string, params: unknown[] = []) => {
      const id = await fx.makeOrg('pro');
      orgs.push(id);
      await fx.query(`UPDATE organizations SET referred_by_partner_id = $2, referred_at = NOW(), ${sql} WHERE id = $1`, [id, partnerId, ...params]);
      await fx.makeUser(id, owner, 'owner');
      return id;
    };
    const trial = await client(A.partnerId, 'Prueba', `trial_ends_at = NOW() + interval '5 days'`);
    const paying = await client(A.partnerId, 'Paga', `subscription_status = 'active', current_period_end = NOW() + interval '20 days'`);
    const flagged = await client(A.partnerId, 'Marcado', `subscription_status = 'active'`);
    const ofB = await client(B.partnerId, 'DeB', `subscription_status = 'active'`);
    void trial;
    void ofB;
    const comm = (orgId: string, kind: string, n: number | null, amount: number, status: string, extra: Record<string, unknown> = {}) =>
      fx.query(
        `INSERT INTO partner_commissions (partner_id, organization_id, organization_name, kind, stripe_invoice_id, invoice_number, plan,
           billing_interval, list_price_usd, percent, amount_usd, status, hold_until, void_reason, adjusts_commission_id)
         VALUES ($1, $2, 'Negocio', $3, $4, $5, 'pro', 'monthly', 79, $6, $7, $8, NOW() + interval '15 days', $9, $10)`,
        [A.partnerId, orgId, kind, `in_w85_${Math.random().toString(36).slice(2)}`, n, kind === 'commission' ? 25 : null, amount, status,
          extra['void'] ?? null, extra['adjusts'] ?? null]
      );
    await comm(paying, 'commission', 1, 19.75, 'approved');
    await comm(flagged, 'commission', 1, 19.75, 'voided', { void: 'admin' });
    // Ajuste negativo pendiente (reembolso después de pagar)
    const paid = await fx.query<{ id: string }>(
      `INSERT INTO partner_commissions (partner_id, organization_id, organization_name, kind, stripe_invoice_id, invoice_number, plan,
         billing_interval, list_price_usd, percent, amount_usd, status, hold_until, paid_at)
       VALUES ($1, $2, 'Negocio', 'commission', $3, 2, 'pro', 'monthly', 79, 25, 19.75, 'paid', NOW(), NOW()) RETURNING id`,
      [A.partnerId, paying, `in_w85_p_${Math.random().toString(36).slice(2)}`]
    );
    await comm(paying, 'adjustment', 2, -19.75, 'pending', { adjusts: paid.rows[0]!.id });
    await fx.query(`INSERT INTO partner_payouts (partner_id, amount_usd, paid_at, reference) VALUES ($1, 19.75, CURRENT_DATE, 'TRF-1')`, [A.partnerId]);

    // 403 para quien no es socio
    assert.equal((await get('/me/clients', plain.token)).status, 403);
    assert.equal((await get('/me/commissions', plain.token)).status, 403);
    assert.equal((await get('/me/clients.csv', plain.token)).status, 403);

    // Clientes de A (no los de B), con el correo enmascarado
    const list = await get('/me/clients', A.token);
    assert.equal(list.status, 200);
    const clients = list.json['clients'] as Array<Record<string, unknown>>;
    assert.equal(clients.length, 3);
    assert.ok(!clients.some((c) => String(c['business']).includes('DeB')));
    for (const c of clients) assert.match(String(c['ownerEmail']), /^w\*\*\*@example\.com$/);
    assert.ok(!list.text.includes('-prueba-'), 'ningún correo completo');
    const byId = new Map(clients.map((c) => [c['id'], c]));
    assert.equal(byId.get(trial)?.['status'], 'trial');
    assert.equal(byId.get(paying)?.['status'], 'active'); // facturas 1 y 2
    assert.equal(byId.get(flagged)?.['status'], 'flagged');
    const bClients = (await get('/me/clients', B.token)).json['clients'] as unknown[];
    assert.equal(bClients.length, 1);
    // Filtro por estado
    assert.equal(((await get('/me/clients?status=trial', A.token)).json['clients'] as unknown[]).length, 1);
    assert.equal((await get('/me/clients?status=nope', A.token)).status, 400);

    // CSV sin datos personales
    const csv = await get('/me/clients.csv', A.token);
    assert.equal(csv.status, 200);
    assert.ok(!csv.text.includes('@'), 'sin correos');
    assert.match(csv.text.split('\n')[0]!, /^business,plan,interval/);

    // Comisiones: tipos, ajuste negativo y tarjetas
    const mv = await get('/me/commissions', A.token);
    assert.equal(mv.status, 200);
    const movements = mv.json['movements'] as Array<{ type: string; amountUsd: number; status: string }>;
    assert.deepEqual(movements.map((m) => m.type).sort(), ['adjustment', 'month1', 'month1', 'recurring']);
    assert.equal(movements.find((m) => m.type === 'adjustment')?.amountUsd, -19.75);
    const summary = mv.json['summary'] as Record<string, unknown>;
    assert.equal(summary['readyUsd'], 0); // 19,75 aprobado − 19,75 de ajuste
    assert.equal(summary['paidUsd'], 19.75);
    const payouts = mv.json['payouts'] as Array<Record<string, unknown>>;
    assert.equal(payouts[0]?.['method'], 'transfer');
    assert.equal(((await get('/me/commissions?status=voided', A.token)).json['movements'] as unknown[]).length, 1);
    const mcsv = await get('/me/commissions.csv', A.token);
    assert.ok(!mcsv.text.includes('@'));

    // Clic propio: con la sesión del socio no cuenta; sin sesión sí
    const click = (headers: Record<string, string>, ip: string) =>
      fetch(`${base}/click`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, ...headers }, body: JSON.stringify({ code: A.code }) });
    const ipBase = `10.85.${Math.floor(Math.random() * 200)}`;
    await click({ Authorization: `Bearer ${A.token}` }, `${ipBase}.1`);
    await click({ Cookie: `refresh_token=${generateRefreshToken({ userId: A.id, tokenId: 'w85' } as never)}` }, `${ipBase}.2`);
    // El dueño de la organización del socio (homeOrg) tampoco cuenta: B es owner de homeOrg
    await click({ Authorization: `Bearer ${B.token}` }, `${ipBase}.3`);
    let n = await fx.query<{ n: string }>('SELECT COUNT(*) AS n FROM partner_clicks WHERE partner_id = $1', [A.partnerId]);
    assert.equal(Number(n.rows[0]!.n), 0);
    await click({}, `${ipBase}.4`);
    n = await fx.query<{ n: string }>('SELECT COUNT(*) AS n FROM partner_clicks WHERE partner_id = $1', [A.partnerId]);
    assert.equal(Number(n.rows[0]!.n), 1);
    // Y el clic de otra persona con sesión sí cuenta
    await click({ Authorization: `Bearer ${plain.token}` }, `${ipBase}.5`);
    n = await fx.query<{ n: string }>('SELECT COUNT(*) AS n FROM partner_clicks WHERE partner_id = $1', [A.partnerId]);
    assert.equal(Number(n.rows[0]!.n), 2);
  } finally {
    server.close();
    for (const id of partnerIds) {
      await fx.query('DELETE FROM partner_payouts WHERE partner_id = $1', [id]);
      await fx.query('DELETE FROM partner_commissions WHERE partner_id = $1', [id]);
      await fx.query('DELETE FROM partner_clicks WHERE partner_id = $1', [id]);
      await fx.query('UPDATE organizations SET referred_by_partner_id = NULL WHERE referred_by_partner_id = $1', [id]);
      await fx.query('DELETE FROM partners WHERE id = $1', [id]);
    }
    await redis.quit().catch(() => undefined);
    await fx.cleanup();
  }
});
