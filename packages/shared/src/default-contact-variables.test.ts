import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contactFieldOf, defaultContactVariables, missingContactFields, withDefaultContactVariables } from './default-contact-variables';

test('agente nuevo: nombre, correo y teléfono en el idioma de la organización', () => {
  assert.deepEqual(defaultContactVariables('es').map((v) => [v.name, v.mapsTo, v.required]), [
    ['nombre', 'name', false],
    ['correo', 'email', false],
    ['telefono', 'phone', false],
  ]);
  assert.deepEqual(defaultContactVariables('en').map((v) => v.name), ['name', 'email', 'phone']);
  assert.deepEqual(defaultContactVariables(null).map((v) => v.name), ['name', 'email', 'phone']);
});

test('plantilla con nombre y correo: solo se agrega el teléfono (sin duplicar)', () => {
  const tpl = [
    { name: 'name', type: 'string', required: true, description: 'Customer full name' },
    { name: 'email', type: 'string', required: true, description: 'Customer email address' },
    { name: 'issue_type', type: 'enum', required: true, description: 'Type', options: ['a'] },
  ];
  const out = withDefaultContactVariables(tpl, 'en');
  assert.deepEqual(out.map((v) => v.name), ['name', 'email', 'issue_type', 'phone']);
  // idempotente
  assert.deepEqual(withDefaultContactVariables(out, 'en').map((v) => v.name), ['name', 'email', 'issue_type', 'phone']);
});

test('mapsTo manda sobre el nombre; un nombre ocupado no se repite', () => {
  assert.equal(contactFieldOf({ name: 'cliente', mapsTo: 'name' }), 'name');
  assert.equal(contactFieldOf({ name: 'nombre', mapsTo: 'email' }), 'email');
  assert.equal(contactFieldOf({ name: 'nombre', mapsTo: 'none' }), 'name');
  assert.equal(contactFieldOf({ name: 'producto' }), null);
  assert.deepEqual(missingContactFields([{ name: 'celular' }]), ['name', 'email']);
  // `correo` ya existe pero va a otro lado: no se agrega otro `correo`
  const out = withDefaultContactVariables([{ name: 'correo', mapsTo: 'phone' }], 'es');
  assert.deepEqual(out.map((v) => (v as { name: string }).name), ['correo', 'nombre']);
});

test('plantillas con el dato bajo otro nombre (patient_name, guest_phone, telefono_cliente…): no se duplica', () => {
  const names = (vars: Array<{ name: string }>) => withDefaultContactVariables(vars, 'es').map((v) => (v as { name: string }).name);
  assert.deepEqual(names([{ name: 'patient_name' }, { name: 'phone' }, { name: 'email' }]), ['patient_name', 'phone', 'email']);
  assert.deepEqual(names([{ name: 'guest_name' }, { name: 'guest_phone' }]), ['guest_name', 'guest_phone', 'correo']);
  assert.deepEqual(
    names([{ name: 'nombre_cliente' }, { name: 'apellido_cliente' }, { name: 'telefono_cliente' }, { name: 'email_cliente' }]),
    ['nombre_cliente', 'apellido_cliente', 'telefono_cliente', 'email_cliente']
  );
  // apellido no es nombre; un dato con mapsTo a otro campo no cubre este
  assert.deepEqual(names([{ name: 'apellido_cliente' }]), ['apellido_cliente', 'nombre', 'correo', 'telefono']);
  assert.deepEqual(missingContactFields([{ name: 'patient_name', mapsTo: 'none' }]), ['email', 'phone']);
});
