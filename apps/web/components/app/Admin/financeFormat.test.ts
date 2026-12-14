import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bogotaYmd,
  financeQuery,
  heatLevel,
  isFinanceTab,
  marginTone,
  matchingPreset,
  nestAiCosts,
  perResponse,
  presetRange,
  type AiCostRow,
} from './financeFormat';

// 2 a. m. UTC del 1 de diciembre = 30 de noviembre, 9 p. m., en Bogotá
const NOW = new Date('2026-12-01T02:00:00Z');

test('atajos de fecha en America/Bogota', () => {
  assert.equal(bogotaYmd(NOW), '2026-11-30');
  assert.deepEqual(presetRange('thisMonth', NOW), { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(presetRange('lastMonth', NOW), { from: '2026-10-01', to: '2026-10-31' });
  assert.deepEqual(presetRange('last30', NOW), { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(presetRange('thisYear', NOW), { from: '2026-01-01', to: '2026-11-30' });
  assert.deepEqual(presetRange('lastMonth', new Date('2026-01-10T12:00:00Z')), { from: '2025-12-01', to: '2025-12-31' });
  assert.equal(matchingPreset({ from: '2026-10-01', to: '2026-10-31' }, NOW), 'lastMonth');
  assert.equal(matchingPreset({ from: '2026-10-02', to: '2026-10-31' }, NOW), null);
});

test('query de filtros sin vacíos', () => {
  assert.equal(financeQuery({ from: '2026-11-01', to: '2026-11-30', plan: '', partnerId: '' }), 'from=2026-11-01&to=2026-11-30');
  assert.equal(
    financeQuery({ from: '2026-11-01', to: '2026-11-30', plan: 'pro', partnerId: 'p1' }, { page: 2, sort: 'mrr', status: '' }),
    'from=2026-11-01&to=2026-11-30&plan=pro&partnerId=p1&page=2&sort=mrr'
  );
});

test('colores del margen y niveles de la tabla de calor', () => {
  assert.equal(marginTone(70), 'ok');
  assert.equal(marginTone(55), 'warn');
  assert.equal(marginTone(10), 'err');
  assert.equal(marginTone(null), 'none');
  assert.equal(heatLevel(null), -1);
  assert.equal(heatLevel(0), 0);
  assert.equal(heatLevel(5), 1);
  assert.equal(heatLevel(50), 3);
  assert.equal(heatLevel(100), 5);
  assert.ok(isFinanceTab('cohorts'));
  assert.ok(!isFinanceTab('x'));
});

test('costos agrupados por organización › agente › modelo', () => {
  const row = (org: string, agent: string, model: string, cost: number, responses: number): AiCostRow => ({
    organizationId: org, organizationName: org.toUpperCase(), agentId: agent, agentName: agent, model, byo: false,
    responses, inputTokens: 10, cacheReadTokens: 1, cacheWriteTokens: 2, outputTokens: 3, costUsd: cost, costPerResponseUsd: cost / responses,
  });
  const nested = nestAiCosts([
    row('a', 'a1', 'haiku', 1, 2),
    row('b', 'b1', 'haiku', 5, 5),
    row('a', 'a1', 'gpt', 2, 1),
    row('a', 'a2', 'haiku', 0.5, 1),
  ]);
  assert.deepEqual(nested.map((o) => [o.organizationId, o.costUsd, o.responses]), [['b', 5, 5], ['a', 3.5, 4]]);
  const a = nested[1]!;
  assert.deepEqual(a.agents.map((x) => [x.agentId, x.costUsd]), [['a1', 3], ['a2', 0.5]]);
  assert.deepEqual(a.agents[0]!.models.map((m) => m.model), ['gpt', 'haiku']);
  assert.equal(a.inputTokens, 30);
  assert.equal(perResponse(a), 0.875);
  assert.equal(perResponse({ responses: 0, inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, costUsd: 0 }), null);
});
