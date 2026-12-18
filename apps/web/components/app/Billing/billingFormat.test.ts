import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRICING } from '@gensmart/shared';
import es from '../../../i18n/app/es.json';
import en from '../../../i18n/app/en.json';
import {
  changeKind,
  isLockedOption,
  downgradeOverages,
  planStatusLine,
  formatInvoiceAmount,
  formatUsd,
  intervalDiscount,
  invoiceShownAmount,
  isDismissedToday,
  lastDayOfMonth,
  localDay,
  messageAddons,
  messagesResetOn,
  monthlyEquivalent,
  noticeKey,
  planIncludes,
  planPrice,
  summaryCase,
  usageNotice,
  type UsageData,
} from './billingFormat';
import { resetDay } from '../Today/todayFormat';

test('precio desde PRICING: 78,30 → "US$78,30"; enteros sin decimales', () => {
  assert.equal(planPrice('starter', 'quarterly'), PRICING.starter.quarterly);
  assert.equal(formatUsd(planPrice('starter', 'quarterly'), 'es'), 'US$78,30');
  assert.equal(formatUsd(79, 'es'), 'US$79');
  assert.equal(formatUsd(78.3, 'en'), '$78.30');
  assert.equal(formatUsd(1910.4, 'es'), 'US$1.910,40');
});

test('equivalente mensual: 278,40 ÷ 12 = 23,20; trimestral ÷ 3', () => {
  assert.equal(monthlyEquivalent('starter', 'yearly'), 23.2);
  assert.equal(formatUsd(monthlyEquivalent('starter', 'yearly'), 'es'), 'US$23,20');
  assert.equal(monthlyEquivalent('starter', 'quarterly'), 26.1);
  assert.equal(monthlyEquivalent('pro', 'monthly'), 79);
});

test('descuentos desde quarterlyDiscount y yearlyDiscount', () => {
  assert.equal(intervalDiscount('monthly'), null);
  assert.equal(intervalDiscount('quarterly'), 10);
  assert.equal(intervalDiscount('yearly'), 20);
});

test('lo incluido sale de PLAN_LIMITS (Solo: 150 contactos, 6 canales; Pro: 20 archivos; Enterprise ilimitado)', () => {
  assert.equal(planIncludes('solo').contacts, 150);
  assert.equal(planIncludes('solo').channels, 6);
  assert.equal(planIncludes('pro').knowledgeFiles, 20);
  assert.equal(planIncludes('enterprise').agents, null);
  assert.equal(planIncludes('enterprise').messages, 25000);
});

const usage = (agents: number, files: number, contacts: number): UsageData => ({
  messages: { used: 0, limit: 5000, percent: 0 },
  agents: { used: agents, limit: 10, percent: 0 },
  contacts: { used: contacts, limit: 2000, percent: 0 },
  knowledgeFiles: { used: files, limit: 20, percent: 0 },
});

test('aviso al bajar: 4 agentes → Starter (permite 3)', () => {
  assert.deepEqual(downgradeOverages(usage(4, 2, 10), 'starter'), [{ kind: 'agents', used: 4, limit: 3 }]);
  assert.deepEqual(
    downgradeOverages(usage(4, 12, 600), 'starter').map((o) => o.kind),
    ['agents', 'knowledgeFiles', 'contacts']
  );
  assert.deepEqual(downgradeOverages(usage(3, 5, 500), 'starter'), [], 'justo en el límite no avisa');
  assert.deepEqual(downgradeOverages(usage(40, 400, 9000), 'enterprise'), [], 'ilimitado no avisa');
  assert.deepEqual(downgradeOverages(null, 'solo'), []);
});

test('"Se reinician el 1 de…": el 31 de diciembre → 1 de enero del año siguiente', () => {
  const on = messagesResetOn(new Date(2026, 11, 31, 23, 0));
  assert.equal(on, '2027-01-01');
  assert.equal(resetDay(on, 'es'), '1 de enero');
  assert.equal(messagesResetOn(new Date(2026, 10, 15)), '2026-12-01');
  assert.equal(lastDayOfMonth(new Date(2026, 1, 3)), '2026-02-28');
  assert.equal(lastDayOfMonth(new Date(2026, 11, 2)), '2026-12-31');
});

test('cierre hasta el día siguiente: la clave y la fecha', () => {
  assert.equal(noticeKey('org-1', 'usage80'), 'gensmart.notice.org-1.usage80');
  const today = new Date(2026, 11, 2, 9);
  const stored = localDay(today);
  assert.equal(stored, '2026-12-02');
  assert.equal(isDismissedToday(stored, new Date(2026, 11, 2, 23, 59)), true);
  assert.equal(isDismissedToday(stored, new Date(2026, 11, 3, 0, 1)), false);
  assert.equal(isDismissedToday(null, today), false);
});

test('qué aviso de uso: 80 %, 100 % y sin límite', () => {
  assert.equal(usageNotice({ percent: 79, limit: 100 }, 80), null);
  assert.equal(usageNotice({ percent: 84, limit: 100 }, 80), 'usage80');
  assert.equal(usageNotice({ percent: 100, limit: 100 }, 80), 'usage100');
  assert.equal(usageNotice({ percent: 0, limit: null }, 80), null);
});

test('línea de resumen (web-92): con suscripción, prueba en curso (cobra hoy y termina la prueba) y sin prueba', () => {
  const now = Date.UTC(2026, 11, 2, 12);
  const H = 3600 * 1000;
  assert.deepEqual(summaryCase(true, new Date(now + 10 * 24 * H).toISOString(), now), { kind: 'prorated' });
  assert.deepEqual(summaryCase(false, new Date(now + 10 * 24 * H).toISOString(), now), { kind: 'endsTrial' }, '10 días: hoy');
  assert.deepEqual(summaryCase(false, new Date(now + 47 * H).toISOString(), now), { kind: 'endsTrial' }, '47 h: también hoy');
  assert.deepEqual(summaryCase(false, new Date(now - H).toISOString(), now), { kind: 'today' }, 'prueba vencida: hoy');
  assert.deepEqual(summaryCase(false, null, now), { kind: 'today' }, 'suspendida sin prueba: hoy');
});

test('paquetes desde MESSAGE_ADDONS con precio por mensaje calculado', () => {
  const a = messageAddons();
  assert.deepEqual(a.map((x) => x.key), ['messages_500', 'messages_2000', 'messages_5000']);
  assert.equal(formatUsd(a[0]!.perMessage, 'es', 3), 'US$0,020');
  assert.equal(formatUsd(a[2]!.perMessage, 'es', 3), 'US$0,012');
});

test('facturas: monto en el idioma y lo debido cuando no está pagada', () => {
  assert.equal(formatInvoiceAmount(7900, 'usd', 'es'), 'US$79,00');
  assert.equal(invoiceShownAmount({ status: 'paid', amount: 7900, amountDue: 7900 }), 7900);
  assert.equal(invoiceShownAmount({ status: 'open', amount: 0, amountDue: 21330 }), 21330);
  assert.equal(invoiceShownAmount({ status: 'open', amount: 0 }), 0, 'sin amountDue (API vieja) queda lo pagado');
});

// ── web-60: subcuentas con el plan de la madre ───────────────────────────────

test('web-60: "Usa el plan de…" solo en una subcuenta, con el uso de la familia', async () => {
  const { parentPlanView } = await import('./billingFormat');
  const base: UsageData = {
    messages: { used: 1200, limit: 5000, percent: 24, addonMessages: 0 },
    agents: { used: 3, limit: 10, percent: 30 },
    contacts: { used: 40, limit: 5000, percent: 1 },
    knowledgeFiles: { used: 0, limit: 50, percent: 0 },
  };
  assert.equal(parentPlanView(base, null, 'pro'), null, 'sin madre no hay tarjeta');
  const sub = { ...base, plan: 'pro', parentName: 'Pro Test Org', ownUsage: { messages: 300, agents: 1, contacts: 5 } };
  assert.deepEqual(parentPlanView(sub, { name: 'Viejo nombre' }, 'solo'), {
    parentName: 'Pro Test Org',
    plan: 'pro',
    ownMessages: 300,
    familyMessages: 1200,
  });
  // antes de que llegue el uso: el nombre de /api/organization y el plan propio (que refleja el de la madre)
  assert.deepEqual(parentPlanView(null, { name: 'Pro Test Org' }, 'pro'), {
    parentName: 'Pro Test Org',
    plan: 'pro',
    ownMessages: 0,
    familyMessages: 0,
  });
});

test('web-60: la tabla "Por cuenta" solo con subcuentas', async () => {
  const { breakdownRows } = await import('./billingFormat');
  const base: UsageData = {
    messages: { used: 0, limit: 5000, percent: 0 },
    agents: { used: 0, limit: 10, percent: 0 },
    contacts: { used: 0, limit: 5000, percent: 0 },
    knowledgeFiles: { used: 0, limit: 50, percent: 0 },
  };
  assert.equal(breakdownRows(null), null);
  assert.equal(breakdownRows(base), null, 'sin breakdown (organización sin subcuentas)');
  assert.equal(breakdownRows({ ...base, breakdown: [{ orgId: 'm', name: 'Madre', messages: 1, agents: 1, contacts: 1 }] }), null);
  const rows = [
    { orgId: 'm', name: 'Madre', messages: 10, agents: 8, contacts: 3 },
    { orgId: 's', name: 'Prueba 60', messages: 2, agents: 1, contacts: 0 },
  ];
  assert.deepEqual(breakdownRows({ ...base, breakdown: rows }), rows, 'la madre primero, tal cual llega');
});

test('web-60: textos de la tarjeta y la tabla en ES y EN', async () => {
  const { translate } = await import('../../../lib/translate');
  const es = (await import('../../../i18n/app/es.json')).default as Record<string, unknown>;
  const en = (await import('../../../i18n/app/en.json')).default as Record<string, unknown>;
  const tEs = (k: string, v?: Record<string, string | number>) => translate({ current: es, fallback: en }, 'es', k, v);
  const tEn = (k: string, v?: Record<string, string | number>) => translate({ current: en, fallback: en }, 'en', k, v);
  assert.equal(tEs('billing.parentPlan.title', { parent: 'Pro Test Org' }), 'Usa el plan de Pro Test Org');
  assert.equal(
    tEs('billing.parentPlan.own', { count: 1, name: 'Prueba 60', n: '1', total: '1.201' }),
    'Prueba 60 gastó 1 de esos mensajes este mes (de 1.201 entre todas).'
  );
  assert.equal(tEs('billing.parentPlan.seeInParent', { parent: 'Pro Test Org' }), 'Ver el plan en Pro Test Org');
  assert.equal(tEs('billing.breakdown.title'), 'Por cuenta');
  assert.equal(tEn('billing.breakdown.title'), 'By account');
  assert.equal(tEn('billing.parentPlan.title', { parent: 'Acme' }), 'Uses the Acme plan');
  assert.match(tEs('shell.notices.usage80Parent', { p: 80, used: '4.000', limit: '5.000', parent: 'Pro Test Org', date: '1 de enero' }), /de los mensajes de Pro Test Org/);
  assert.match(tEs('shell.notices.suspendedParent', { parent: 'Pro Test Org' }), /^La cuenta de Pro Test Org no está activa/);
});

test('web-60: la tarjeta de una subcuenta no lista subcuentas en lo incluido', async () => {
  const { includesList } = await import('./billingFormat');
  const t = (k: string, v?: Record<string, string | number>) => `${k}${v?.['n'] !== undefined ? `:${v['n']}` : ''}`;
  const full = includesList('pro', t, 'en');
  const sub = includesList('pro', t, 'en', { subAccounts: false });
  assert.ok(full.some((l) => l.startsWith('billing.includes.subAccounts')));
  assert.ok(!sub.some((l) => l.startsWith('billing.includes.subAccounts')), 'sin la línea de subcuentas');
  assert.equal(sub.length, full.length - 1);
});

// ── web-73: "Tu plan" no anuncia un cobro que Stripe ya no hará ──────────────
const SUB = {
  subscriptionId: 'sub_1',
  firstChargeAt: '2026-12-24T15:00:00.000Z',
  cancelAtPeriodEnd: false,
  cancelAt: null as string | null,
  currentPeriodEnd: '2026-12-24T15:00:00.000Z',
};

test('web-73: pagó en la prueba → "Suscrito · primer cobro el…"', () => {
  assert.deepEqual(planStatusLine(SUB), { key: 'billing.currentPlan.subscribedFirstCharge', date: SUB.firstChargeAt, tone: 'ok' });
});

test('web-73: canceló en la prueba → "Cancelada · termina el…, sin cobro" con la fecha de Stripe; reactivar lo devuelve', () => {
  const canceled = { ...SUB, cancelAtPeriodEnd: true, cancelAt: '2026-12-24T15:00:00.000Z' };
  assert.deepEqual(planStatusLine(canceled), { key: 'billing.currentPlan.canceledNoCharge', date: '2026-12-24T15:00:00.000Z', tone: 'warn' });
  // Sin `cancelAt` (API anterior): la fecha del fin de la prueba
  assert.equal(planStatusLine({ ...SUB, cancelAtPeriodEnd: true })?.date, SUB.firstChargeAt);
  assert.equal(planStatusLine({ ...canceled, cancelAtPeriodEnd: false, cancelAt: null })?.key, 'billing.currentPlan.subscribedFirstCharge');
});

test('web-73: cancelada ya pagando → "Se cancela el…"; activa → "Se renueva el…"; sin suscripción → nada', () => {
  const paying = { ...SUB, firstChargeAt: null, currentPeriodEnd: '2027-01-24T15:00:00.000Z' };
  assert.deepEqual(planStatusLine({ ...paying, cancelAtPeriodEnd: true }), {
    key: 'billing.currentPlan.cancels',
    date: '2027-01-24T15:00:00.000Z',
    tone: 'warn',
  });
  assert.equal(planStatusLine(paying)?.key, 'billing.currentPlan.renews');
  assert.equal(planStatusLine({ ...SUB, subscriptionId: null }), null);
  assert.equal(planStatusLine(null), null);
});

test('web-73: los textos existen en es y en', () => {
  for (const dict of [es, en]) {
    assert.match(dict.billing.currentPlan.canceledNoCharge, /\{date\}/);
    assert.match(dict.billing.toast.canceledNoCharge, /\{date\}/);
  }
  assert.equal(es.billing.currentPlan.canceledNoCharge, 'Cancelada · termina el {date}, sin cobro');
  assert.equal(en.billing.currentPlan.canceledNoCharge, 'Canceled · ends on {date}, no charge');
});

// ── web-87 ──────────────────────────────────────────────────────────────────

test('web-87: changeKind — subir cobra hoy, bajar se programa; sin suscripción o en la prueba de Stripe, como antes', () => {
  const cur = { plan: 'pro' as const, interval: 'monthly' as const };
  assert.equal(changeKind(true, cur, { plan: 'enterprise', interval: 'monthly' }), 'upgrade');
  assert.equal(changeKind(true, cur, { plan: 'pro', interval: 'yearly' }), 'upgrade');
  assert.equal(changeKind(true, cur, { plan: 'starter', interval: 'yearly' }), 'downgrade');
  assert.equal(changeKind(true, { plan: 'pro', interval: 'yearly' }, { plan: 'pro', interval: 'quarterly' }), 'downgrade');
  assert.equal(changeKind(true, cur, { plan: 'pro', interval: 'monthly' }), 'unchanged');
  assert.equal(changeKind(false, cur, { plan: 'enterprise', interval: 'monthly' }), 'no_charge');
  assert.equal(changeKind(true, { plan: 'pro', interval: null }, { plan: 'pro', interval: 'monthly' }), 'unchanged', 'ciclo desconocido = mensual');
});

test('web-87: con suscripción solo se bloquea el plan y ciclo actuales', () => {
  const cur = { plan: 'pro' as const, interval: 'monthly' as const };
  assert.equal(isLockedOption(true, cur, 'pro', 'monthly'), true);
  assert.equal(isLockedOption(true, cur, 'pro', 'yearly'), false);
  assert.equal(isLockedOption(false, cur, 'pro', 'monthly'), false, 'sin suscripción se puede pagar el plan actual');
});

test('web-87: textos nuevos en es y en con las mismas variables', () => {
  const keys = [
    'upgrade.chargeNow', 'upgrade.downgradeOn', 'upgrade.payAndUpgrade', 'upgrade.scheduleChange', 'upgrade.trialChange',
    'upgrade.previewLoading', 'upgrade.previewFailed',
    'toast.upgraded', 'toast.upgradeNeedsAuth', 'toast.upgradeDeclined', 'toast.downgradeScheduled', 'toast.keptPlan',
    'toast.planUnchanged', 'toast.completePayment', 'toast.updateCard', 'toast.keepPlanFailed',
    'currentPlan.scheduledChange', 'currentPlan.pendingChange', 'currentPlan.keepPlan', 'currentPlan.completePayment',
  ];
  const get = (d: unknown, k: string): string => k.split('.').reduce<unknown>((o, p) => (o as Record<string, unknown>)[p], (d as { billing: unknown }).billing) as string;
  const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const k of keys) {
    assert.equal(typeof get(es, k), 'string', `es ${k}`);
    assert.deepEqual(vars(get(es, k)), vars(get(en, k)), k);
  }
  assert.match(get(es, 'toast.upgraded'), /^Listo: ya tienes \{plan\}\. Cobramos \{amount\} por los días que quedan de este período\.$/);
  assert.equal(get(es, 'currentPlan.scheduledChange'), 'Tu plan cambia a {plan} el {date}. Hasta entonces sigues con {current}.');
  assert.equal(get(es, 'currentPlan.keepPlan'), 'Mantener mi plan actual');
});
