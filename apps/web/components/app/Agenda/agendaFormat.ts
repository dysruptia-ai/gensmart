/** Agenda (web-56): el mes, las citas por día en la zona de su calendario y lo que se manda a la API, sin React. */
import { zonedInstant } from '../Inbox/inboxFormat';
import { zoneName } from '@/lib/org-time';

export type AppointmentStatus = 'scheduled' | 'completed' | 'cancelled';
export const APPOINTMENT_STATUSES: readonly AppointmentStatus[] = ['scheduled', 'completed', 'cancelled'];

export interface AgendaAppointment {
  id: string;
  calendar_id: string;
  contact_id?: string | null;
  title: string;
  description?: string | null;
  /** web-105: de qué es la cita, si la agendó el agente. */
  service?: string | null;
  start_time: string;
  end_time: string;
  status: string;
  contact_name?: string | null;
  contact_phone?: string | null;
  contact_email?: string | null;
  calendar_name?: string | null;
  calendar_timezone?: string | null;
  agent_id?: string | null;
  agent_name?: string | null;
  conversation_id?: string | null;
  /** web-104: el cliente confirmó desde el recordatorio. */
  confirmed_at?: string | null;
  /** web-104: último recordatorio enviado al cliente para esta hora. */
  client_reminder_sent_at?: string | null;
}

/** web-104: qué pasó con la oferta para reagendar al cancelar una cita. */
export interface RescheduleOffer {
  status: 'sent' | 'scheduled' | 'not_sent' | 'cancelled' | 'off';
}

/** El aviso al cancelar: si se le escribió al cliente, o si hay que contactarlo. */
export function cancelledKey(offer: RescheduleOffer | undefined): 'cancelled' | 'cancelledOffered' | 'cancelledScheduled' | 'cancelledNotSent' {
  if (offer?.status === 'sent') return 'cancelledOffered';
  // web-104b: se canceló en el horario silencioso
  if (offer?.status === 'scheduled') return 'cancelledScheduled';
  return offer?.status === 'not_sent' ? 'cancelledNotSent' : 'cancelled';
}

/** Las marcas de una cita agendada: confirmada por el cliente y recordatorio enviado. */
export function appointmentMarks(a: Pick<AgendaAppointment, 'status' | 'confirmed_at' | 'client_reminder_sent_at'>): Array<'confirmed' | 'reminded'> {
  if (a.status === 'cancelled') return [];
  return [...(a.confirmed_at ? (['confirmed'] as const) : []), ...(a.client_reminder_sent_at ? (['reminded'] as const) : [])];
}

export interface AgendaFilters {
  calendarId: string | null;
  status: AppointmentStatus | null;
}

export interface MonthCell {
  day: number;
  inMonth: boolean;
}

function locale(language: string): string {
  return language === 'es' ? 'es-CO' : 'en-US';
}

function capitalize(text: string): string {
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}

/** Las 6 semanas del mes, lunes primero (como producción): días del mes anterior, del mes y del siguiente. */
export function monthWeeks(year: number, month: number): MonthCell[][] {
  const startOffset = (new Date(year, month, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const prevDays = new Date(year, month, 0).getDate();
  const cells: MonthCell[] = [];
  for (let i = 0; i < startOffset; i++) cells.push({ day: prevDays - startOffset + 1 + i, inMonth: false });
  for (let d = 1; d <= daysInMonth; d++) cells.push({ day: d, inMonth: true });
  for (let i = 1; cells.length < 42; i++) cells.push({ day: i, inMonth: false });
  return Array.from({ length: 6 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
}

/** Rango para pedir las citas del mes: un día de margen a cada lado (ninguna zona se aleja más de 14 h de UTC). */
export function monthFetchRange(year: number, month: number): { from: string; to: string } {
  return {
    from: new Date(Date.UTC(year, month, 1) - 86_400_000).toISOString(),
    to: new Date(Date.UTC(year, month + 1, 1) + 86_400_000).toISOString(),
  };
}

export function appointmentsPath(year: number, month: number, filters: AgendaFilters): string {
  const { from, to } = monthFetchRange(year, month);
  const q = new URLSearchParams({ from_date: from, to_date: to });
  if (filters.calendarId) q.set('calendar_id', filters.calendarId);
  if (filters.status) q.set('status', filters.status);
  return `/api/appointments?${q.toString()}`;
}

export function monthKey(year: number, month: number): string {
  return `${year}-${String(month + 1).padStart(2, '0')}`;
}

/** `GET /api/appointments/export`: el mes que se ve, con sus filtros. */
export function exportPath(format: 'csv' | 'ics', year: number, month: number, filters: AgendaFilters, language: string): string {
  const q = new URLSearchParams({ format, month: monthKey(year, month), lang: language === 'es' ? 'es' : 'en' });
  if (filters.calendarId) q.set('calendar_id', filters.calendarId);
  if (filters.status) q.set('status', filters.status);
  return `/api/appointments/export?${q.toString()}`;
}

function tzOf(a: Pick<AgendaAppointment, 'calendar_timezone'>): string {
  return a.calendar_timezone || 'UTC';
}

/** Año, mes (0-11) y día de una cita en la zona de su calendario. */
export function appointmentDay(a: Pick<AgendaAppointment, 'start_time' | 'calendar_timezone'>): { year: number; month: number; day: number } {
  let tz = tzOf(a);
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
  } catch {
    tz = 'UTC';
  }
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date(a.start_time));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
  return { year: get('year'), month: get('month') - 1, day: get('day') };
}

/** Las citas del mes por día (en la zona de cada calendario), ordenadas por hora. */
export function groupByDay<T extends Pick<AgendaAppointment, 'start_time' | 'calendar_timezone'>>(
  appointments: T[],
  year: number,
  month: number
): Map<number, T[]> {
  const map = new Map<number, T[]>();
  for (const a of appointments) {
    const d = appointmentDay(a);
    if (d.year !== year || d.month !== month) continue;
    const list = map.get(d.day) ?? [];
    list.push(a);
    map.set(d.day, list);
  }
  for (const list of map.values()) list.sort((x, y) => new Date(x.start_time).getTime() - new Date(y.start_time).getTime());
  return map;
}

/** Hora de la cita en la zona de su calendario ("9:30 a. m.", "9:30 AM"). */
export function appointmentTime(a: Pick<AgendaAppointment, 'start_time' | 'calendar_timezone'>, language: string): string {
  try {
    return new Intl.DateTimeFormat(locale(language), { hour: 'numeric', minute: '2-digit', timeZone: tzOf(a) }).format(new Date(a.start_time));
  } catch {
    return new Intl.DateTimeFormat(locale(language), { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date(a.start_time));
  }
}

/** Un horario libre ("14:30", en la zona del calendario) con el formato del idioma. */
export function slotLabel(hhmm: string, language: string): string {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return new Intl.DateTimeFormat(locale(language), { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, 0, 1, h, m)));
}

export function durationMinutes(a: Pick<AgendaAppointment, 'start_time' | 'end_time'>): number {
  return Math.round((new Date(a.end_time).getTime() - new Date(a.start_time).getTime()) / 60000);
}

/** "Noviembre de 2026", "November 2026". */
export function monthTitle(year: number, month: number, language: string): string {
  return capitalize(new Intl.DateTimeFormat(locale(language), { month: 'long', year: 'numeric' }).format(new Date(year, month, 1)));
}

/** "Sábado, 28 de noviembre", "Saturday, November 28". */
export function dayTitle(year: number, month: number, day: number, language: string): string {
  return capitalize(new Intl.DateTimeFormat(locale(language), { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(year, month, day)));
}

/** "28 de noviembre" (nombre accesible del día en la tabla). */
export function dayName(year: number, month: number, day: number, language: string): string {
  return new Intl.DateTimeFormat(locale(language), { day: 'numeric', month: 'long' }).format(new Date(year, month, day));
}

/** Encabezados de la semana, lunes primero: corto para ver, largo para el lector de pantalla. */
export function weekdayNames(language: string): Array<{ short: string; long: string }> {
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(2024, 0, 1 + i); // 1 ene 2024 fue lunes
    return {
      short: new Intl.DateTimeFormat(locale(language), { weekday: 'short' }).format(d).replace('.', ''),
      long: new Intl.DateTimeFormat(locale(language), { weekday: 'long' }).format(d),
    };
  });
}

/** Las zonas distintas de un grupo de citas o calendarios, con el nombre corto ("Bogota", "UTC"). */
export function zonesOf(items: Array<{ calendar_timezone?: string | null } | { timezone?: string | null }>): string[] {
  const zones = new Set<string>();
  for (const it of items) {
    const tz = ('calendar_timezone' in it ? it.calendar_timezone : 'timezone' in it ? it.timezone : null) || 'UTC';
    zones.add(zoneName(tz));
  }
  return [...zones];
}

/** El instante UTC de una fecha y hora del calendario (para agendar en su zona). */
export function wallClockToUtc(date: string, hhmm: string, timeZone: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [h, min] = hhmm.split(':').map(Number) as [number, number];
  return zonedInstant(y, m, d, h, min, timeZone).toISOString();
}

export interface AppointmentEdit {
  title: string;
  description: string;
  status: string;
}

/**
 * Cuerpo de `PUT /api/appointments/:id` con solo lo que cambió (web-56: antes se mandaba la descripción
 * vacía y se borraba la guardada). null: nada cambió.
 */
export function appointmentUpdateBody(original: AgendaAppointment, edit: AppointmentEdit): Record<string, string | null> | null {
  const body: Record<string, string | null> = {};
  if (edit.title.trim() !== original.title) body['title'] = edit.title.trim();
  const before = original.description ?? '';
  if (edit.description !== before) body['description'] = edit.description.trim() ? edit.description : null;
  if (edit.status !== original.status) body['status'] = edit.status;
  return Object.keys(body).length > 0 ? body : null;
}

/** Los días de un calendario, juntando los seguidos: "Lun–Vie", "Lun, Mié, Vie". 1 = lunes … 7 = domingo. */
export function daysSummary(days: number[] | null | undefined, shortName: (day: number) => string): string {
  const sorted = [...new Set((days ?? []).map(Number))].filter((d) => d >= 1 && d <= 7).sort((a, b) => a - b);
  const runs: Array<[number, number]> = [];
  for (const d of sorted) {
    const last = runs[runs.length - 1];
    if (last && d === last[1] + 1) last[1] = d;
    else runs.push([d, d]);
  }
  return runs
    .flatMap(([a, b]) => (b - a >= 2 ? [`${shortName(a)}–${shortName(b)}`] : a === b ? [shortName(a)] : [shortName(a), shortName(b)]))
    .join(', ');
}

/** El día que se abre al mirar un mes: hoy si es el mes de hoy; si no, ninguno. */
export function defaultDay(year: number, month: number, now = new Date()): number | null {
  return now.getFullYear() === year && now.getMonth() === month ? now.getDate() : null;
}

/** AAAA-MM-DD de un día del mes que se ve. */
export function isoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

// ── web-77: para quién es la cita ───────────────────────────────────────────

/** El contacto elegido en "Nueva cita" (o el que llega ya elegido desde la ficha o la Bandeja). */
export interface AppointmentContactChoice {
  id: string;
  name: string | null;
  phone: string | null;
}

/** Lo que llega ya elegido al abrir "Agendar cita" desde la ficha del contacto o la Bandeja. */
export interface AppointmentPreset {
  contact?: AppointmentContactChoice | null;
  agentId?: string | null;
  conversationId?: string | null;
}

/** Nombre (o teléfono) del contacto de una cita; null si no tiene. */
export function appointmentContactLabel(a: Pick<AgendaAppointment, 'contact_name' | 'contact_phone'>): string | null {
  return a.contact_name?.trim() || a.contact_phone?.trim() || null;
}

/** La ficha del contacto de la cita; null si la cita no tiene contacto. */
export function appointmentContactHref(a: Pick<AgendaAppointment, 'contact_id'>): string | null {
  return a.contact_id ? `/dashboard/contacts/${encodeURIComponent(a.contact_id)}` : null;
}

/** "Nombre · teléfono" para el selector de contacto. */
export function contactChoiceLabel(c: AppointmentContactChoice): string {
  const name = c.name?.trim();
  const phone = c.phone?.trim();
  return name && phone ? `${name} · ${phone}` : name || phone || '—';
}

/** Búsqueda de contactos por nombre o teléfono (la de Contactos); null si no hay qué buscar. */
export function contactSearchPath(q: string, limit = 8): string | null {
  const text = q.trim();
  if (text.length < 2) return null;
  return `/api/contacts?${new URLSearchParams({ search: text, page: '1', limit: String(limit) }).toString()}`;
}

export interface AppointmentCreateInput {
  calendarId: string;
  title: string;
  description: string;
  startTime: string;
  endTime: string;
  contactId?: string | null;
  agentId?: string | null;
  conversationId?: string | null;
}

/** Cuerpo de `POST /api/appointments`. Contacto, agente y conversación son opcionales: van solo si hay. */
export function appointmentCreateBody(input: AppointmentCreateInput): Record<string, string | null> {
  const body: Record<string, string | null> = {
    calendarId: input.calendarId,
    title: input.title.trim(),
    description: input.description.trim() ? input.description : null,
    startTime: input.startTime,
    endTime: input.endTime,
  };
  if (input.contactId) body['contactId'] = input.contactId;
  if (input.agentId) body['agentId'] = input.agentId;
  if (input.conversationId) body['conversationId'] = input.conversationId;
  return body;
}
