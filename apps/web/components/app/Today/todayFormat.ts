/**
 * Hoy (web-55): funciones puras (sin React ni i18n) para poder probarlas solas.
 */
import type { FunnelOverview, TodayStats, TopAgent } from './types';

/** "1 de enero" / "January 1" de una fecha AAAA-MM-DD (el día en que se reinician los mensajes). */
export function resetDay(date: string, language: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Intl.DateTimeFormat(language === 'es' ? 'es' : 'en-US', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1))
  );
}

/** "morning" de 5 a 12, "afternoon" de 12 a 19, "evening" el resto, en la zona dada. */
export function dayPart(now: Date, timeZone?: string): 'morning' | 'afternoon' | 'evening' {
  const hour = Number(
    new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', ...(timeZone ? { timeZone } : {}) }).format(now)
  );
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 19) return 'afternoon';
  return 'evening';
}

/** Cuenta nueva: sin contactos, sin leads este mes y sin agentes. */
export function isNewAccount(stats: TodayStats | null, funnel: FunnelOverview | null, agents: TopAgent[] | null): boolean {
  if (!stats || !funnel || !agents) return false;
  return funnel.total === 0 && stats.leads.month === 0 && agents.length === 0;
}

/** Puntaje promedio con un decimal en el idioma ("6,4" / "6.4"). */
export function formatAverage(value: number, language: string): string {
  return new Intl.NumberFormat(language === 'es' ? 'es' : 'en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
}

/** Tono del puntaje (los mismos cortes de producción: 7+ alto, 4-6 medio, 0-3 bajo). */
export function scoreTone(score: number | null): 'high' | 'mid' | 'low' | 'none' {
  if (score === null || score === undefined) return 'none';
  if (score >= 7) return 'high';
  if (score >= 4) return 'mid';
  return 'low';
}

export interface ChartPoint {
  x: number;
  y: number;
  date: string;
  count: number;
}

/** Puntos del gráfico de leads en un lienzo de `width` × `height` (y crece hacia abajo). */
export function chartPoints(data: Array<{ date: string; count: number }>, width: number, height: number): { points: ChartPoint[]; max: number } {
  const max = Math.max(1, ...data.map((d) => d.count));
  const step = data.length > 1 ? width / (data.length - 1) : 0;
  return {
    max,
    points: data.map((d, i) => ({
      x: data.length > 1 ? i * step : width / 2,
      y: height - (d.count / max) * height,
      date: d.date,
      count: d.count,
    })),
  };
}

/** "15 nov." de una fecha AAAA-MM-DD (sin cambiar de día por la zona del navegador). */
export function shortDay(date: string, language: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Intl.DateTimeFormat(language === 'es' ? 'es' : 'en-US', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1))
  );
}
