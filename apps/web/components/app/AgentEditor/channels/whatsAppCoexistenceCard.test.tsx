import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import WhatsAppCoexistenceCard, { CoexistenceView, type CoexistenceStatus } from './WhatsAppCoexistenceCard';
import { LanguageContext } from '../../../../contexts/LanguageContext';
import en from '../../../../i18n/app/en.json';

const tc = en.agentEditor.channels.coexistence;
const noop = () => undefined;
const esc = (s: string) => s.replace(/'/g, '&#x27;').replace(/"/g, '&quot;');
const wrap = (node: React.ReactNode) =>
  renderToStaticMarkup(<LanguageContext.Provider value={{ language: 'en', setLanguage: noop, isLanguageResolved: true }}>{node}</LanguageContext.Provider>);
const view = (status: CoexistenceStatus | null, readOnly = false) =>
  wrap(<CoexistenceView status={status} loadFailed={false} readOnly={readOnly} connecting={false} step={null} onRetry={noop} onConnect={noop} />);

test('sin la variable de configuración (o sin app de Facebook) la tarjeta no se muestra', () => {
  assert.equal(wrap(<WhatsAppCoexistenceCard agentId="a" readOnly={false} onConnectionChange={noop} notify={noop} />), '');
  process.env['NEXT_PUBLIC_FACEBOOK_CONFIG_ID_COEXISTENCE'] = '123';
  // FACEBOOK_APP_ID vacío en la prueba: sigue sin mostrarse
  assert.equal(wrap(<WhatsAppCoexistenceCard agentId="a" readOnly={false} onConnectionChange={noop} notify={noop} />), '');
  delete process.env['NEXT_PUBLIC_FACEBOOK_CONFIG_ID_COEXISTENCE'];
});

test('no conectado: qué es, requisitos, aviso y botón', () => {
  const html = view({ connected: false, phoneNumberId: null, connectionMode: null });
  assert.ok(html.includes('id="channel-whatsapp-coexistence"'));
  for (const k of ['description', 'reqVersion', 'reqNotOnApi', 'reqHistory', 'handoffNotice', 'connect'] as const) assert.ok(html.includes(esc(tc[k])), k);
  assert.ok(!html.includes('role="switch"'));
  assert.ok(!view({ connected: false, phoneNumberId: null }, true).includes(tc.connect));
});

test('conectado por coexistencia: número, marca y nota, sin botón', () => {
  const html = view({ connected: true, phoneNumberId: '111', displayPhone: '+57 300 000 0000', verifiedName: 'Tienda', connectionMode: 'coexistence' });
  assert.ok(html.includes('+57 300 000 0000 · Tienda'));
  assert.ok(html.includes(tc.active));
  assert.ok(html.includes(esc(tc.connectedNote)));
  assert.ok(html.includes(en.agentEditor.channels.state.connected));
  assert.ok(!html.includes(tc.connect));
});

test('conectado por la API: solo la nota, sin botón', () => {
  const html = view({ connected: true, phoneNumberId: '111', connectionMode: 'cloud_api' });
  assert.ok(html.includes(esc(tc.cloudApiNote)));
  assert.ok(!html.includes(tc.connect));
  assert.ok(!html.includes(tc.active));
});
