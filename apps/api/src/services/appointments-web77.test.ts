/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-77 (punto 9): cada cita dice para quién es. Sin base de datos: columnas del CSV, descripción del
 * .ics, que la herramienta de agendar guarde contacto, conversación y agente, y la migración 101.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appointmentsToCsv, appointmentsToIcs, type ExportAppointment } from './appointment-export.service';

function row(patch: Partial<ExportAppointment> = {}): ExportAppointment {
  return {
    id: 'a1',
    title: 'Appointment — Laura',
    description: 'Quiere cotizar',
    start_time: '2026-12-11T15:00:00.000Z',
    end_time: '2026-12-11T15:30:00.000Z',
    status: 'scheduled',
    updated_at: null,
    contact_name: 'Laura Gómez',
    contact_phone: '+573001234567',
    contact_email: 'laura@example.com',
    calendar_name: 'Citas',
    calendar_timezone: 'America/Bogota',
    agent_name: 'Ventas',
    ...patch,
  };
}

function cells(csv: string): string[][] {
  return csv
    .replace(/^﻿/, '')
    .trim()
    .split('\r\n')
    .map((l) => l.slice(1, -1).split('","'));
}

test('CSV: nombre, teléfono y correo del contacto y el agente en columnas propias (es y en)', () => {
  const es = cells(appointmentsToCsv([row(), row({ contact_name: null, contact_phone: null, contact_email: null, agent_name: null })], 'es'));
  assert.deepEqual(es[0]!.slice(4, 9), ['Contacto', 'Teléfono', 'Correo', 'Calendario', 'Agente']);
  assert.deepEqual(es[1]!.slice(4, 9), ['Laura Gómez', '+573001234567', 'laura@example.com', 'Citas', 'Ventas']);
  // Cita manual sin contacto ni agente: celdas vacías, no se inventa nada
  assert.deepEqual(es[2]!.slice(4, 9), ['', '', '', 'Citas', '']);
  const en = cells(appointmentsToCsv([row()], 'en'));
  assert.deepEqual(en[0]!.slice(4, 9), ['Contact', 'Phone', 'Email', 'Calendar', 'Agent']);
});

test('.ics: nombre y teléfono del contacto (y el agente) en la descripción del evento', () => {
  const ics = appointmentsToIcs([row()], 'es', new Date('2026-12-10T00:00:00Z')).replace(/\r\n /g, '');
  const desc = ics.split('\r\n').find((l) => l.startsWith('DESCRIPTION:'))!;
  assert.ok(desc.includes('Contacto: Laura Gómez'));
  assert.ok(desc.includes('Teléfono: +573001234567'));
  assert.ok(desc.includes('Correo: laura@example.com'));
  assert.ok(desc.includes('Agente: Ventas'));
});

test('la herramienta de agendar guarda contacto, conversación y agente', () => {
  // web-105: la reserva vive en un servicio común para el worker y la vista previa
  const src = readFileSync(join(__dirname, 'appointment-booking.service.ts'), 'utf8');
  assert.match(src, /SELECT contact_id, agent_id FROM conversations WHERE id = \$1 AND organization_id = \$2/);
  assert.match(src, /createAppointment\(organizationId, \{\s*calendarId,\s*contactId: conversation\?\.contact_id \?\? null,\s*conversationId,\s*agentId,/);
});

test('servicio: inserta agent_id y la Agenda y la exportación muestran el agente de la cita (o el del calendario)', () => {
  const svc = readFileSync(join(__dirname, 'appointment.service.ts'), 'utf8');
  assert.match(svc, /start_time, end_time, status, agent_id, service\)/);
  assert.equal(svc.match(/LEFT JOIN agents ag ON ag\.id = COALESCE\(a\.agent_id, cal\.agent_id\)/g)?.length, 2);
  assert.match(svc, /c\.email AS contact_email/);
  const exp = readFileSync(join(__dirname, 'appointment-export.service.ts'), 'utf8');
  assert.match(exp, /LEFT JOIN agents ag ON ag\.id = COALESCE\(a\.agent_id, cal\.agent_id\)/);
  assert.match(exp, /c\.email AS contact_email/);
});

test('migración 101: agrega agent_id y rellena solo desde la conversación de la misma organización', () => {
  const sql = readFileSync(join(__dirname, '..', 'db', 'migrations', '101_appointments-contact-agent.sql'), 'utf8');
  const up = sql.slice(0, sql.indexOf('-- Down Migration'));
  assert.match(up, /ADD COLUMN IF NOT EXISTS agent_id UUID/);
  assert.match(up, /REFERENCES agents\(id\) ON DELETE SET NULL/);
  assert.match(up, /SET contact_id = conv\.contact_id[\s\S]*?a\.contact_id IS NULL[\s\S]*?conv\.organization_id = a\.organization_id/);
  assert.match(up, /SET agent_id = conv\.agent_id[\s\S]*?a\.agent_id IS NULL/);
  assert.ok(!/DELETE FROM/i.test(up));
});
