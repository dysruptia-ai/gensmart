import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  commissionTone,
  parseInvoicesInput,
  parsePercentInput,
  parseUsdInput,
  partnerStatusTone,
  payoutAmountMatches,
  statusActions,
  todayInput,
} from './partnersAdminFormat';
import { ADMIN_FILTER_PLANS, ADMIN_PLANS, planLabel } from './adminFormat';

test('acciones de estado: las mismas transiciones que la API', () => {
  assert.deepEqual(statusActions('applied'), ['approve', 'reject']);
  assert.deepEqual(statusActions('approved'), ['suspend']);
  assert.deepEqual(statusActions('suspended'), ['reactivate']);
  assert.deepEqual(statusActions('rejected'), ['reactivate']);
  assert.equal(partnerStatusTone('approved'), 'ok');
  assert.equal(partnerStatusTone('applied'), 'warn');
  assert.equal(commissionTone('voided'), 'neutral');
});

test('montos escritos por Admin: coma o punto decimal, signo, centavos', () => {
  assert.equal(parseUsdInput('12,50'), 12.5);
  assert.equal(parseUsdInput('-3.5'), -3.5);
  assert.equal(parseUsdInput('US$ 1.234,56'), 1234.56);
  assert.equal(parseUsdInput('$1,234.56'), 1234.56);
  assert.equal(parseUsdInput(''), null);
  assert.equal(parseUsdInput('-'), null);
  assert.equal(parseUsdInput('abc'), null);
});

test('el pago solo se guarda con el monto exacto del corte, y nunca con total cero o negativo', () => {
  assert.equal(payoutAmountMatches(55, 55), true);
  assert.equal(payoutAmountMatches(54.99, 55), false);
  assert.equal(payoutAmountMatches(null, 55), false);
  assert.equal(payoutAmountMatches(0, 0), false);
  assert.equal(payoutAmountMatches(-3, -3), false);
  assert.equal(payoutAmountMatches(0.1 + 0.2, 0.3), true, 'sin errores de coma flotante');
});

test('condiciones propias: vacío = las del programa; fuera de rango = error', () => {
  assert.equal(parsePercentInput(''), null);
  assert.equal(parsePercentInput('30'), 30);
  assert.equal(parsePercentInput('12,5'), 12.5);
  assert.equal(parsePercentInput('0'), undefined);
  assert.equal(parsePercentInput('101'), undefined);
  assert.equal(parseInvoicesInput(''), null);
  assert.equal(parseInvoicesInput('6'), 6);
  assert.equal(parseInvoicesInput('1.5'), undefined);
  assert.equal(parseInvoicesInput('0'), undefined);
  assert.equal(todayInput(new Date(2027, 0, 5)), '2027-01-05');
});

test('plan partner: se filtra y se nombra en Admin, pero no se asigna', () => {
  assert.ok((ADMIN_FILTER_PLANS as readonly string[]).includes('partner'));
  assert.ok(!(ADMIN_PLANS as readonly string[]).includes('partner'));
  assert.equal(planLabel('partner', (k) => k), 'admin.plans.partner');
});
