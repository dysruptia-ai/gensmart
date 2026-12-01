/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/** web-51: la configuración pública del widget y «Funciona con GenSmart». Sin red ni base de datos. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { widgetPublicConfig } from './widget-config';

const agent = { id: 'a1', name: 'Ventas', avatar_url: null, avatar_initials: null };

test('show_powered_by sin valor guardado cuenta como encendido', () => {
  assert.equal(widgetPublicConfig(agent, {}, 'Hola').show_powered_by, true);
});

test('show_powered_by respeta el valor guardado', () => {
  assert.equal(widgetPublicConfig(agent, { show_powered_by: false }, 'Hola').show_powered_by, false);
  assert.equal(widgetPublicConfig(agent, { show_powered_by: true }, 'Hola').show_powered_by, true);
});

test('los valores por defecto de siempre', () => {
  const c = widgetPublicConfig(agent, {}, 'Hola');
  assert.equal(c.primary_color, '#25D366');
  assert.equal(c.position, 'bottom-right');
  assert.equal(c.avatar_initials, 'V');
  assert.equal(c.welcome_message, 'Hola');
});
