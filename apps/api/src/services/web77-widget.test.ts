/** web-77: idioma del widget desde la config y la persona del equipo que ve el cliente. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { widgetLanguageFor, widgetPublicConfig } from './widget-config';
import { sanitizeWidgetMessageMetadata, sentByUserId, widgetTeamSender } from './widget-metadata.service';

const agent = { id: 'a1', name: 'Ana', avatar_url: null, avatar_initials: null };

test('idioma: el del agente si tiene uno; si no, el de la organización; si no, inglés', () => {
  assert.equal(widgetLanguageFor('en', 'es'), 'en');
  assert.equal(widgetLanguageFor(undefined, 'es'), 'es');
  assert.equal(widgetLanguageFor('xx', null), 'en');
  assert.equal(widgetPublicConfig(agent, {}, 'Hola', { language: 'es' }).language, 'es');
  assert.equal(widgetPublicConfig(agent, { language: 'en' }, 'Hola', { language: 'es' }).language, 'en');
});

test('equipo: solo nombre de pila e iniciales, nunca apellido ni correo', () => {
  assert.deepEqual(widgetTeamSender('Genner Puello Terán', 'g@x.co'), { name: 'Genner', initials: 'GT' });
  assert.deepEqual(widgetTeamSender('Genner', 'g@x.co'), { name: 'Genner', initials: 'G' });
  // invitado sin nombre: users.name nace como la parte local del correo
  assert.deepEqual(widgetTeamSender('maria.lopez', 'maria.lopez@x.co'), { name: null, initials: '' });
  assert.deepEqual(widgetTeamSender('maria@x.co', 'maria@x.co'), { name: null, initials: '' });
  assert.deepEqual(widgetTeamSender(null, 'a@x.co'), { name: null, initials: '' });
});

test('el id de quien escribió sale de sentBy y no llega al widget en la metadata', () => {
  const md = { sentBy: { id: 'u1', name: 'Genner Puello' } };
  assert.equal(sentByUserId(md), 'u1');
  assert.equal(sentByUserId(null), null);
  assert.equal('sentBy' in (sanitizeWidgetMessageMetadata(md) ?? {}), false);
});
