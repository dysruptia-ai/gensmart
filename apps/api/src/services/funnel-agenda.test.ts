/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * Embudo y Agenda (web-56). Los formatos (CSV, .ics, cursor) corren siempre; con FUNNEL_AGENDA_DB_TEST=1:
 * el embudo por páginas (sin romper la respuesta de siempre), exportar el mes con filtros, la descripción
 * de la cita al cambiar solo el estado y la lista de calendarios. Cada test crea sus organizaciones y borra
 * solo esas filas. Sin llamadas al modelo.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  appointmentsToCsv,
  appointmentsToIcs,
  foldIcsLine,
  icsText,
  isExportMonth,
  wallClock,
  type ExportAppointment,
} from './appointment-export.service';
import { encodeFunnelCursor, parseFunnelCursor, parseFunnelLimit } from './funnel.service';

const dbEnabled = process.env['FUNNEL_AGENDA_DB_TEST'] === '1';

const TRICKY = 'Boda, Ana; "VIP"\nsegunda línea';

function row(patch: Partial<ExportAppointment> = {}): ExportAppointment {
  return {
    id: '11111111-2222-4333-8444-555555555555',
    title: TRICKY,
    description: 'Traer muestras; rosas, eucalipto',
    start_time: '2026-11-28T16:30:00.000Z',
    end_time: '2026-11-28T17:15:00.000Z',
    status: 'scheduled',
    updated_at: '2026-11-20T10:00:00.000Z',
    contact_name: 'Laura Gómez',
    contact_phone: '+573001234567',
    calendar_name: 'Eventos',
    calendar_timezone: 'America/Bogota',
    agent_name: 'Ventas',
    ...patch,
  };
}

/** Separa un CSV con comillas (RFC 4180) en filas y celdas. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let cell = '';
  let rowCells: string[] = [];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      rowCells.push(cell);
      cell = '';
    } else if (ch === '\r') continue;
    else if (ch === '\n') {
      rowCells.push(cell);
      rows.push(rowCells);
      rowCells = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || rowCells.length) rows.push([...rowCells, cell]);
  return rows;
}

/** Desdobla las líneas plegadas de un .ics. */
function unfold(ics: string): string[] {
  return ics.replace(/\r\n /g, '').split('\r\n').filter(Boolean);
}

test('CSV: BOM, cabecera, hora en la zona del calendario y un título con comas, punto y coma y saltos', () => {
  const csv = appointmentsToCsv([row(), row({ id: 'x', status: 'cancelled', contact_name: null, title: '=HYPERLINK("x")' })], 'es');
  assert.ok(csv.startsWith('\uFEFF'), 'UTF-8 con BOM para Excel');
  const rows = parseCsv(csv.slice(1));
  assert.deepEqual(rows[0], ['Fecha', 'Hora', 'Duración (min)', 'Título', 'Contacto', 'Teléfono', 'Correo', 'Calendario', 'Agente', 'Estado', 'Zona horaria']);
  // 16:30 UTC = 11:30 en Bogotá
  assert.deepEqual(rows[1], ['2026-11-28', '11:30', '45', TRICKY, 'Laura Gómez', '+573001234567', '', 'Eventos', 'Ventas', 'Agendada', 'America/Bogota']);
  // sin nombre, el teléfono; una fórmula queda como texto
  assert.equal(rows[2]![4], '+573001234567');
  assert.equal(rows[2]![3], `'=HYPERLINK("x")`);
  assert.equal(rows[2]![9], 'Cancelada');
  assert.equal(rows.length, 3);
  assert.equal(parseCsv(appointmentsToCsv([row()], 'en').slice(1))[0]![0], 'Date');
});

test('.ics: un VEVENT por cita, UID estable, UTC, STATUS y texto escapado (RFC 5545)', () => {
  const now = new Date('2026-12-02T12:00:00Z');
  const ics = appointmentsToIcs([row(), row({ id: 'abc', status: 'cancelled' }), row({ id: 'def', status: 'completed' })], 'es', now);
  assert.ok(ics.endsWith('\r\n'));
  assert.ok(!/[^\r]\n/.test(ics), 'solo CRLF');
  for (const raw of ics.split('\r\n')) assert.ok(Buffer.byteLength(raw, 'utf8') <= 75, `línea de más de 75 octetos: ${raw}`);
  const lines = unfold(ics);
  assert.equal(lines[0], 'BEGIN:VCALENDAR');
  assert.equal(lines.filter((l) => l === 'BEGIN:VEVENT').length, 3);
  assert.ok(lines.includes('UID:11111111-2222-4333-8444-555555555555@gensmart.co'));
  assert.ok(lines.includes('DTSTART:20261128T163000Z'));
  assert.ok(lines.includes('DTEND:20261128T171500Z'));
  assert.ok(lines.includes('DTSTAMP:20261202T120000Z'));
  assert.ok(lines.includes('SUMMARY:Boda\\, Ana\\; "VIP"\\nsegunda línea'));
  assert.ok(lines.some((l) => l.startsWith('DESCRIPTION:Traer muestras\\; rosas\\, eucalipto\\nContacto: Laura Gómez')));
  assert.deepEqual(
    lines.filter((l) => l.startsWith('STATUS:')),
    ['STATUS:CONFIRMED', 'STATUS:CANCELLED', 'STATUS:CONFIRMED']
  );
  // el mismo id da el mismo UID en otra exportación
  const again = unfold(appointmentsToIcs([row()], 'en', new Date()));
  assert.ok(again.includes('UID:11111111-2222-4333-8444-555555555555@gensmart.co'));
  assert.equal(lines[lines.length - 1], 'END:VCALENDAR');
});

test('.ics: escapado y plegado sin partir caracteres', () => {
  assert.equal(icsText('a\\b;c,d\r\ne'), 'a\\\\b\\;c\\,d\\ne');
  const long = 'SUMMARY:' + 'ñ'.repeat(80);
  const folded = foldIcsLine(long);
  for (const part of folded.split('\r\n')) assert.ok(Buffer.byteLength(part, 'utf8') <= 75);
  assert.equal(folded.replace(/\r\n /g, ''), long);
});

test('wallClock y mes de exportación', () => {
  assert.deepEqual(wallClock('2026-12-01T03:00:00Z', 'America/Bogota'), { date: '2026-11-30', time: '22:00' });
  assert.deepEqual(wallClock('2026-12-01T03:00:00Z', 'Zona/Inventada'), { date: '2026-12-01', time: '03:00' });
  assert.ok(isExportMonth('2026-11'));
  assert.ok(!isExportMonth('2026-13'));
  assert.ok(!isExportMonth('2026-1'));
  assert.ok(!isExportMonth(undefined));
});

test('cursor y límite del embudo', () => {
  const id = '7d1c9a8e-0000-4000-8000-000000000000';
  assert.deepEqual(parseFunnelCursor(encodeFunnelCursor('1764000000123456', id)), { micros: '1764000000123456', id });
  assert.equal(parseFunnelCursor('x_y'), null);
  assert.equal(parseFunnelCursor("1_'; DROP"), null);
  assert.equal(parseFunnelLimit('20'), 20);
  assert.equal(parseFunnelLimit('0'), null);
  assert.equal(parseFunnelLimit('101'), null);
  assert.equal(parseFunnelLimit('abc'), null);
});

test('embudo por páginas, exportar, descripción de la cita y calendarios (base de datos)', { skip: !dbEnabled }, async () => {
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const fx = await startInboxFixture('web56');
  try {
    const org = await fx.makeOrg('pro');
    const other = await fx.makeOrg('pro');
    const owner = await fx.makeUser(org, 'Owner', 'owner');
    const outsider = await fx.makeUser(other, 'Otro', 'owner');
    const agent = await fx.makeAgent(org, 'Ventas');
    const agent2 = await fx.makeAgent(org, 'Soporte');

    // 25 leads (mismo instante para 5 de ellos: el id desempata), 3 oportunidades, 1 cliente del otro agente
    const same = new Date(Date.now() - 3600_000).toISOString();
    for (let i = 0; i < 25; i++) {
      await fx.query(
        `INSERT INTO contacts (organization_id, agent_id, name, funnel_stage, created_at) VALUES ($1, $2, $3, 'lead', $4::timestamptz)`,
        [org, agent, `Lead ${i}`, i < 5 ? same : new Date(Date.now() - i * 60_000).toISOString()]
      );
    }
    for (let i = 0; i < 3; i++) {
      await fx.query(`INSERT INTO contacts (organization_id, agent_id, name, funnel_stage) VALUES ($1, $2, $3, 'opportunity')`, [org, agent, `Opp ${i}`]);
    }
    await fx.query(`INSERT INTO contacts (organization_id, agent_id, name, funnel_stage) VALUES ($1, $2, 'Cliente', 'customer')`, [org, agent2]);
    await fx.query(`INSERT INTO contacts (organization_id, name, funnel_stage) VALUES ($1, 'Ajeno', 'lead')`, [other]);

    // ── sin limit: la respuesta de siempre ──
    const all = await fx.call(owner.token, 'GET', '/funnel');
    assert.equal(all.status, 200);
    const allStages = all.json['stages'] as Array<{ id: string; count: number; contacts: unknown[]; nextCursor?: unknown }>;
    assert.equal(all.json['total'], 29);
    assert.deepEqual(allStages.map((s) => [s.id, s.count, s.contacts.length]), [['lead', 25, 25], ['opportunity', 3, 3], ['customer', 1, 1]]);
    assert.equal(allStages[0]!.nextCursor, undefined, 'sin campos nuevos');

    // ── con limit: primera página por etapa ──
    const p1 = await fx.call(owner.token, 'GET', '/funnel?limit=10');
    const s1 = p1.json['stages'] as Array<{ id: string; count: number; contacts: Array<{ id: string; name: string }>; nextCursor: string | null }>;
    assert.deepEqual(s1.map((s) => [s.id, s.count, s.contacts.length]), [['lead', 25, 10], ['opportunity', 3, 3], ['customer', 1, 1]]);
    assert.equal(p1.json['total'], 29);
    assert.ok(s1[0]!.nextCursor);
    assert.equal(s1[1]!.nextCursor, null);

    // ── "Ver más" hasta el final, sin repetidos ni huecos ──
    const seen = new Set(s1[0]!.contacts.map((c) => c.id));
    let cursor: string | null = s1[0]!.nextCursor;
    let pages = 0;
    while (cursor) {
      const next = await fx.call(owner.token, 'GET', `/funnel?limit=10&stage=lead&cursor=${cursor}`);
      assert.equal(next.status, 200);
      const st = next.json['stages'] as Array<{ id: string; count: number; contacts: Array<{ id: string }>; nextCursor: string | null }>;
      assert.equal(st.length, 1);
      assert.equal(st[0]!.count, 25);
      for (const c of st[0]!.contacts) {
        assert.ok(!seen.has(c.id), 'sin repetidos');
        seen.add(c.id);
      }
      cursor = st[0]!.nextCursor;
      pages++;
    }
    assert.equal(seen.size, 25);
    assert.equal(pages, 2);

    // mover una tarjeta ya cargada no corre la página siguiente
    const moved = s1[0]!.contacts[0]!.id;
    const mv = await fx.call(owner.token, 'PUT', '/funnel/move', { contactId: moved, fromStage: 'lead', toStage: 'opportunity' });
    assert.equal(mv.status, 200);
    const after = await fx.call(owner.token, 'GET', `/funnel?limit=10&stage=lead&cursor=${s1[0]!.nextCursor}`);
    const afterIds = (after.json['stages'] as Array<{ contacts: Array<{ id: string }> }>)[0]!.contacts.map((c) => c.id);
    assert.equal(afterIds.length, 10);
    assert.ok(!afterIds.some((id) => s1[0]!.contacts.some((c) => c.id === id)));
    await fx.call(owner.token, 'PUT', '/funnel/move', { contactId: moved, fromStage: 'opportunity', toStage: 'lead' });

    // filtro por agente, aislamiento y validación
    const byAgent = await fx.call(owner.token, 'GET', `/funnel?limit=5&agentId=${agent2}`);
    assert.equal(byAgent.json['total'], 1);
    const theirs = await fx.call(outsider.token, 'GET', '/funnel?limit=5');
    assert.equal(theirs.json['total'], 1);
    assert.equal((await fx.call(owner.token, 'GET', '/funnel?limit=0')).status, 400);
    assert.equal((await fx.call(owner.token, 'GET', '/funnel?limit=5&stage=otra')).status, 400);
    assert.equal((await fx.call(owner.token, 'GET', '/funnel?limit=5&cursor=1_x')).status, 400);
    assert.equal((await fx.call(owner.token, 'GET', `/funnel?limit=5&cursor=${s1[0]!.nextCursor}`)).status, 400, 'el cursor va con su etapa');

    // ── calendarios: lista con agente y número de citas ──
    const cal = await fx.call(owner.token, 'POST', '/calendars', { name: 'Eventos', agentId: agent, timezone: 'America/Bogota' });
    assert.equal(cal.status, 201);
    const calId = (cal.json['calendar'] as { id: string }).id;
    const cal2 = await fx.call(owner.token, 'POST', '/calendars', { name: 'Taller', timezone: 'UTC' });
    const cal2Id = (cal2.json['calendar'] as { id: string }).id;
    const contactId = s1[1]!.contacts[0]!.id;

    const book = async (calendarId: string, start: string, minutes: number, title: string, status?: string) => {
      const end = new Date(new Date(start).getTime() + minutes * 60000).toISOString();
      const r = await fx.call(owner.token, 'POST', '/appointments', {
        calendarId,
        contactId,
        title,
        description: 'Traer muestras',
        startTime: start,
        endTime: end,
        ...(status ? { status } : {}),
      });
      assert.equal(r.status, 201, JSON.stringify(r.json));
      return (r.json['appointment'] as { id: string }).id;
    };
    const a1 = await book(calId, '2026-11-28T16:30:00.000Z', 45, TRICKY);
    // 1 dic 03:00 UTC = 30 nov 22:00 en Bogotá: es de noviembre en su calendario
    await book(calId, '2026-12-01T03:00:00.000Z', 30, 'Tarde en Bogotá');
    // 1 dic 03:00 UTC en un calendario UTC: es de diciembre
    await book(cal2Id, '2026-12-01T03:00:00.000Z', 30, 'Diciembre UTC');
    await book(cal2Id, '2026-11-10T15:00:00.000Z', 30, 'Cancelada', 'cancelled');

    const list = await fx.call(owner.token, 'GET', '/calendars');
    const cals = list.json['calendars'] as Array<{ id: string; agent_name: string | null; appointment_count: number; timezone: string }>;
    const eventos = cals.find((c) => c.id === calId)!;
    assert.equal(eventos.agent_name, 'Ventas');
    assert.equal(eventos.appointment_count, 2);
    assert.equal(eventos.timezone, 'America/Bogota');
    assert.equal(cals.find((c) => c.id === cal2Id)!.agent_name, null);

    // ── exportar ──
    const download = async (q: string, token = owner.token) => {
      const res = await fetch(`${fx.base}/appointments/export?${q}`, { headers: { Authorization: `Bearer ${token}` } });
      return { status: res.status, type: res.headers.get('content-type') ?? '', disposition: res.headers.get('content-disposition') ?? '', text: await res.text() };
    };
    const csv = await download('format=csv&month=2026-11&lang=es');
    assert.equal(csv.status, 200);
    assert.ok(csv.type.startsWith('text/csv'));
    assert.match(csv.disposition, /agenda-2026-11\.csv/);
    const csvRows = parseCsv(csv.text.replace(/^\uFEFF/, ''));
    assert.equal(csvRows.length, 4, 'cabecera + 3 citas de noviembre (en la zona de su calendario)');
    assert.deepEqual(csvRows.slice(1).map((r) => r[3]), ['Cancelada', TRICKY, 'Tarde en Bogotá']);
    assert.deepEqual(csvRows[3]!.slice(0, 2), ['2026-11-30', '22:00']);
    assert.ok(csvRows[2]![4]!.startsWith('Opp'));

    const filtered = await download(`format=csv&month=2026-11&calendar_id=${calId}&status=scheduled`);
    assert.equal(parseCsv(filtered.text.replace(/^\uFEFF/, '')).length, 3);
    const dec = await download('format=csv&month=2026-12');
    assert.deepEqual(parseCsv(dec.text.replace(/^\uFEFF/, '')).slice(1).map((r) => r[3]), ['Diciembre UTC']);

    const ics = await download('format=ics&month=2026-11&lang=es');
    assert.equal(ics.status, 200);
    assert.ok(ics.type.startsWith('text/calendar'));
    const icsLines = unfold(ics.text);
    assert.equal(icsLines.filter((l) => l === 'BEGIN:VEVENT').length, 3);
    assert.ok(icsLines.includes(`UID:${a1}@gensmart.co`));
    assert.ok(icsLines.includes('STATUS:CANCELLED'));

    assert.equal((await download('format=csv&month=2026-11', outsider.token)).text.replace(/^\uFEFF/, '').trim().split('\r\n').length, 1, 'otra organización: solo la cabecera');
    assert.equal((await download('format=pdf&month=2026-11')).status, 400);
    assert.equal((await download('format=csv&month=2026-13')).status, 400);
    assert.equal((await download('format=csv&month=2026-11&status=otra')).status, 400);

    // ── la descripción sobrevive a un cambio de estado (lo que manda ahora la Agenda) ──
    const listed = await fx.call(owner.token, 'GET', '/appointments?from_date=2026-11-01T00:00:00Z&to_date=2026-11-30T23:59:59Z');
    const one = (listed.json['appointments'] as Array<{ id: string; description: string | null }>).find((x) => x.id === a1)!;
    assert.equal(one.description, 'Traer muestras', 'GET /appointments trae la descripción');
    const upd = await fx.call(owner.token, 'PUT', `/appointments/${a1}`, { status: 'completed' });
    assert.equal(upd.status, 200);
    assert.equal((upd.json['appointment'] as { description: string }).description, 'Traer muestras');
    assert.equal((upd.json['appointment'] as { status: string }).status, 'completed');

    // ── borrar un calendario se lleva sus citas (ON DELETE CASCADE) ──
    assert.equal((await fx.call(outsider.token, 'DELETE', `/calendars/${cal2Id}`)).status, 404);
    assert.equal((await fx.call(owner.token, 'DELETE', `/calendars/${cal2Id}`)).status, 200);
    const left = await fx.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM appointments WHERE calendar_id = $1', [cal2Id]);
    assert.equal(left.rows[0]!.n, 0);
  } finally {
    await fx.cleanup();
  }
});
