/** web-77: idioma del marco, tarjeta de derivación y mensajes del equipo en el widget. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handoffCardText, teamSenderLabel, widgetLanguage, widgetSystemLines } from './widget-text';

test('idioma: manda el de la config (agente u organización), no el del teléfono', () => {
  assert.equal(widgetLanguage('en-US', 'es'), 'es');
  assert.equal(widgetLanguage('es-CO', 'en'), 'en');
  // config vieja en caché, sin language: el navegador, como antes
  assert.equal(widgetLanguage('en-US', undefined), 'en');
  assert.equal(widgetLanguage('es-CO', null), 'es');
  assert.equal(widgetLanguage('en-US', 'pt'), 'en');
});

test('tarjeta de derivación: texto del agente, con o sin WhatsApp', () => {
  assert.deepEqual(handoffCardText('es', true), [
    'Te paso con el equipo.',
    'Te escribimos por aquí en cuanto alguien esté disponible. Si prefieres, sigue por WhatsApp.',
  ]);
  assert.deepEqual(handoffCardText('es', false), ['Te paso con el equipo.']);
  assert.equal(handoffCardText('en', true)[0], "I'm passing you to the team.");
});

test('persona del equipo: «Genner · Equipo», o solo «Equipo»', () => {
  assert.equal(teamSenderLabel('es', { name: 'Genner', initials: 'GP' }), 'Genner · Equipo');
  assert.equal(teamSenderLabel('en', { name: 'Genner', initials: 'GP' }), 'Genner · Team');
  assert.equal(teamSenderLabel('es', { name: null, initials: '' }), 'Equipo');
  assert.equal(teamSenderLabel('es', undefined), 'Equipo');
});

test('líneas del sistema: al entrar el equipo (una vez por tramo) y al volver el asistente', () => {
  const lines = widgetSystemLines(['assistant', 'user', 'assistant', 'human', 'user', 'human', 'notice', 'assistant', 'human']);
  assert.deepEqual([...lines.entries()], [
    [3, 'teamJoined'],
    [7, 'assistantBack'],
    [8, 'teamJoined'],
  ]);
  assert.equal(widgetSystemLines(['assistant', 'user', 'assistant']).size, 0);
});
