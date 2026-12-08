import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  appointmentTime,
  appointmentUpdateBody,
  appointmentsPath,
  daysSummary,
  defaultDay,
  exportPath,
  groupByDay,
  monthFetchRange,
  monthTitle,
  monthWeeks,
  slotLabel,
  wallClockToUtc,
  zonesOf,
  type AgendaAppointment,
} from './agendaFormat';

const appt = (patch: Partial<AgendaAppointment>): AgendaAppointment => ({
  id: 'a',
  calendar_id: 'c',
  title: 'Visita',
  description: 'Traer muestras',
  start_time: '2026-11-28T16:30:00.000Z',
  end_time: '2026-11-28T17:00:00.000Z',
  status: 'scheduled',
  calendar_timezone: 'America/Bogota',
  ...patch,
});

test('mes: 6 semanas, lunes primero (noviembre de 2026 empieza en domingo)', () => {
  const weeks = monthWeeks(2026, 10);
  assert.equal(weeks.length, 6);
  assert.ok(weeks.every((w) => w.length === 7));
  assert.deepEqual(weeks[0]!.map((c) => c.day), [26, 27, 28, 29, 30, 31, 1]);
  assert.deepEqual(weeks[0]![6], { day: 1, inMonth: true });
  assert.equal(weeks.flat().filter((c) => c.inMonth).length, 30);
});

test('citas por día en la zona de su calendario', () => {
  const late = appt({ id: 'late', start_time: '2026-12-01T03:00:00.000Z', end_time: '2026-12-01T03:30:00.000Z' }); // 30 nov 22:00 en Bogotá
  const utc = appt({ id: 'utc', start_time: '2026-12-01T03:00:00.000Z', calendar_timezone: 'UTC' }); // 1 dic
  const early = appt({ id: 'early', start_time: '2026-11-28T14:00:00.000Z' });
  const map = groupByDay([appt({}), late, utc, early], 2026, 10);
  assert.deepEqual(map.get(28)!.map((a) => a.id), ['early', 'a'], 'ordenadas por hora');
  assert.deepEqual(map.get(30)!.map((a) => a.id), ['late']);
  assert.equal([...map.values()].flat().length, 3, 'la de diciembre (UTC) no entra');
  assert.equal(groupByDay([utc], 2026, 11).get(1)!.length, 1);
});

test('el rango que se pide cubre el mes en cualquier zona', () => {
  const r = monthFetchRange(2026, 10);
  assert.equal(r.from, '2026-10-31T00:00:00.000Z');
  assert.equal(r.to, '2026-12-02T00:00:00.000Z');
  assert.equal(
    appointmentsPath(2026, 10, { calendarId: 'cal', status: 'scheduled' }),
    '/api/appointments?from_date=2026-10-31T00%3A00%3A00.000Z&to_date=2026-12-02T00%3A00%3A00.000Z&calendar_id=cal&status=scheduled'
  );
});

test('exportar: el mes que se ve con sus filtros', () => {
  assert.equal(exportPath('csv', 2026, 10, { calendarId: null, status: null }, 'es'), '/api/appointments/export?format=csv&month=2026-11&lang=es');
  assert.equal(
    exportPath('ics', 2026, 0, { calendarId: 'cal', status: 'cancelled' }, 'en'),
    '/api/appointments/export?format=ics&month=2026-01&lang=en&calendar_id=cal&status=cancelled'
  );
});

test('editar una cita manda solo lo que cambió (la descripción no se pierde)', () => {
  const a = appt({});
  assert.deepEqual(appointmentUpdateBody(a, { title: 'Visita', description: 'Traer muestras', status: 'completed' }), { status: 'completed' });
  assert.equal(appointmentUpdateBody(a, { title: 'Visita', description: 'Traer muestras', status: 'scheduled' }), null);
  assert.deepEqual(appointmentUpdateBody(a, { title: ' Visita 2 ', description: '', status: 'scheduled' }), { title: 'Visita 2', description: null });
  assert.deepEqual(appointmentUpdateBody(appt({ description: null }), { title: 'Visita', description: 'Nueva', status: 'scheduled' }), { description: 'Nueva' });
  assert.equal(appointmentUpdateBody(appt({ description: null }), { title: 'Visita', description: '', status: 'scheduled' }), null);
});

test('horas en la zona del calendario y al agendar', () => {
  assert.equal(appointmentTime(appt({}), 'en'), '11:30 AM');
  assert.equal(slotLabel('14:30', 'en'), '2:30 PM');
  assert.equal(wallClockToUtc('2026-11-28', '11:30', 'America/Bogota'), '2026-11-28T16:30:00.000Z');
  assert.equal(wallClockToUtc('2026-07-01', '09:00', 'Europe/Madrid'), '2026-07-01T07:00:00.000Z', 'con horario de verano');
  assert.equal(monthTitle(2026, 10, 'es'), 'Noviembre de 2026');
});

test('zonas, días del calendario y día por defecto', () => {
  assert.deepEqual(zonesOf([appt({}), appt({ calendar_timezone: null })]), ['Bogota', 'UTC']);
  assert.deepEqual(zonesOf([{ timezone: 'America/Bogota' }, { timezone: 'America/Bogota' }]), ['Bogota']);
  const n = (d: number) => ['', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'][d]!;
  assert.equal(daysSummary([1, 2, 3, 4, 5], n), 'Lun–Vie');
  assert.equal(daysSummary([5, 1, 3], n), 'Lun, Mié, Vie');
  assert.equal(daysSummary([1, 2, 6, 7], n), 'Lun, Mar, Sáb, Dom');
  assert.equal(daysSummary([], n), '');
  assert.equal(defaultDay(2026, 11, new Date(2026, 11, 2)), 2);
  assert.equal(defaultDay(2026, 10, new Date(2026, 11, 2)), null);
});
