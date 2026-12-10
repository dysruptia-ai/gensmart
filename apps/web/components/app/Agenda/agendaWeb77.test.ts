/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/** web-77 (punto 9): para quién es cada cita en la Agenda, la ficha del contacto y la Bandeja. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  appointmentContactHref,
  appointmentContactLabel,
  appointmentCreateBody,
  contactChoiceLabel,
  contactSearchPath,
} from './agendaFormat';

const base = {
  calendarId: 'cal-1',
  title: '  Llamada  ',
  description: '',
  startTime: '2026-12-11T15:00:00.000Z',
  endTime: '2026-12-11T15:30:00.000Z',
};

test('cita manual sin contacto: no manda contacto, agente ni conversación', () => {
  assert.deepEqual(appointmentCreateBody(base), {
    calendarId: 'cal-1',
    title: 'Llamada',
    description: null,
    startTime: base.startTime,
    endTime: base.endTime,
  });
});

test('cita manual con contacto y agente (y la conversación de la Bandeja)', () => {
  const body = appointmentCreateBody({ ...base, description: 'x', contactId: 'ct-1', agentId: 'ag-1', conversationId: 'cv-1' });
  assert.equal(body['contactId'], 'ct-1');
  assert.equal(body['agentId'], 'ag-1');
  assert.equal(body['conversationId'], 'cv-1');
  assert.equal(body['description'], 'x');
});

test('contacto de la cita: nombre, si no el teléfono, y enlace a su ficha', () => {
  assert.equal(appointmentContactLabel({ contact_name: 'Laura', contact_phone: '+57300' }), 'Laura');
  assert.equal(appointmentContactLabel({ contact_name: ' ', contact_phone: '+57300' }), '+57300');
  assert.equal(appointmentContactLabel({ contact_name: null, contact_phone: null }), null);
  assert.equal(appointmentContactHref({ contact_id: 'abc' }), '/dashboard/contacts/abc');
  assert.equal(appointmentContactHref({ contact_id: null }), null);
});

test('selector de contacto: búsqueda por nombre o teléfono desde 2 caracteres', () => {
  assert.equal(contactSearchPath('a'), null);
  assert.equal(contactSearchPath('  '), null);
  assert.equal(contactSearchPath(' 300 '), '/api/contacts?search=300&page=1&limit=8');
  assert.equal(contactChoiceLabel({ id: '1', name: 'Ana', phone: '+57' }), 'Ana · +57');
  assert.equal(contactChoiceLabel({ id: '1', name: null, phone: '+57' }), '+57');
});

test('"Agendar cita" está en la ficha del contacto y en la Bandeja, con el contacto ya elegido', () => {
  const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
  const detail = read('Contacts/ContactDetailScreen.tsx');
  assert.match(detail, /<ScheduleAppointmentButton[\s\S]*?contact: \{ id: contact\.id/);
  const panel = read('Inbox/ContactPanel.tsx');
  assert.match(panel, /<ScheduleAppointmentButton[\s\S]*?agentId: c\.agentId, conversationId: c\.id/);
  const dialog = read('Agenda/AppointmentDialog.tsx');
  assert.match(dialog, /<ContactPicker /, 'Nueva cita tiene selector de contacto');
  assert.match(dialog, /agentOptional/, 'y de agente');
  // No se crean contactos desde la Agenda: el selector solo busca
  const picker = read('Agenda/ContactPicker.tsx');
  assert.ok(!/api\.post/.test(picker));
});
