import { test } from 'node:test';
import assert from 'node:assert/strict';
import { templateChoiceValid } from './wizardFormat';

const templates = [{ id: 't1' }, { id: 't2' }];

test('paso 1: sin elegir no se puede continuar (se muestra el mensaje)', () => {
  assert.equal(templateChoiceValid(null, templates), false);
  assert.equal(templateChoiceValid('', templates), false);
});

test('paso 1: «Desde cero» avanza aunque no haya plantillas cargadas', () => {
  assert.equal(templateChoiceValid('scratch', null), true);
});

test('paso 1: una plantilla que existe avanza; una que no existe (?template= viejo) no', () => {
  assert.equal(templateChoiceValid('t2', templates), true);
  assert.equal(templateChoiceValid('gone', templates), false);
  assert.equal(templateChoiceValid('t1', null), false);
});
