import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pageRange,
  parseEvents,
  parseTrialDays,
  planLabel,
  roleKey,
  shortStripeId,
  signupDate,
  statusShortKey,
  statusLegend,
  statusView,
  ORG_STATUSES,
} from './adminFormat';

const t = (k: string) => `[${k}]`;
const fmt = (iso: string) => iso.slice(0, 10);

test('textos de plan: solo, starter, pro y enterprise; sin free', () => {
  assert.equal(planLabel('solo', t), '[admin.plans.solo]');
  assert.equal(planLabel('starter', t), '[admin.plans.starter]');
  assert.equal(planLabel('pro', t), '[admin.plans.pro]');
  assert.equal(planLabel('enterprise', t), '[admin.plans.enterprise]');
  // free ya no existe: nunca busca una clave que no está
  assert.equal(planLabel('free', t), 'Free');
});

test('estado: el texto de cada uno de los 6 casos', () => {
  assert.deepEqual(statusView({ status: 'suspended' }, fmt), { key: 'admin.status.suspended', tone: 'err' });
  // web-92: la suspensión manual de Admin se distingue de la de falta de pago
  assert.deepEqual(statusView({ status: 'suspended_manual' }, fmt), { key: 'admin.status.suspended_manual', tone: 'err' });
  assert.deepEqual(statusView({ status: 'past_due' }, fmt), { key: 'admin.status.past_due', tone: 'err' });
  assert.deepEqual(statusView({ status: 'trial', trialEndsAt: '2026-12-06T00:00:00Z' }, fmt), {
    key: 'admin.status.trial',
    values: { date: '2026-12-06' },
    tone: 'warn',
  });
  assert.deepEqual(statusView({ status: 'paying' }, fmt), { key: 'admin.status.paying', tone: 'ok' });
  assert.deepEqual(statusView({ status: 'paying', firstChargeAt: '2026-12-09T00:00:00Z' }, fmt), {
    key: 'admin.status.payingFirstCharge',
    values: { date: '2026-12-09' },
    tone: 'ok',
  });
  // web-77: cancelada durante la prueba → "Cancelada · termina el…", aunque tenga primer cobro
  assert.deepEqual(statusView({ status: 'paying', firstChargeAt: '2026-12-24T00:00:00Z', cancelAt: '2026-12-24T00:00:00Z' }, fmt), {
    key: 'admin.status.payingCanceled',
    values: { date: '2026-12-24' },
    tone: 'warn',
  });
  assert.deepEqual(statusView({ status: 'assigned' }, fmt), { key: 'admin.status.assigned', tone: 'neutral' });
  assert.deepEqual(statusView({ status: 'sub_account', parent: { id: 'p', name: 'Madre' } }, fmt), {
    key: 'admin.status.sub_account',
    values: { parent: 'Madre' },
    tone: 'info',
  });
  // Un estado desconocido no se muestra en crudo
  assert.equal(statusView({ status: 'active' }, fmt).key, 'admin.status.assigned');
});

test('fechas de registro: hoy, ayer y fecha corta', () => {
  const now = new Date(2026, 11, 2, 15);
  assert.equal(signupDate(new Date(2026, 11, 2, 1).toISOString(), 'es', now).key, 'today');
  assert.equal(signupDate(new Date(2026, 11, 1, 23).toISOString(), 'es', now).key, 'yesterday');
  assert.match(signupDate(new Date(2025, 2, 12).toISOString(), 'es', now).text, /2025/);
});

test('paginación, roles, Stripe, días de prueba y eventos', () => {
  assert.deepEqual(pageRange(1, 20, 312), { from: 1, to: 20, pages: 16 });
  assert.deepEqual(pageRange(16, 20, 312), { from: 301, to: 312, pages: 16 });
  assert.deepEqual(pageRange(1, 20, 0), { from: 0, to: 0, pages: 1 });
  assert.equal(roleKey('owner'), 'admin.org.roles.owner');
  assert.equal(roleKey('raro'), 'admin.org.roles.member');
  assert.equal(shortStripeId('cus_Q8xAbCdEfGh41aD'), 'cus_Q8x…41aD');
  assert.equal(shortStripeId('sub_1'), 'sub_1');
  assert.equal(parseTrialDays('15'), 15);
  assert.equal(parseTrialDays(' 90 '), 90);
  for (const bad of ['0', '91', '7.5', 'abc', '', '-3']) assert.equal(parseTrialDays(bad), null, bad);
  assert.deepEqual(parseEvents('order.created, order.shipped,, order.created '), ['order.created', 'order.shipped']);
});

test('web-61b: eliminación programada (con fecha) y cancelada', () => {
  const fmtF = (iso: string) => `F(${iso})`;
  assert.deepEqual(statusView({ status: 'deletion_scheduled', deletionScheduledAt: '2027-01-01T00:00:00Z' }, fmtF), {
    key: 'admin.status.deletion_scheduled',
    values: { date: 'F(2027-01-01T00:00:00Z)' },
    tone: 'err',
  });
  assert.equal(statusView({ status: 'deletion_scheduled' }, fmtF).key, 'admin.status.deletion_scheduledShort');
  assert.deepEqual(statusView({ status: 'canceled' }, fmtF), { key: 'admin.status.canceled', tone: 'warn' });
  // el filtro usa nombres sin fecha
  assert.equal(statusShortKey('deletion_scheduled'), 'admin.status.deletion_scheduledShort');
  assert.equal(statusShortKey('canceled'), 'admin.status.canceled');
  assert.equal(statusShortKey('trial'), 'admin.status.trialShort');
  // mismo orden que SQL_ORG_STATUS
  assert.deepEqual(
    [...ORG_STATUSES],
    ['suspended_manual', 'suspended', 'deletion_scheduled', 'internal', 'past_due', 'sub_account', 'canceled', 'trial', 'paying', 'assigned']
  );
  // web-88: cuenta interna de GenSmart (sin cobro)
  assert.deepEqual(statusView({ status: 'internal' }, fmtF), { key: 'admin.status.internal', tone: 'info' });
});

test('statusLegend: orden de lectura, todos los estados y el mismo color que la tabla', () => {
  const items = statusLegend();
  assert.deepEqual(
    items.map((i) => i.status),
    ['paying', 'trial', 'assigned', 'internal', 'past_due', 'canceled', 'sub_account', 'suspended', 'suspended_manual', 'deletion_scheduled'],
  );
  assert.equal(new Set(items.map((i) => i.status)).size, ORG_STATUSES.length);
  for (const i of items) {
    assert.equal(i.tone, statusView({ status: i.status }, () => '').tone);
    assert.equal(i.descKey, `admin.orgs.stateLegend.${i.status}`);
  }
  assert.equal(items[1].labelKey, 'admin.orgs.stateLegend.trialLabel');
  assert.equal(items[0].labelKey, 'admin.status.paying');
});
