/**
 * web-103: los cortes de "Qué funciona" a partir de las filas de la atribución (web-102). Puro: no consulta
 * ni redefine qué es una respuesta o un resultado.
 */
import {
  PROACTIVE_ATTEMPT_CUTS,
  PROACTIVE_SLOTS,
  delayRangeOf,
  slotOf,
  type Attempt1DelayCut,
  type ProactiveAttemptCut,
  type ProactiveBreakdown,
  type ProactiveCut,
  type ProactiveSlot,
} from '@gensmart/shared';
import type { SentRow } from './proactive-attribution.service';

const HOUR_MS = 3_600_000;

/** La franja de un envío en `timeZone`. La diferencia con UTC se lee una vez por hora (Intl es lo lento). */
export function slotReader(timeZone: string): (at: Date) => ProactiveSlot {
  const format = new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const offsets = new Map<number, number>();
  return (at) => {
    const hour = Math.floor(at.getTime() / HOUR_MS);
    let offset = offsets.get(hour);
    if (offset === undefined) {
      const [h, m] = format.format(hour * HOUR_MS).split(':').map(Number) as [number, number];
      offset = (h % 24) * 60 + m - (hour % 24) * 60;
      offsets.set(hour, offset);
    }
    return slotOf(((Math.floor(at.getTime() / 60_000) % 1440) + offset + 1440) % 1440);
  };
}

const attemptCut = (r: SentRow): ProactiveAttemptCut =>
  r.attempt === 1 ? 'attempt1' : r.attempt === 2 ? 'attempt2' : r.kind === 'template' ? 'attempt3_template' : 'attempt3_text';

/** Agrupa por `keyOf`. Con `order`, en ese orden; sin él, de más a menos envíos. Solo los que tienen envíos. */
function cutBy<K extends string>(rows: SentRow[], keyOf: (r: SentRow) => K, order?: readonly K[]): ProactiveCut<K>[] {
  const cuts = new Map<K, ProactiveCut<K>>();
  for (const r of rows) {
    const key = keyOf(r);
    let cut = cuts.get(key);
    if (!cut) cuts.set(key, (cut = { key, sent: 0, replied: 0, results: 0 }));
    cut.sent += 1;
    if (r.replied_at) cut.replied += 1;
    cut.results += r.appointments + (r.orders ?? []).reduce((n, o) => n + o.count, 0);
  }
  const list = [...cuts.values()];
  return order ? list.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key)) : list.sort((a, b) => b.sent - a.sent);
}

export function breakdownOf(rows: SentRow[], slotAt: (at: Date) => ProactiveSlot): ProactiveBreakdown {
  return {
    attempts: cutBy(rows, attemptCut, PROACTIVE_ATTEMPT_CUTS),
    slots: cutBy(rows, (r) => slotAt(r.sent_at), PROACTIVE_SLOTS.map((s) => s.key)),
    channels: cutBy(rows, (r) => r.channel),
    data: cutBy<'with' | 'without'>(rows, (r) => (r.with_data ? 'with' : 'without'), ['with', 'without']),
    rewrites: cutBy<'rewritten' | 'original'>(rows, (r) => (r.rewritten ? 'rewritten' : 'original'), ['rewritten', 'original']),
  };
}

/** Cuánto esperó de verdad cada intento 1, por rangos (la cadencia pudo cambiar, o el horario silencioso lo movió). */
export function attempt1Delays(rows: SentRow[]): Attempt1DelayCut[] {
  const byRange = new Map<number, { delays: number[]; replied: number }>();
  for (const r of rows) {
    if (r.attempt !== 1) continue;
    const range = delayRangeOf(r.delay_min);
    const cut = byRange.get(range) ?? { delays: [], replied: 0 };
    cut.delays.push(r.delay_min);
    if (r.replied_at) cut.replied += 1;
    byRange.set(range, cut);
  }
  return [...byRange].map(([range, c]) => ({
    range,
    sent: c.delays.length,
    replied: c.replied,
    medianMin: c.delays.sort((a, b) => a - b)[Math.floor((c.delays.length - 1) / 2)]!,
  }));
}
