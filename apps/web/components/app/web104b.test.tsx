/**
 * web-104b en la web: la hora que pidió el cliente fuera de la ventana (Bandeja, métricas, Admin) y el aviso al
 * cancelar una cita en horario silencioso. Render estático (patrón de web104.test.tsx).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LanguageContext } from '../../contexts/LanguageContext';
import en from '../../i18n/app/en.json';
import es from '../../i18n/app/es.json';
import { cancelledKey } from './Agenda/agendaFormat';
import { metricsList } from './AgentEditor/proactiveFormat';

const wrap = (node: React.ReactNode, language: 'en' | 'es' = 'es') =>
  renderToStaticMarkup(<LanguageContext.Provider value={{ language, setLanguage: () => undefined, isLanguageResolved: true }}>{node}</LanguageContext.Provider>);

test('Bandeja: marca con la hora que pidió', async () => {
  const Notice = (await import('./Inbox/ProactiveRequestedNotice')).default;
  const html = wrap(<Notice at="2026-12-28T15:00:00Z" />);
  assert.match(html, /Pidió que le escribieran el .+\. El seguimiento no puede enviarlo: escríbele tú\./);
  assert.ok(!wrap(<Notice at="2026-12-28T15:00:00Z" />, 'en').includes('inbox.proactive'));
});

test('métricas y Admin: "Pidió una hora fuera de la ventana"', () => {
  const m = { sent: 1, replied: 0, skippedByAi: 0, optedOut: 0 };
  assert.deepEqual(metricsList({ ...m, requestedOutside: 2 }).find((x) => x.key === 'requestedOutside'), { key: 'requestedOutside', value: 2 });
  assert.ok(!metricsList(m).some((x) => x.key === 'requestedOutside'), 'una API anterior no la manda');
  assert.equal(es.agentEditor.proactive.metrics.requestedOutside, 'Pidió una hora fuera de la ventana');
  assert.equal(es.admin.proactive.skip.requested, 'Pidió una hora fuera de la ventana');
  assert.ok(en.admin.proactive.skip.requested && en.agentEditor.proactive.rules.requested_time_outside_window);
});

test('Agenda: cancelada en horario silencioso', () => {
  assert.equal(cancelledKey({ status: 'scheduled' }), 'cancelledScheduled');
  assert.match(es.agenda.appointment.cancelledScheduled, /al terminar el horario silencioso/);
  assert.ok(en.agenda.appointment.cancelledScheduled);
});
