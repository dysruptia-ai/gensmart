import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectChip, helpDelta, monthBars, monthLabel, ruleChanged } from './trainingFormat';
import { parseTrainingPeriod } from './types';

test('helpDelta: menos pedidos de ayuda es mejor', () => {
  assert.deepEqual(helpDelta(29, 41), { direction: 'down', better: true, pct: 29 });
  assert.deepEqual(helpDelta(12, 10), { direction: 'up', better: false, pct: 20 });
  assert.deepEqual(helpDelta(10, 10), { direction: 'same', better: null, pct: 0 });
  assert.equal(helpDelta(5, 0), null);
});

test('effectChip, monthBars, ruleChanged y el período', () => {
  assert.equal(effectChip({ before: 11, after: 2, daysAfter: 14, measuring: false }), '11 → 2');
  assert.equal(effectChip({ before: 11, after: 0, daysAfter: 1, measuring: true }), null);
  assert.deepEqual(
    monthBars([
      { year: 2026, month: 11, count: 5 },
      { year: 2026, month: 12, count: 10 },
    ]).map((b) => b.height),
    [50, 100]
  );
  assert.deepEqual(monthBars([{ year: 2026, month: 1, count: 0 }])[0]!.height, 0);
  assert.equal(monthLabel(2026, 12, 'en-US'), 'Dec');
  assert.equal(ruleChanged('Ofrece  el 10 %.', 'Ofrece el 10 %.'), false);
  assert.equal(ruleChanged('Ofrece el 12 %.', 'Ofrece el 10 %.'), true);
  assert.equal(ruleChanged('x', null), true);
  assert.equal(parseTrainingPeriod('90d'), '90d');
  assert.equal(parseTrainingPeriod('1y'), '30d');
  assert.equal(parseTrainingPeriod(null), '30d');
});
