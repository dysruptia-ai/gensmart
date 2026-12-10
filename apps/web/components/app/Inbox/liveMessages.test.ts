import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeIncomingMessages } from './liveMessages';
import type { ThreadMessage } from './types';

const msg = (id: string, role: ThreadMessage['role'], content: string, extra: Partial<ThreadMessage> = {}): ThreadMessage => ({
  id,
  role,
  content,
  metadata: {},
  createdAt: '2026-12-10T10:00:00Z',
  ...extra,
});

test('el mismo mensaje por dos salas (org y conv) queda una vez', () => {
  const reply = msg('a1', 'assistant', 'Hola, ¿en qué te ayudo?');
  let list = mergeIncomingMessages([], [reply]).messages;
  list = mergeIncomingMessages(list, [reply]).messages;
  assert.equal(list.length, 1);
});

test('una copia sin id seguida de la fila real deja una sola', () => {
  const prov = msg('ws-1', 'assistant', 'Listo, te agendé.');
  const real = msg('a2', 'assistant', 'Listo, te agendé.');
  let list = mergeIncomingMessages([], [prov]).messages;
  list = mergeIncomingMessages(list, [real]).messages;
  assert.deepEqual(list.map((m) => m.id), ['a2']);
});

test('una copia sin id que llega después de la fila real no se agrega', () => {
  const real = msg('a3', 'assistant', 'Perfecto');
  const list = mergeIncomingMessages([real], [msg('ws-2', 'assistant', 'Perfecto')]).messages;
  assert.deepEqual(list.map((m) => m.id), ['a3']);
});

test('el eco de un mensaje propio reemplaza al que se enviaba', () => {
  const sending = msg('tmp-1', 'human', 'Ya te escribo', { delivery: 'sending' });
  const r = mergeIncomingMessages([sending], [msg('h1', 'human', 'Ya te escribo')]);
  assert.deepEqual(r.messages.map((m) => m.id), ['h1']);
  assert.deepEqual(r.replacedPending, ['tmp-1']);
});

test('dos respuestas distintas con id se agregan las dos', () => {
  const list = mergeIncomingMessages([], [msg('a4', 'assistant', 'Uno'), msg('a5', 'assistant', 'Dos')]).messages;
  assert.equal(list.length, 2);
});
