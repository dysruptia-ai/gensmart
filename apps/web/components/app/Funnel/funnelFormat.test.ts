import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendPage, cardName, cardSubline, moveContact, pipelinePath, remaining, totalOf, type PipelineContact, type PipelineStage } from './funnelFormat';

const c = (id: string, stage = 'lead'): PipelineContact => ({
  id,
  name: `N${id}`,
  phone: null,
  email: null,
  avatar_url: null,
  ai_score: null,
  ai_service: null,
  source_channel: null,
  agent_name: null,
  funnel_stage: stage,
  created_at: '2026-11-01T00:00:00Z',
});

const board = (): PipelineStage[] => [
  { id: 'lead', name: 'Lead', count: 5, nextCursor: 'k1', contacts: [c('a'), c('b')] },
  { id: 'opportunity', name: 'Opportunity', count: 1, nextCursor: null, contacts: [c('x', 'opportunity')] },
  { id: 'customer', name: 'Customer', count: 0, nextCursor: null, contacts: [] },
];

test('ruta de la API con página, agente, etapa y cursor', () => {
  assert.equal(pipelinePath(null), '/api/funnel?limit=20');
  assert.equal(pipelinePath('ag', 'lead', 'k1'), '/api/funnel?limit=20&agentId=ag&stage=lead&cursor=k1');
});

test('mover: sale de su columna, entra arriba de la otra y las cuentas cambian', () => {
  const next = moveContact(board(), 'b', 'lead', 'customer');
  assert.deepEqual(next.map((s) => [s.id, s.count, s.contacts.map((x) => x.id)]), [
    ['lead', 4, ['a']],
    ['opportunity', 1, ['x']],
    ['customer', 1, ['b']],
  ]);
  assert.equal(next[2]!.contacts[0]!.funnel_stage, 'customer');
  assert.equal(totalOf(next), totalOf(board()));
  const same = board();
  assert.equal(moveContact(same, 'b', 'lead', 'lead'), same, 'misma etapa: sin cambios');
  assert.deepEqual(moveContact(board(), 'zz', 'lead', 'customer').map((s) => s.count), [5, 1, 0], 'desconocido: nada cambia');
});

test('Ver más: agrega sin repetir (también lo que se movió a otra columna)', () => {
  const moved = moveContact(board(), 'b', 'lead', 'opportunity');
  const page: PipelineStage = { id: 'lead', name: 'Lead', count: 4, nextCursor: null, contacts: [c('b'), c('c'), c('d'), c('e')] };
  const next = appendPage(moved, page);
  assert.deepEqual(next[0]!.contacts.map((x) => x.id), ['a', 'c', 'd', 'e']);
  assert.equal(next[0]!.nextCursor, null);
  assert.equal(remaining(next[0]!), 0);
  assert.equal(remaining(board()[0]!), 3);
});

test('nombre y línea de la tarjeta como producción', () => {
  assert.equal(cardName({ name: ' ', phone: '+57 300', email: null }, 'Sin nombre'), '+57 300');
  assert.equal(cardName({ name: null, phone: null, email: null }, 'Sin nombre'), 'Sin nombre');
  assert.equal(cardSubline({ phone: '+57', email: 'a@b.co' }), 'a@b.co');
  assert.equal(cardSubline({ phone: '+57', email: null }), '+57');
  assert.equal(cardSubline({ phone: null, email: null }), null);
});
