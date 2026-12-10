import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachReleaseSummaries } from './releaseSummary';
import type { ThreadMessage } from './types';
import type { ThreadEvent } from './useConversationThread';

const summary = (id: string, at: string, content: string): ThreadMessage => ({
  id,
  role: 'system',
  content,
  metadata: { type: 'intervention_summary' },
  createdAt: at,
});
const released = (id: string, at: string): ThreadEvent => ({ id, kind: 'released', at, actorId: 'u-genner', name: 'Genner' });

test('el resumen va dentro del evento y el mensaje suelto se esconde', () => {
  const r = attachReleaseSummaries([summary('s1', '2026-12-10T10:00:03Z', 'El cliente quedó en pagar mañana.')], [released('e1', '2026-12-10T10:00:05Z')]);
  assert.equal(r.events[0]!.note, 'El cliente quedó en pagar mañana.');
  assert.ok(r.hiddenMessageIds.has('s1'));
});

test('un resumen lejos del evento no se junta (queda suelto)', () => {
  const r = attachReleaseSummaries([summary('s1', '2026-12-10T08:00:00Z', 'Viejo')], [released('e1', '2026-12-10T10:00:05Z')]);
  assert.equal(r.events[0]!.note, undefined);
  assert.equal(r.hiddenMessageIds.size, 0);
});

test('dos devoluciones, cada una con su resumen', () => {
  const r = attachReleaseSummaries(
    [summary('s1', '2026-12-10T10:00:00Z', 'Primero'), summary('s2', '2026-12-10T11:00:00Z', 'Segundo')],
    [released('e1', '2026-12-10T10:00:02Z'), released('e2', '2026-12-10T11:00:02Z')],
  );
  assert.deepEqual(r.events.map((e) => e.note), ['Primero', 'Segundo']);
});
