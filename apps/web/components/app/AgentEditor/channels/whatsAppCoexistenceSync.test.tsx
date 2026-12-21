import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CoexistenceView, type CoexistenceStatus, type CoexistenceSyncStatus } from './WhatsAppCoexistenceCard';
import { LanguageContext } from '../../../../contexts/LanguageContext';
import en from '../../../../i18n/app/en.json';
import es from '../../../../i18n/app/es.json';

// web-94: estado de la importación (contactos e historial) en la tarjeta de coexistencia
const tc = en.agentEditor.channels.coexistence.sync;
const noop = () => undefined;
const view = (sync: CoexistenceSyncStatus, readOnly = false) => {
  const status: CoexistenceStatus = {
    connected: true, phoneNumberId: '111', displayPhone: '+57 300', connectionMode: 'coexistence', coexistenceSync: sync,
  };
  return renderToStaticMarkup(
    <LanguageContext.Provider value={{ language: 'en', setLanguage: noop, isLanguageResolved: true }}>
      <CoexistenceView status={status} loadFailed={false} readOnly={readOnly} connecting={false} step={null}
        onRetry={noop} onConnect={noop} onRetrySync={noop} />
    </LanguageContext.Provider>,
  );
};

test('importando e importado, sin botón de reintento', () => {
  const html = view({ contacts: { status: 'completed' }, history: { status: 'requested' }, canRetry: false });
  assert.ok(html.includes(`${tc.contacts}: ${tc.imported}`));
  assert.ok(html.includes(`${tc.history}: ${tc.importing}`));
  assert.ok(!html.includes(tc.retry));
});

test('falló y dentro de 24 h: botón Reintentar importación (no en solo lectura)', () => {
  const sync: CoexistenceSyncStatus = { contacts: { status: 'requested' }, history: { status: 'failed' }, canRetry: true };
  assert.ok(view(sync).includes(`${tc.history}: ${tc.failed}`));
  assert.ok(view(sync).includes(tc.retry));
  assert.ok(!view(sync, true).includes(tc.retry));
  assert.ok(!view({ ...sync, canRetry: false }).includes(tc.retry));
});

test('textos de importación en es y en', () => {
  assert.deepEqual(Object.keys(es.agentEditor.channels.coexistence.sync).sort(), Object.keys(tc).sort());
  assert.equal(es.agentEditor.channels.coexistence.sync.retry, 'Reintentar importación');
});

test('web-95: historial no compartido → texto propio y sin reintento', () => {
  const html = view({ contacts: { status: 'completed' }, history: { status: 'declined' }, canRetry: false });
  assert.ok(html.includes(`${tc.history}: The business didn`));
  assert.ok(!html.includes(tc.retry));
  assert.equal(es.agentEditor.channels.coexistence.sync.declined, 'El negocio no compartió el historial desde la app');
});

// web-96: "El agente retoma después de"
const th = en.agentEditor.channels.coexistence.humanIdle;
const idleView = (humanIdleMinutes: number | undefined, readOnly = false) =>
  renderToStaticMarkup(
    <LanguageContext.Provider value={{ language: 'en', setLanguage: noop, isLanguageResolved: true }}>
      <CoexistenceView
        status={{ connected: true, phoneNumberId: '111', connectionMode: 'coexistence', humanIdleMinutes }}
        loadFailed={false} readOnly={readOnly} connecting={false} step={null}
        onRetry={noop} onConnect={noop} onHumanIdleChange={noop} />
    </LanguageContext.Provider>,
  );

test('web-96: selector con 3, 5, 10, 15, 30 y 60 minutos; 10 por defecto', () => {
  const html = idleView(undefined);
  assert.ok(html.includes(th.label));
  assert.ok(html.includes(th.help));
  for (const n of [3, 5, 10, 15, 30, 60]) assert.ok(html.includes(`<option value="${n}"`), `opción ${n}`);
  assert.match(html, /<option value="10" selected="">/);
  assert.match(idleView(30), /<option value="30" selected="">/);
});

test('web-96: solo lectura deshabilita el selector; textos es/en', () => {
  assert.match(idleView(10, true), /<select[^>]*disabled=""/);
  assert.doesNotMatch(idleView(10, false), /<select[^>]*disabled=""/);
  assert.deepEqual(Object.keys(es.agentEditor.channels.coexistence.humanIdle).sort(), Object.keys(th).sort());
  assert.equal(es.agentEditor.channels.coexistence.humanIdle.label, 'El agente retoma después de');
});
