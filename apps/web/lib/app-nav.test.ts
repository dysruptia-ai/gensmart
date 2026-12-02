import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APP_NAV_ITEMS, routeStatus } from './app-nav';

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

});

test('routeStatus: Embudo y Agenda son ready (web-56)', () => {
  assert.equal(routeStatus('/dashboard/funnel'), 'ready');
  assert.equal(routeStatus('/dashboard/calendar'), 'ready');
});

test('app-nav: ya no queda nada en legacy (web-58: Ajustes es ready, con todas sus subrutas)', () => {
  const legacy = APP_NAV_ITEMS.filter((i) => i.status === 'legacy').map((i) => i.id);
  assert.deepEqual(legacy, []);
  assert.ok(APP_NAV_ITEMS.every((i) => !i.legacySubpaths?.length));
  assert.equal(routeStatus('/dashboard/billing'), 'ready');
  for (const p of ['/dashboard/settings', '/dashboard/settings/team', '/dashboard/settings/sub-accounts', '/dashboard/settings/security', '/dashboard/settings/data', '/dashboard/settings/api-keys']) {
    assert.equal(routeStatus(p), 'ready', p);
  }
});
