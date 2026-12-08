import type { CauseEffect, TrainingMetrics } from './types';

/**
 * Pedidos de ayuda frente al período anterior. Menos es mejor. null si no hay con qué comparar.
 * `pct` = cuánto cambió, en %, redondeado (sin decimales).
 */
export function helpDelta(current: number, previous: number): { direction: 'up' | 'down' | 'same'; better: boolean | null; pct: number } | null {
  if (previous <= 0) return null;
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct === 0) return { direction: 'same', better: null, pct: 0 };
  return { direction: pct > 0 ? 'up' : 'down', better: pct < 0, pct: Math.abs(pct) };
}

/** "11 → 2" para el efecto de una regla publicada; null mientras se mide. */
export function effectChip(e: CauseEffect): string | null {
  return e.measuring ? null : `${e.before} → ${e.after}`;
}

/** Las barras de los 6 meses: altura relativa al máximo (0-100). */
export function monthBars(months: TrainingMetrics['months']): Array<{ key: string; count: number; height: number }> {
  const max = Math.max(1, ...months.map((m) => m.count));
  return months.map((m) => ({ key: `${m.year}-${m.month}`, count: m.count, height: Math.round((m.count / max) * 100) }));
}

/** El nombre corto del mes en el idioma (sin zona: los meses ya vienen en la de la organización). */
export function monthLabel(year: number, month: number, locale: string, long = false): string {
  return new Intl.DateTimeFormat(locale, { month: long ? 'long' : 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, 15)));
}

/** El texto de la regla cambió respecto de lo publicado (para habilitar "Publicar"). */
export function ruleChanged(draft: string, published: string | null): boolean {
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
  return published === null || norm(draft) !== norm(published);
}

export function localeOf(language: string): string {
  return language === 'es' ? 'es-CO' : 'en-US';
}
