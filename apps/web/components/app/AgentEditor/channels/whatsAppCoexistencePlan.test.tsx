import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CoexistenceView, type CoexistenceStatus } from './WhatsAppCoexistenceCard';
import { LanguageContext } from '../../../../contexts/LanguageContext';
import es from '../../../../i18n/app/es.json';
import en from '../../../../i18n/app/en.json';

// web-100: la coexistencia es de Pro y Enterprise
const tc = en.agentEditor.channels.coexistence;
const noop = () => undefined;
const esc = (s: string) => s.replace(/'/g, '&#x27;').replace(/"/g, '&quot;');
const view = (status: CoexistenceStatus) =>
  renderToStaticMarkup(
    <LanguageContext.Provider value={{ language: 'en', setLanguage: noop, isLanguageResolved: true }}>
      <CoexistenceView status={status} loadFailed={false} readOnly={false} connecting={false} step={null} onRetry={noop} onConnect={noop} onRetrySync={noop} onHumanIdleChange={noop} />
    </LanguageContext.Provider>,
  );
const BILLING = 'href="/dashboard/billing"';
const down = { reason: 'x', initiatedBy: null, event: 'PARTNER_REMOVED', at: null };

test('Solo y Starter sin coexistencia: candado, descripción y Plan y facturación, sin conectar', () => {
  for (const s of [
    { connected: false, phoneNumberId: null, connectionMode: null, coexistenceAvailable: false },
    { connected: true, phoneNumberId: '1', connectionMode: 'cloud_api', coexistenceAvailable: false },
  ] as CoexistenceStatus[]) {
    const html = view(s);
    assert.ok(html.includes(esc(tc.description)));
    assert.ok(html.includes(tc.lockedPlan));
    assert.ok(html.includes(BILLING) && html.includes(tc.upgrade));
    assert.ok(!html.includes('<button'), 'sin botones');
    // Con la API conectada no se invita a desconectarla para usar algo que el plan no trae
    assert.ok(!html.includes(esc(tc.cloudApiNote)));
  }
});

test('Pro (o una API anterior sin el campo): normal, sin candado', () => {
  for (const coexistenceAvailable of [true, undefined]) {
    const html = view({ connected: false, phoneNumberId: null, connectionMode: null, coexistenceAvailable });
    assert.ok(html.includes(tc.connect));
    assert.ok(!html.includes(tc.lockedPlan) && !html.includes(BILLING));
  }
});

test('bajó de plan y sigue conectado: aviso, tiempo de espera y sin reintentar la importación', () => {
  const status: CoexistenceStatus = {
    connected: true, phoneNumberId: '1', displayPhone: '+57 300', connectionMode: 'coexistence', humanIdleMinutes: 10,
    coexistenceSync: { contacts: { status: 'completed' }, history: { status: 'failed' }, canRetry: true },
  };
  const html = view({ ...status, coexistenceAvailable: false });
  assert.ok(html.includes(esc(tc.planLost.connected)) && html.includes(BILLING));
  assert.ok(html.includes(tc.active) && html.includes('+57 300') && html.includes('<select'));
  assert.ok(!html.includes(tc.sync.retry) && !html.includes(tc.connect));
  const pro = view({ ...status, coexistenceAvailable: true });
  assert.ok(pro.includes(tc.sync.retry) && !pro.includes(esc(tc.planLost.connected)));
});

test('bajó de plan y el número se cayó: dice por qué y no ofrece reconectar', () => {
  const s: CoexistenceStatus = { connected: false, phoneNumberId: '1', connectionMode: null, coexistenceDisconnection: down };
  const html = view({ ...s, coexistenceAvailable: false });
  assert.ok(html.includes(tc.disconnected.title) && html.includes(esc(tc.planLost.disconnected)) && html.includes(BILLING));
  assert.ok(!html.includes(tc.disconnected.reconnect) && !html.includes(tc.lockedPlan));
  assert.ok(view({ ...s, coexistenceAvailable: true }).includes(tc.disconnected.reconnect));
});

test('textos de plan en es', () => {
  const e = es.agentEditor.channels.coexistence;
  assert.equal(e.lockedPlan, 'Disponible en Pro y Enterprise.');
  assert.equal(e.planLost.connected, 'Tu plan ya no incluye coexistencia: el número sigue conectado; para volver a conectarlo necesitas Pro o Enterprise.');
});
