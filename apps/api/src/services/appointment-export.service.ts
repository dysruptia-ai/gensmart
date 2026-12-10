import { query } from '../config/database';
import { csvCell } from '../utils/csv';

/**
 * Exportar el mes de la Agenda (web-56): CSV para Excel y .ics para Google Calendar, Outlook y Apple.
 * Exporta las citas cuyo inicio cae en el mes pedido **en la zona de su calendario** (lo mismo que pinta
 * la Agenda), con los mismos filtros de calendario y estado.
 */

export type ExportLanguage = 'es' | 'en';
export type ExportFormat = 'csv' | 'ics';

export interface ExportFilters {
  /** AAAA-MM */
  month: string;
  calendarId?: string;
  status?: string;
}

export interface ExportAppointment {
  id: string;
  title: string | null;
  description: string | null;
  start_time: Date | string;
  end_time: Date | string;
  status: string;
  updated_at: Date | string | null;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email?: string | null;
  calendar_name: string | null;
  calendar_timezone: string;
  agent_name: string | null;
}

const LABELS: Record<ExportLanguage, Record<string, string>> = {
  es: {
    date: 'Fecha',
    time: 'Hora',
    duration: 'Duración (min)',
    title: 'Título',
    contact: 'Contacto',
    phone: 'Teléfono',
    email: 'Correo',
    calendar: 'Calendario',
    agent: 'Agente',
    status: 'Estado',
    timezone: 'Zona horaria',
    scheduled: 'Agendada',
    completed: 'Completada',
    cancelled: 'Cancelada',
    calName: 'Agenda de GenSmart',
  },
  en: {
    date: 'Date',
    time: 'Time',
    duration: 'Duration (min)',
    title: 'Title',
    contact: 'Contact',
    phone: 'Phone',
    email: 'Email',
    calendar: 'Calendar',
    agent: 'Agent',
    status: 'Status',
    timezone: 'Time zone',
    scheduled: 'Scheduled',
    completed: 'Completed',
    cancelled: 'Cancelled',
    calName: 'GenSmart calendar',
  },
};

export function isExportMonth(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

export async function getAppointmentsForExport(orgId: string, filters: ExportFilters): Promise<ExportAppointment[]> {
  const conditions = [
    'a.organization_id = $1',
    // El mes en la zona del calendario (lo que pinta la Agenda)
    `(a.start_time AT TIME ZONE COALESCE(cal.timezone, 'UTC')) >= $2::timestamp`,
    `(a.start_time AT TIME ZONE COALESCE(cal.timezone, 'UTC')) < ($2::timestamp + interval '1 month')`,
    // Cota gruesa para usar el índice (ninguna zona se aleja más de 14 h de UTC)
    `a.start_time >= ($2::timestamp AT TIME ZONE 'UTC') - interval '1 day'`,
    `a.start_time < ($2::timestamp AT TIME ZONE 'UTC') + interval '1 month 1 day'`,
  ];
  const values: unknown[] = [orgId, `${filters.month}-01 00:00:00`];
  if (filters.calendarId) {
    values.push(filters.calendarId);
    conditions.push(`a.calendar_id = $${values.length}`);
  }
  if (filters.status) {
    values.push(filters.status);
    conditions.push(`a.status = $${values.length}`);
  }
  const result = await query<ExportAppointment>(
    `SELECT a.id, a.title, a.description, a.start_time, a.end_time, a.status, a.updated_at,
            c.name AS contact_name, c.phone AS contact_phone, c.email AS contact_email,
            cal.name AS calendar_name, COALESCE(cal.timezone, 'UTC') AS calendar_timezone,
            ag.name AS agent_name
     FROM appointments a
     LEFT JOIN contacts c ON c.id = a.contact_id AND c.organization_id = a.organization_id
     LEFT JOIN calendars cal ON cal.id = a.calendar_id AND cal.organization_id = a.organization_id
     LEFT JOIN agents ag ON ag.id = COALESCE(a.agent_id, cal.agent_id) AND ag.organization_id = a.organization_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY a.start_time ASC, a.id ASC`,
    values
  );
  return result.rows;
}

// ── formato ──────────────────────────────────────────────────────────────────

function safeZone(tz: string): string {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

/** Fecha (AAAA-MM-DD) y hora (HH:mm, 24 h) de un instante en una zona. */
export function wallClock(instant: Date | string, timeZone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: safeZone(timeZone),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(instant));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

function minutesBetween(start: Date | string, end: Date | string): number {
  return Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60000);
}

function statusLabel(status: string, lang: ExportLanguage): string {
  return LABELS[lang][status] ?? status;
}

function contactOf(a: ExportAppointment): string {
  return a.contact_name || a.contact_phone || '';
}

/**
 * CSV para Excel: UTF-8 con BOM, una fila por cita, todas las celdas entre comillas (así una coma o un
 * punto y coma del título no parten la columna, sea cual sea el separador de la región) y fórmulas
 * neutralizadas (`csvCell`). Las horas, en la zona de cada calendario (columna "Zona horaria").
 */
export function appointmentsToCsv(rows: ExportAppointment[], lang: ExportLanguage): string {
  const L = LABELS[lang];
  // web-77: teléfono y correo del contacto en columnas propias
  const header = [L.date, L.time, L.duration, L.title, L.contact, L.phone, L.email, L.calendar, L.agent, L.status, L.timezone];
  const lines = [header.map((h) => csvCell(h, true)).join(',')];
  for (const a of rows) {
    const tz = a.calendar_timezone || 'UTC';
    const { date, time } = wallClock(a.start_time, tz);
    lines.push(
      [date, time, minutesBetween(a.start_time, a.end_time), a.title ?? '', contactOf(a), a.contact_phone ?? '', a.contact_email ?? '', a.calendar_name ?? '', a.agent_name ?? '', statusLabel(a.status, lang), tz]
        .map((v) => csvCell(v, true))
        .join(',')
    );
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** Texto de una propiedad .ics (RFC 5545 §3.3.11): \\ ; , y saltos de línea escapados. */
export function icsText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');
}

/** Pliega una línea a 75 octetos (RFC 5545 §3.1) sin partir un carácter UTF-8. */
export function foldIcsLine(line: string): string {
  const out: string[] = [];
  let current = '';
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const size = Buffer.byteLength(ch, 'utf8');
    if (bytes + size > limit) {
      out.push(current);
      current = '';
      bytes = 0;
      limit = 74; // la continuación empieza con un espacio
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join('\r\n ');
}

/** Instante en UTC con el formato de .ics: 20261128T163000Z. */
export function icsUtc(instant: Date | string): string {
  return new Date(instant).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

const ICS_STATUS: Record<string, string> = { scheduled: 'CONFIRMED', completed: 'CONFIRMED', cancelled: 'CANCELLED' };

/**
 * .ics con un VEVENT por cita: UID estable (el id de la cita), DTSTART/DTEND en UTC (cada programa los
 * muestra en la zona de quien lo abre), STATUS según el estado y el resto en DESCRIPTION.
 */
export function appointmentsToIcs(rows: ExportAppointment[], lang: ExportLanguage, now: Date = new Date()): string {
  const L = LABELS[lang];
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//GenSmart//Agenda//' + lang.toUpperCase(),
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsText(L.calName)}`,
  ];
  for (const a of rows) {
    const details = [
      a.description?.trim() || null,
      a.contact_name ? `${L.contact}: ${a.contact_name}` : null,
      a.contact_phone ? `${L.phone}: ${a.contact_phone}` : null,
      a.contact_email ? `${L.email}: ${a.contact_email}` : null,
      a.calendar_name ? `${L.calendar}: ${a.calendar_name}` : null,
      a.agent_name ? `${L.agent}: ${a.agent_name}` : null,
      `${L.status}: ${statusLabel(a.status, lang)}`,
    ].filter((x): x is string => !!x);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${a.id}@gensmart.co`,
      `DTSTAMP:${icsUtc(now)}`,
      ...(a.updated_at ? [`LAST-MODIFIED:${icsUtc(a.updated_at)}`] : []),
      `DTSTART:${icsUtc(a.start_time)}`,
      `DTEND:${icsUtc(a.end_time)}`,
      `SUMMARY:${icsText(a.title ?? '')}`,
      `DESCRIPTION:${icsText(details.join('\n'))}`,
      `STATUS:${ICS_STATUS[a.status] ?? 'CONFIRMED'}`,
      'END:VEVENT'
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}
