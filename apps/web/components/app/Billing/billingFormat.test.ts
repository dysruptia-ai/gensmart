import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRICING } from '@gensmart/shared';
import {
  downgradeOverages,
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

test('línea de resumen: con suscripción, prueba en curso (48 h) y sin prueba', () => {
  const now = Date.UTC(2026, 11, 2, 12);
  const H = 3600 * 1000;
  assert.deepEqual(summaryCase(true, new Date(now + 10 * 24 * H).toISOString(), now), { kind: 'prorated' });
  const end = new Date(now + 10 * 24 * H).toISOString();
  const deferred = summaryCase(false, end, now);
  assert.equal(deferred.kind, 'deferred');
  assert.equal(deferred.kind === 'deferred' && deferred.chargeAt.toISOString(), end);
  assert.deepEqual(summaryCase(false, new Date(now + 47 * H).toISOString(), now), { kind: 'today' }, 'menos de 49 h: hoy');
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
