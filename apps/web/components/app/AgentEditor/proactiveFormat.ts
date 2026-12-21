/**
 * web-99: lógica pura de la pestaña "Seguimiento proactivo" (probada en proactiveFormat.test.ts).
 */
import type { ProactiveObjective } from '@gensmart/shared';

export interface ProactiveTemplate {
  id: string;
  name: string;
  title: string | null;
  language: string;
  category: string | null;
  status: string;
  supported: boolean;
}

/** Las plantillas que sirven para el tercer intento: aprobadas por Meta y que GenSmart puede enviar. */
export function usableTemplates(templates: ProactiveTemplate[]): ProactiveTemplate[] {
  return templates.filter((t) => t.status === 'APPROVED' && t.supported);
}

/** "Crear la sugerida": recordatorio_cita para agendamiento, seguimiento_cotizacion para venta, retomar_conversacion para el resto. */
export function suggestedTemplateKey(objective: ProactiveObjective): 'appointment' | 'quote' | 'follow_up' {
  if (objective === 'scheduling') return 'appointment';
  if (objective === 'sales') return 'quote';
  return 'follow_up';
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Un tiempo de la cadencia en la unidad más grande exacta (45 min, 20 h, 2 días). */
export function cadenceParts(ms: number): { value: number; unit: 'minutes' | 'hours' | 'days' } {
  if (ms >= DAY && ms % DAY === 0) return { value: ms / DAY, unit: 'days' };
  if (ms >= HOUR && ms % HOUR === 0) return { value: ms / HOUR, unit: 'hours' };
  return { value: Math.round(ms / MIN), unit: 'minutes' };
}

export function metricsList(m: { sent: number; replied: number; skippedByAi: number; optedOut: number; retried?: number }): Array<{
  key: 'sent' | 'replied' | 'skippedByAi' | 'optedOut' | 'retried';
  value: number;
}> {
  return [
    { key: 'sent', value: m.sent },
    { key: 'replied', value: m.replied },
    { key: 'skippedByAi', value: m.skippedByAi },
    { key: 'optedOut', value: m.optedOut },
    { key: 'retried', value: m.retried ?? 0 },
  ];
}

// ── web-99b: tiempos personalizados ─────────────────────────────────────────

export type CadenceUnit = 'minutes' | 'hours' | 'days';
export const UNIT_MIN: Record<CadenceUnit, number> = { minutes: 1, hours: 60, days: 1440 };

/** Las unidades que se ofrecen por intento: minutos/horas (1), horas (2), horas/días (3). */
export const ATTEMPT_UNITS: Record<1 | 2 | 3, CadenceUnit[]> = {
  1: ['minutes', 'hours'],
  2: ['hours'],
  3: ['hours', 'days'],
};

/** Minutos → la unidad más grande exacta permitida para ese intento. */
export function minutesToUnit(min: number, attempt: 1 | 2 | 3): { value: number; unit: CadenceUnit } {
  const units = [...ATTEMPT_UNITS[attempt]].reverse();
  for (const u of units) {
    if (min >= UNIT_MIN[u] && min % UNIT_MIN[u] === 0) return { value: min / UNIT_MIN[u], unit: u };
  }
  const u = ATTEMPT_UNITS[attempt][0]!;
  return { value: Math.round((min / UNIT_MIN[u]) * 100) / 100, unit: u };
}

/** Valor escrito + unidad → minutos (NaN si no es un número). */
export function unitToMinutes(value: string, unit: CadenceUnit): number {
  if (value.trim() === '') return Number.NaN;
  const n = Number(value.replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * UNIT_MIN[unit]) : Number.NaN;
}

/** Texto corto de un tiempo en minutos: "30 min", "20 h", "3 días". */
export function shortDuration(min: number): { value: number; unit: CadenceUnit } {
  if (min >= 1440 && min % 1440 === 0) return { value: min / 1440, unit: 'days' };
  if (min >= 60 && min % 60 === 0) return { value: min / 60, unit: 'hours' };
  return { value: min, unit: 'minutes' };
}

/** "20:00" → "8:00 p. m." / "8:00 PM" según el idioma (en UTC para que no dependa del servidor). */
export function formatClock(hhmm: string, locale: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(Date.UTC(2026, 0, 1, h ?? 0, m ?? 0));
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' }).format(d);
}

/** web-99e: un solo punto al final aunque la hora termine en "a. m." / "p. m." ("8:00 a. m.." → "8:00 a. m."). */
export function noDoubleDot(text: string): string {
  return text.replace(/\.\.$/, '.').replace(/\.\.(\s)/g, '.$1');
}
