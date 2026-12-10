import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTACT_VARIABLES,
  CONTACT_VARIABLE_NAMES,
  contactVariablePattern,
  findUnknownPromptVariables,
  injectContactVariables,
} from './contact-variables';

test('web-77: la lista exportada es exactamente lo que reemplaza el servidor', () => {
  assert.deepEqual([...CONTACT_VARIABLE_NAMES].sort(), [
    'contact.phone',
    'contact.phone_last4',
    'contacto.telefono',
    'contacto.telefono_ultimos4',
  ]);
  for (const v of CONTACT_VARIABLES) {
    for (const n of [v.name, v.alias]) {
      const re = contactVariablePattern();
      assert.ok(re.test(`{{${n}}}`), n);
      const out = injectContactVariables(`x {{${n}}} y`, { phone: '573001234567' });
      assert.equal(out, `x ${v.kind === 'phone' ? '573001234567' : '4567'} y`);
      // el ejemplo del panel es lo que daría el número de ejemplo
      assert.equal(injectContactVariables(`{{${n}}}`, { phone: '573001234567' }), v.example);
    }
    assert.ok(v.description_es && v.description_en);
  }
  // nada fuera de la lista
  assert.equal(injectContactVariables('{{contacto.nombre}}', { phone: '1' }), '{{contacto.nombre}}');
});

test('web-77: variables inexistentes', () => {
  const p = 'Hola {{contacto.nombre}} {{contacto.telefono}} {{contact.phone_last4}} {{config.tienda}} {{config.borrada}} {{config.borrada}} {{ contact.phone }} {{nombre}}';
  assert.deepEqual(findUnknownPromptVariables(p, ['tienda']), [
    '{{contacto.nombre}}',
    '{{config.borrada}}',
    '{{ contact.phone }}',
  ]);
  // sin esquema cargado no se revisan las config
  assert.deepEqual(findUnknownPromptVariables('{{config.x}}', null), []);
  assert.deepEqual(findUnknownPromptVariables('', []), []);
  assert.deepEqual(findUnknownPromptVariables('{{config.Tienda}}', ['tienda']), ['{{config.Tienda}}']);
});
