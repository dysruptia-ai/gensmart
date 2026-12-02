import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeStatus } from './app-nav';

test('routeStatus: Mis agentes (ruta exacta) es ready', () => {
  assert.equal(routeStatus('/dashboard/agents'), 'ready');
});

test('routeStatus: el asistente Crear agente es ready (web-53)', () => {
  assert.equal(routeStatus('/dashboard/agents/new'), 'ready');
});

test('routeStatus: el editor del agente es ready (web-50)', () => {
  assert.equal(routeStatus('/dashboard/agents/7d1c9a8e-0000-4000-8000-000000000000'), 'ready');
});

test('routeStatus: Conocimiento es ready', () => {
  assert.equal(routeStatus('/dashboard/knowledge'), 'ready');
});

test('routeStatus: una ruta fuera del menú sigue en legacy', () => {
  assert.equal(routeStatus('/dashboard/otra'), 'legacy');
  assert.equal(routeStatus('/dashboard/agentsx'), 'legacy');
});

test('routeStatus: Hoy, Contactos y la ficha del contacto son ready (web-55)', () => {
  assert.equal(routeStatus('/dashboard'), 'ready');
  assert.equal(routeStatus('/dashboard/contacts'), 'ready');
  assert.equal(routeStatus('/dashboard/contacts/7d1c9a8e-0000-4000-8000-000000000000'), 'ready');
  // el resto del grupo A sigue en legacy hasta web-56
  assert.equal(routeStatus('/dashboard/funnel'), 'legacy');
  assert.equal(routeStatus('/dashboard/calendar'), 'legacy');
});
