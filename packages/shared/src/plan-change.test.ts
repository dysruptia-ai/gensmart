/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHANGE_PLAN_ORDER, normalizedMonthlyPrice, planChangeDirection, type ChangeInterval, type ChangePlan } from './plan-change';

const IVS: ChangeInterval[] = ['monthly', 'quarterly', 'yearly'];
const M: Record<ChangeInterval, number> = { monthly: 1, quarterly: 3, yearly: 12 };

test('web-87: un plan superior cuesta más al mes que uno inferior en cualquier ciclo (la regla del plan coincide con la del precio)', () => {
  for (let i = 1; i < CHANGE_PLAN_ORDER.length; i++) {
    const lower = CHANGE_PLAN_ORDER[i - 1]!;
    const higher = CHANGE_PLAN_ORDER[i]!;
    const maxLower = Math.max(...IVS.map((iv) => normalizedMonthlyPrice(lower, iv)));
    const minHigher = Math.min(...IVS.map((iv) => normalizedMonthlyPrice(higher, iv)));
    assert.ok(minHigher > maxLower, `${higher} ${minHigher} > ${lower} ${maxLower}`);
  }
});

test('web-87: las 144 combinaciones de plan × ciclo', () => {
  let n = 0;
  for (const fp of CHANGE_PLAN_ORDER) for (const fi of IVS) for (const tp of CHANGE_PLAN_ORDER) for (const ti of IVS) {
    n++;
    const d = planChangeDirection({ plan: fp as ChangePlan, interval: fi }, { plan: tp as ChangePlan, interval: ti });
    const r = CHANGE_PLAN_ORDER.indexOf(tp) - CHANGE_PLAN_ORDER.indexOf(fp);
    const expected = r > 0 ? 'upgrade' : r < 0 ? 'downgrade' : M[ti] > M[fi] ? 'upgrade' : M[ti] < M[fi] ? 'downgrade' : 'unchanged';
    assert.equal(d, expected, `${fp}/${fi} → ${tp}/${ti}`);
  }
  assert.equal(n, 144);
});

test('web-87: casos con nombre', () => {
  const c = (fp: ChangePlan, fi: ChangeInterval, tp: ChangePlan, ti: ChangeInterval) =>
    planChangeDirection({ plan: fp, interval: fi }, { plan: tp, interval: ti });
  assert.equal(c('pro', 'monthly', 'enterprise', 'monthly'), 'upgrade');
  assert.equal(c('pro', 'monthly', 'pro', 'yearly'), 'upgrade'); // ciclo más largo del mismo plan
  assert.equal(c('starter', 'monthly', 'pro', 'yearly'), 'upgrade');
  assert.equal(c('pro', 'yearly', 'enterprise', 'monthly'), 'upgrade'); // superior con ciclo más corto
  assert.equal(c('enterprise', 'monthly', 'pro', 'monthly'), 'downgrade');
  assert.equal(c('pro', 'yearly', 'pro', 'monthly'), 'downgrade'); // ciclo más corto del mismo plan
  assert.equal(c('pro', 'monthly', 'solo', 'yearly'), 'downgrade'); // inferior con ciclo más largo
  assert.equal(c('starter', 'quarterly', 'starter', 'quarterly'), 'unchanged');
});
