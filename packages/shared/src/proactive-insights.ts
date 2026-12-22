/**
 * web-103: qué funciona del seguimiento proactivo (cortes por intento, franja, canal…) y sugerencias de
 * tiempos sin IA. Puro: la API calcula los cortes y las sugerencias; la web las aplica al borrador.
 */
import { CADENCE_LIMITS, validateCadence, type ProactiveCadence, type ProactiveSuggestionId } from './proactive';

/** Con menos envíos que esto, un corte dice "pocos datos" en la tabla. */
export const INSIGHT_MIN_CUT = 20;
/** Envíos que necesita cada corte para que una sugerencia lo use. */
export const INSIGHT_MIN_COMPARE = 30;
/** Envíos del agente en 90 días para sugerir algo. */
export const INSIGHT_MIN_SENT = 30;
/** Diferencia mínima entre dos cortes, en puntos porcentuales. */
export const INSIGHT_MIN_POINTS = 10;
/** Plantilla del intento 3: con menos de este % de respuestas se sugiere apagarla. */
export const INSIGHT_TEMPLATE_MAX_RATE = 3;
export const INSIGHT_MAX_SUGGESTIONS = 2;
export const SUGGESTION_DISMISS_DAYS = 30;

export interface ProactiveCut<K extends string = string> {
  key: K;
  sent: number;
  /** Enviados que el cliente respondió dentro de los 7 días (y antes del siguiente seguimiento). */
  replied: number;
  /** Citas + pedidos atribuidos. */
  results: number;
}

export const PROACTIVE_ATTEMPT_CUTS = ['attempt1', 'attempt2', 'attempt3_text', 'attempt3_template'] as const;
export type ProactiveAttemptCut = (typeof PROACTIVE_ATTEMPT_CUTS)[number];

/** Franjas en la hora local de la organización (minutos desde la medianoche). Cubren el día completo. */
export const PROACTIVE_SLOTS = [
  { key: 'early', from: 0, to: 8 * 60 },
  { key: 'morning', from: 8 * 60, to: 12 * 60 },
  { key: 'midday', from: 12 * 60, to: 15 * 60 },
  { key: 'afternoon', from: 15 * 60, to: 18 * 60 },
  { key: 'evening', from: 18 * 60, to: 24 * 60 },
] as const;
export type ProactiveSlot = (typeof PROACTIVE_SLOTS)[number]['key'];

export function slotOf(localMinutes: number): ProactiveSlot {
  return PROACTIVE_SLOTS.find((s) => localMinutes < s.to)?.key ?? 'evening';
}

export interface ProactiveBreakdown {
  attempts: ProactiveCut<ProactiveAttemptCut>[];
  slots: ProactiveCut<ProactiveSlot>[];
  channels: ProactiveCut[];
  data: ProactiveCut<'with' | 'without'>[];
  rewrites: ProactiveCut<'rewritten' | 'original'>[];
}

/** Rangos de espera del intento 1 (minutos entre la respuesta del agente y el envío). */
export const ATTEMPT1_DELAY_RANGES = [
  { from: 0, to: 60 },
  { from: 60, to: 120 },
  { from: 120, to: 240 },
  { from: 240, to: 480 },
  { from: 480, to: Number.POSITIVE_INFINITY },
] as const;

export function delayRangeOf(min: number): number {
  return ATTEMPT1_DELAY_RANGES.findIndex((r) => min < r.to);
}

export interface Attempt1DelayCut {
  /** Índice en ATTEMPT1_DELAY_RANGES. */
  range: number;
  sent: number;
  replied: number;
  /** La espera típica (mediana) de los envíos del rango, en minutos. */
  medianMin: number;
}

export interface DismissedSuggestion {
  id: ProactiveSuggestionId;
  at: string;
}

/** Lo que "Aplicar" carga en el formulario. */
export interface SuggestionChange {
  /** Minutos del intento 1. */
  attempt1?: number;
  attempt3?: null;
}

interface Rate {
  sent: number;
  replied: number;
}

export type ProactiveSuggestion =
  | { id: 'template_off'; current: Rate; change: SuggestionChange }
  | {
      id: 'attempt1_timing';
      /** 'range': otra espera del mismo intento 1 respondió mejor. 'attempt2': respondió mejor el segundo intento. */
      basis: 'range' | 'attempt2';
      current: Rate & { min: number };
      better: Rate & { min: number };
      change: SuggestionChange;
    }
  /** Solo informa: no propone ningún cambio. */
  | { id: 'time_slot'; best: Rate & { slot: ProactiveSlot }; worst: Rate & { slot: ProactiveSlot }; change: null };

export interface ProactiveSuggestions {
  /** Envíos del agente en 90 días. */
  sent: number;
  needed: number;
  items: ProactiveSuggestion[];
}

export interface SuggestInput {
  sent: number;
  attempts: ProactiveCut<ProactiveAttemptCut>[];
  slots: ProactiveCut<ProactiveSlot>[];
  delays: Attempt1DelayCut[];
  cadence: ProactiveCadence;
  quietHours: { start: string; end: string };
  dismissed?: DismissedSuggestion[];
  now?: Date;
}

const enough = (c: Rate | undefined): c is Rate => !!c && c.sent >= INSIGHT_MIN_COMPARE;

/** ¿`a` responde al menos 10 puntos más que `b`? En enteros: 30 % − 20 % son exactamente 10 puntos. */
export function clearlyBetter(a: Rate, b: Rate): boolean {
  return (a.replied * b.sent - b.replied * a.sent) * 100 >= INSIGHT_MIN_POINTS * a.sent * b.sent;
}

const byRate = (a: Rate, b: Rate): number => b.replied * a.sent - a.replied * b.sent;

/** Un tiempo fácil de leer: de 15 en 15 min hasta 2 h; después, horas completas. */
const readable = (min: number): number => {
  const step = min < 120 ? 15 : 60;
  return Math.round(min / step) * step;
};

/** La cadencia con el cambio aplicado. No valida: quien la guarda usa `validateCadence`. */
export function applySuggestionChange(cadence: ProactiveCadence, change: SuggestionChange): ProactiveCadence {
  return {
    attempt1: change.attempt1 === undefined ? cadence.attempt1 : { afterAgentReplyMin: change.attempt1 },
    attempt2: cadence.attempt2,
    attempt3: change.attempt3 === null ? null : cadence.attempt3,
  };
}

function templateOff({ attempts, cadence }: SuggestInput): ProactiveSuggestion | null {
  const template = attempts.find((c) => c.key === 'attempt3_template');
  if (!cadence.attempt3 || !enough(template)) return null;
  const poor = (c: Rate): boolean => c.replied * 100 < INSIGHT_TEMPLATE_MAX_RATE * c.sent;
  if (!poor(template)) return null;
  // Apagar el intento 3 también apaga el de texto (web, Telegram): si ese sí funciona, no se sugiere
  const text = attempts.find((c) => c.key === 'attempt3_text');
  if (text && text.sent >= INSIGHT_MIN_CUT && !poor(text)) return null;
  return { id: 'template_off', current: { sent: template.sent, replied: template.replied }, change: { attempt3: null } };
}

/**
 * Hasta cuándo se puede ATRASAR el intento 1 sin sacar nada de la ventana de 24 h. Peor caso: cae justo al
 * empezar el horario silencioso y sale cuando termina; el intento 2 va al menos 1 h después. Se deja la misma
 * hora de margen que el intento 2. Adelantarlo nunca lo empeora.
 */
function latestAttempt1(cadence: ProactiveCadence, quietHours: { start: string; end: string }): number {
  const quiet = (toMin(quietHours.end) - toMin(quietHours.start) + 1440) % 1440;
  return CADENCE_LIMITS.attempt2.max - quiet - (cadence.attempt2 ? CADENCE_LIMITS.gap : 0);
}

function attempt1Timing({ attempts, delays, cadence, quietHours }: SuggestInput): ProactiveSuggestion | null {
  const a1 = cadence.attempt1.afterAgentReplyMin;
  const currentRange = delayRangeOf(a1);
  // Solo cuentan los envíos con la espera de hoy: después de cambiarla hacen falta datos nuevos
  const current = delays.find((d) => d.range === currentRange);
  if (!enough(current)) return null;
  const top = Math.min(CADENCE_LIMITS.attempt1.max, cadence.attempt2 ? cadence.attempt2.afterCustomerMin - CADENCE_LIMITS.gap : Infinity);
  const topLater = Math.min(top, latestAttempt1(cadence, quietHours));
  const now = { min: a1, sent: current.sent, replied: current.replied };

  const best = delays.filter((d) => d.range !== currentRange && enough(d)).sort(byRate)[0];
  if (best && clearlyBetter(best, current)) {
    const range = ATTEMPT1_DELAY_RANGES[best.range]!;
    const low = Math.max(range.from, CADENCE_LIMITS.attempt1.min);
    const observed = Math.min(Math.max(readable(best.medianMin), low), range.to - (range.to <= 120 ? 15 : 60));
    const target = Math.min(observed, best.range > currentRange ? topLater : top);
    if (target < low) return null;
    return { id: 'attempt1_timing', basis: 'range', current: now, better: { min: observed, sent: best.sent, replied: best.replied }, change: { attempt1: target } };
  }

  // Sin otra espera con qué comparar: si el segundo intento responde mucho mejor, esperar el doble
  const second = attempts.find((c) => c.key === 'attempt2');
  const next = ATTEMPT1_DELAY_RANGES[currentRange + 1];
  if (!cadence.attempt2 || !enough(second) || !next || !clearlyBetter(second, current)) return null;
  const target = Math.min(Math.max(readable(a1 * 2), next.from), topLater);
  // Tiene que salir del rango de hoy, y a uno que no se haya probado (si se probó, no fue mejor)
  if (target < next.from || enough(delays.find((d) => d.range === delayRangeOf(target)))) return null;
  return {
    id: 'attempt1_timing',
    basis: 'attempt2',
    current: now,
    better: { min: cadence.attempt2.afterCustomerMin, sent: second.sent, replied: second.replied },
    change: { attempt1: target },
  };
}

const toMin = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** ¿Queda algún minuto de la franja fuera del horario silencioso? */
function slotOpen(from: number, to: number, start: number, end: number): boolean {
  for (let m = from; m < to; m++) {
    const quiet = start === end ? false : start < end ? m >= start && m < end : m >= start || m < end;
    if (!quiet) return true;
  }
  return false;
}

/** Las franjas ya silenciadas no se comparan. */
function timeSlot({ slots, quietHours }: SuggestInput): ProactiveSuggestion | null {
  const start = toMin(quietHours.start);
  const end = toMin(quietHours.end);
  const usable = PROACTIVE_SLOTS.flatMap((s) => {
    const cut = slots.find((c) => c.key === s.key);
    return enough(cut) && slotOpen(s.from, s.to, start, end) ? [{ ...s, sent: cut.sent, replied: cut.replied }] : [];
  }).sort(byRate);
  const best = usable[0];
  const worst = usable[usable.length - 1];
  if (!best || !worst || best === worst || !clearlyBetter(best, worst)) return null;

  const side = (s: typeof best) => ({ slot: s.key, sent: s.sent, replied: s.replied });
  return { id: 'time_slot', best: side(best), worst: side(worst), change: null };
}

/** ¿El dueño la descartó hace menos de 30 días? */
export function isSuggestionDismissed(id: ProactiveSuggestionId, dismissed: DismissedSuggestion[] | undefined, now: Date): boolean {
  return (dismissed ?? []).some((d) => d.id === id && now.getTime() - new Date(d.at).getTime() < SUGGESTION_DISMISS_DAYS * 86_400_000);
}

/** Como mucho 2 sugerencias. Ninguna deja una cadencia que `validateCadence` rechace. */
export function suggestTiming(input: SuggestInput): ProactiveSuggestions {
  const base = { sent: input.sent, needed: INSIGHT_MIN_SENT };
  if (input.sent < INSIGHT_MIN_SENT) return { ...base, items: [] };
  const now = input.now ?? new Date();
  const items = [templateOff(input), attempt1Timing(input), timeSlot(input)]
    .filter((s): s is ProactiveSuggestion => s !== null)
    .filter((s) => !isSuggestionDismissed(s.id, input.dismissed, now))
    .filter((s) => !s.change || validateCadence(applySuggestionChange(input.cadence, s.change)).length === 0);
  return { ...base, items: items.slice(0, INSIGHT_MAX_SUGGESTIONS) };
}
