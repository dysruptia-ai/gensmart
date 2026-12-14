import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDeletionRequest } from './settingsFormat';

test('acepta la respuesta de POST /delete (scheduledAt en camelCase)', () => {
  const d = normalizeDeletionRequest({ id: 'a', scheduledAt: '2027-01-13T10:00:00.000Z', status: 'pending' });
  assert.deepEqual(d, { id: 'a', status: 'pending', scheduled_at: '2027-01-13T10:00:00.000Z', reason: null });
});

test('acepta la respuesta de GET /delete/status (scheduled_at)', () => {
  const d = normalizeDeletionRequest({ id: 'b', status: 'pending', scheduled_at: '2027-01-13T10:00:00.000Z', reason: 'other' });
  assert.equal(d?.scheduled_at, '2027-01-13T10:00:00.000Z');
  assert.equal(d?.reason, 'other');
});

test('sin fecha válida o sin solicitud → null (no se renderiza)', () => {
  assert.equal(normalizeDeletionRequest(null), null);
  assert.equal(normalizeDeletionRequest({ id: 'c', status: 'pending' }), null);
  assert.equal(normalizeDeletionRequest({ id: 'c', scheduled_at: 'nope' }), null);
});
