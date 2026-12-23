/**
 * web-105 en la web: "Qué se agenda en este calendario", el servicio en el detalle de la cita y en "Lo que hizo
 * el agente". Render estático (patrón de web104.test.tsx).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LanguageContext } from '../../contexts/LanguageContext';
import en from '../../i18n/app/en.json';
import es from '../../i18n/app/es.json';
import { translate } from '../../lib/translate';
import type { AgendaAppointment } from './Agenda/agendaFormat';
import { SERVICE_LABEL_MAX, calendarBody, calendarFormFrom, newCalendarForm } from './Calendars/calendarForm';
import { agentSteps } from './Inbox/agentSteps';

const wrap = (node: React.ReactNode, language: 'en' | 'es' = 'es') =>
  renderToStaticMarkup(<LanguageContext.Provider value={{ language, setLanguage: () => undefined, isLanguageResolved: true }}>{node}</LanguageContext.Provider>);

test('calendario: "Qué se agenda" se lee, se guarda recortado y vacío lo quita', () => {
  assert.equal(calendarBody(newCalendarForm())['serviceLabel'], null);
  const form = calendarFormFrom({ id: 'c', name: 'Uno', service_label: 'valoración' });
  assert.equal(form.serviceLabel, 'valoración');
  assert.equal(calendarBody({ ...form, serviceLabel: '  asesoría ' })['serviceLabel'], 'asesoría');
  assert.equal(calendarBody({ ...form, serviceLabel: '  ' })['serviceLabel'], null);
  assert.equal(calendarFormFrom({ id: 'c', name: 'Uno' }).serviceLabel, '');
  const place = calendarFormFrom({ id: 'c', name: 'Uno', location: 'Calle 80 #12-34' });
  assert.deepEqual([place.location, calendarBody(place)['location'], calendarBody({ ...place, location: ' ' })['location']], ['Calle 80 #12-34', 'Calle 80 #12-34', null]);
});

test('el formulario muestra el campo con su ayuda, ES y EN', async () => {
  const Dialog = (await import('./Calendars/CalendarFormDialog')).default;
  for (const [language, dict] of [['es', es], ['en', en]] as const) {
    const s = dict.agentEditor.tools.scheduling;
    const html = wrap(<Dialog editing={{ id: 'c', name: 'Uno', service_label: 'valoración' }} createLabel="x" onClose={() => undefined} onSaved={() => undefined} />, language);
    assert.ok(html.includes(s.serviceLabel) && html.includes(s.serviceLabelHint), language);
    assert.ok(html.includes(s.location) && html.includes(s.locationHint), language);
    assert.ok(html.includes('value="valoración"') && html.toLowerCase().includes(`maxlength="${SERVICE_LABEL_MAX}"`));
  }
});

test('Agenda: el servicio sale en el detalle solo si la cita lo tiene', async () => {
  const Facts = (await import('./Agenda/AppointmentFacts')).default;
  const appt: AgendaAppointment = {
    id: 'x', calendar_id: 'c', title: 'Valoración — Laura', start_time: '2026-12-28T15:00:00Z', end_time: '2026-12-28T15:30:00Z', status: 'scheduled', calendar_timezone: 'America/Bogota',
  };
  const view = (a: AgendaAppointment, language: 'en' | 'es' = 'es') => wrap(<Facts appointment={a} />, language);
  assert.match(view({ ...appt, service: 'valoración' }), /<dt>Servicio<\/dt><dd>valoración<\/dd>/);
  assert.match(view({ ...appt, service: 'valoración' }, 'en'), /<dt>Service<\/dt>/);
  assert.ok(!view(appt).includes('<dt>Servicio</dt>'));
});

test('"Lo que hizo el agente": el servicio de la cita, sin los demás datos', () => {
  const t = (key: string, values?: Record<string, string | number>) => translate({ current: es as Record<string, unknown>, fallback: en as Record<string, unknown> }, 'es', key, values);
  assert.deepEqual(agentSteps(['book_appointment({"date":"2026-12-28","name":"Laura","phone":"300","service":" valoración "})'], t), ['Agendó una cita: valoración']);
  assert.deepEqual(agentSteps(['book_appointment({"service":7})', 'book_appointment({"service":" "})'], t), ['Agendó una cita', 'Agendó una cita']);
});

test('cancelar pide confirmación: con el aviso al cliente solo si se le va a escribir', async () => {
  const Dialog = (await import('./Agenda/CancelAppointmentDialog')).default;
  const view = (name: string | null, willOffer: boolean, language: 'en' | 'es' = 'es') =>
    wrap(<Dialog name={name} willOffer={willOffer} busy={false} error={null} onConfirm={() => undefined} onBack={() => undefined} />, language).replace(/&#x27;/g, "'");
  const full = view('Laura', true);
  for (const text of ['¿Cancelar la cita de Laura?', 'Le escribiremos para ofrecerle otro horario.', 'Cancelar cita', 'Volver']) assert.ok(full.includes(text), text);
  assert.ok(!view('Laura', false).includes('Le escribiremos'));
  assert.ok(view(null, false).includes('¿Cancelar la cita?'));
  const english = view('Laura', true, 'en');
  assert.ok(english.includes("Cancel Laura's appointment?") && english.includes('We will message them') && !english.includes('agenda.'));
});

test('AppointmentDialog: ni el botón ni el estado "Cancelada" cancelan sin preguntar', () => {
  const code = readFileSync(join(__dirname, 'Agenda', 'AppointmentDialog.tsx'), 'utf8');
  assert.equal(code.match(/cancelAppointment\(\)/g)?.length, 2, 'la función y la confirmación');
  assert.match(code, /status === 'cancelled' && appointment\.status !== 'cancelled' && !confirmed/);
  assert.match(code, /onClick=\{\(\) => void save\(\)\}/);
});
