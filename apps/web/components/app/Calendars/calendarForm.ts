/**
 * Calendarios de la Agenda (web-51b): crear y editar, con los mismos campos, valores por defecto y
 * validaciones que en producción. web-56 los movió aquí: los usan la herramienta Agenda del editor y el
 * panel Calendarios de la Agenda, con el mismo diálogo (`CalendarFormDialog`).
 */

export const CALENDAR_TIMEZONES = [
  'UTC', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
  'America/Mexico_City', 'America/Guatemala', 'America/Costa_Rica', 'America/Panama',
  'America/Bogota', 'America/Lima', 'America/Guayaquil', 'America/Caracas',
  'America/Santo_Domingo', 'America/Santiago', 'America/Buenos_Aires', 'America/Sao_Paulo',
  'Europe/London', 'Europe/Paris', 'Europe/Madrid',
] as const;
export const SLOT_DURATIONS = [15, 20, 30, 45, 60] as const;
export const BUFFER_MINUTES = [0, 5, 10, 15, 30] as const;

/** Lo que cabe en `calendars.service_label`. */
export const SERVICE_LABEL_MAX = 80;
/** Lo que cabe en `calendars.location`. */
export const LOCATION_MAX = 300;

export interface CalendarRecord {
  id: string;
  name: string;
  timezone?: string | null;
  available_days?: number[] | null;
  available_hours?: { start: string; end: string } | null;
  slot_duration?: number | null;
  buffer_minutes?: number | null;
  max_advance_days?: number | null;
  notification_email?: string | null;
  /** web-105: qué se agenda en este calendario. */
  service_label?: string | null;
  /** web-105: dirección o enlace de la cita. */
  location?: string | null;
  agent_id?: string | null;
  /** web-56: `GET /api/calendars` agrega el agente y cuántas citas tiene. */
  agent_name?: string | null;
  appointment_count?: number;
}

export interface CalendarForm {
  name: string;
  timezone: string;
  /** 1 = lunes … 7 = domingo. */
  availableDays: number[];
  startHour: string;
  endHour: string;
  slotDuration: number;
  bufferMinutes: number;
  maxAdvanceDays: number;
  notificationEmail: string;
  serviceLabel: string;
  location: string;
}

export const DEFAULT_CALENDAR_FORM: CalendarForm = {
  name: '',
  timezone: 'UTC',
  availableDays: [1, 2, 3, 4, 5],
  startHour: '09:00',
  endHour: '17:00',
  slotDuration: 30,
  bufferMinutes: 15,
  maxAdvanceDays: 30,
  notificationEmail: '',
  serviceLabel: '',
  location: '',
};

/**
 * web-71b: un calendario nuevo empieza con la zona de la organización (Ajustes), no con 'UTC'.
 * Sin zona válida, el valor de siempre.
 */
export function newCalendarForm(orgTimeZone?: string | null): CalendarForm {
  return { ...DEFAULT_CALENDAR_FORM, ...(orgTimeZone ? { timezone: orgTimeZone } : {}) };
}

/** web-71b: las zonas del selector, más la actual si no está en la lista (no se pierde al editar). */
export function calendarTimezoneOptions(current: string): string[] {
  const list: string[] = [...CALENDAR_TIMEZONES];
  return current && !list.includes(current) ? [current, ...list] : list;
}

/** El formulario de un calendario guardado, con los mismos valores por defecto que el editor viejo. */
export function calendarFormFrom(c: CalendarRecord): CalendarForm {
  return {
    name: c.name,
    timezone: c.timezone ?? 'UTC',
    availableDays: Array.isArray(c.available_days) ? c.available_days.map(Number) : [1, 2, 3, 4, 5],
    startHour: c.available_hours?.start ?? '09:00',
    endHour: c.available_hours?.end ?? '17:00',
    slotDuration: Number(c.slot_duration) || 30,
    // 0 minutos entre citas es válido (el editor viejo lo cambiaba por 15 al editar)
    bufferMinutes: typeof c.buffer_minutes === 'number' ? c.buffer_minutes : Number(c.buffer_minutes ?? 15) || 0,
    maxAdvanceDays: Number(c.max_advance_days) || 30,
    notificationEmail: c.notification_email ?? '',
    serviceLabel: c.service_label ?? '',
    location: c.location ?? '',
  };
}

/** Cuerpo de PUT /api/calendars/:id (y de POST, que además lleva `agentId`). */
export function calendarBody(form: CalendarForm, agentId?: string): Record<string, unknown> {
  return {
    name: form.name,
    ...(agentId ? { agentId } : {}),
    timezone: form.timezone,
    availableDays: form.availableDays,
    availableHours: { start: form.startHour, end: form.endHour },
    slotDuration: form.slotDuration,
    bufferMinutes: form.bufferMinutes,
    maxAdvanceDays: form.maxAdvanceDays,
    notificationEmail: form.notificationEmail || null,
    serviceLabel: form.serviceLabel.trim() || null,
    location: form.location.trim() || null,
  };
}

export function toggleDay(days: number[], day: number): number[] {
  return days.includes(day) ? days.filter((d) => d !== day) : [...days, day].sort((a, b) => a - b);
}
