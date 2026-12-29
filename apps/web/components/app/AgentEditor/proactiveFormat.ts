/**
 * web-99: lógica pura de la pestaña "Seguimiento proactivo" (probada en proactiveFormat.test.ts).
 */
import { appointmentTemplateVariable, type ProactiveObjective, type ProactiveSuggestion } from '@gensmart/shared';
import { rateText } from '@/lib/proactive-results';

export interface ProactiveTemplate {
  id: string;
  name: string;
  title: string | null;
  language: string;
  category: string | null;
  status: string;
  supported: boolean;
  params?: Array<{ name: string }>;
}

/** Las plantillas que sirven para el tercer intento: aprobadas por Meta y que GenSmart puede enviar. */
export function usableTemplates(templates: ProactiveTemplate[]): ProactiveTemplate[] {
  return templates.filter((t) => t.status === 'APPROVED' && t.supported);
}

/** web-104: las que sirven para recordar una cita: de Utilidad y con variables que se llenan con los datos de la cita. */
export function reminderTemplates(templates: ProactiveTemplate[]): ProactiveTemplate[] {
  return usableTemplates(templates).filter((t) => t.category === 'UTILITY' && (t.params ?? []).every((p) => appointmentTemplateVariable(p.name) !== null));
}

/** web-104: contadores de recordatorios de los últimos 30 días (`appointments` de GET /proactive/metrics). */
export interface AppointmentMetrics {
  sent: number;
  confirmed: number;
  changeRequested: number;
  rescheduled: number;
  noReply: number;
  skipped: { total: number; byReason: Record<string, number> };
}
export const APPOINTMENT_COUNTERS = ['sent', 'confirmed', 'changeRequested', 'rescheduled', 'noReply'] as const;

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

export function metricsList(m: { sent: number; replied: number; skippedByAi: number; optedOut: number; retried?: number; withData?: number; goalReached?: number; requestedOutside?: number }): Array<{
  key: 'sent' | 'replied' | 'skippedByAi' | 'optedOut' | 'goalReached' | 'requestedOutside' | 'retried' | 'withData';
  value: number;
}> {
  return [
    { key: 'sent', value: m.sent },
    { key: 'replied', value: m.replied },
    { key: 'skippedByAi', value: m.skippedByAi },
    { key: 'optedOut', value: m.optedOut },
    // web-102b: una API anterior no la manda
    ...(m.goalReached === undefined ? [] : [{ key: 'goalReached' as const, value: m.goalReached }]),
    // web-104b: una API anterior no la manda
    ...(m.requestedOutside === undefined ? [] : [{ key: 'requestedOutside' as const, value: m.requestedOutside }]),
    { key: 'retried', value: m.retried ?? 0 },
    // web-101: una API anterior no la manda
    ...(m.withData === undefined ? [] : [{ key: 'withData' as const, value: m.withData }]),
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

/** web-102b: lo que ya cumplió el cliente (cita o pedido). */
/** web-110: el agente ya le envió un link de compra: un solo mensaje más, sin ofrecer productos. */
export interface ProactivePurchaseLink {
  source: 'tool' | 'url' | 'followup';
  /** La herramienta que lo devolvió o el link sin parámetros. */
  detail: string | null;
  at: string;
}

export interface ProactiveGoal {
  kind: 'appointment' | 'order' | 'self_reported_purchase';
  at: string;
  /** Zona del calendario de la cita; null = la de la organización. */
  timezone: string | null;
}

/** "23 dic, 2:00 p. m." / "Dec 23, 2:00 PM" en la zona dada. */
export function goalWhen(goal: ProactiveGoal, language: string, orgTimezone: string | undefined): string {
  const es = language === 'es';
  const at = new Date(goal.at);
  const timeZone = goal.timezone ?? orgTimezone;
  const day = new Intl.DateTimeFormat(es ? 'es-ES' : 'en-US', { day: 'numeric', month: 'short', timeZone }).format(at);
  const time = new Intl.DateTimeFormat(es ? 'es-CO' : 'en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone }).format(at);
  return `${day}, ${time}`;
}

/** web-99e: un solo punto al final aunque la hora termine en "a. m." / "p. m." ("8:00 a. m.." → "8:00 a. m."). */
export function noDoubleDot(text: string): string {
  return text.replace(/\.\.$/, '.').replace(/\.\.(\s)/g, '.$1');
}

// ── Consultas con las herramientas del agente (web-101) ──

export interface ProactiveTool {
  kind: 'agenda' | 'dropi' | 'mcp';
  /** Nombre original de la herramienta. */
  tool: string;
  server: string | null;
}

export type ProactiveToolSummary =
  | { type: 'slots'; date: string; slots: string[]; more?: number }
  | { type: 'products'; items: Array<{ name: string; price: string | null; stock: string | null }> }
  | { type: 'order'; status: string | null; total: string | null }
  | { type: 'shipping'; shipping: string | null; total: string | null };

export interface ProactiveToolRun extends ProactiveTool {
  /** false: error, sin respuesta a tiempo o sin datos. */
  ok: boolean;
  summary: ProactiveToolSummary | null;
}

type Translate = (key: string, params?: Record<string, string | number>) => string;
const TOOLS = 'agentEditor.proactive.tools';

/** Nombre para el dueño: el traducido si lo conocemos; si no, el del servidor sin guiones ("list carriers"). */
export function toolName(tool: ProactiveTool, t: Translate): string {
  const key = `${TOOLS}.names.${tool.tool}`;
  const known = t(key);
  const name = known === key ? tool.tool.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase() : known;
  return tool.server ? `${tool.server}: ${name}` : name;
}

/** La lista de la pestaña, sin repetidos. */
export function toolLabels(tools: ProactiveTool[], t: Translate): string[] {
  return [...new Set(tools.map((x) => toolName(x, t)))];
}

/** Lo que devolvió una consulta, en una línea. */
export function toolRunText(run: ProactiveToolRun, t: Translate): string {
  if (!run.ok) return t(`${TOOLS}.runFailed`);
  const s = run.summary;
  if (!s) return t(`${TOOLS}.runOk`);
  if (s.type === 'slots') {
    const more = s.more ? ` ${t(`${TOOLS}.runMoreSlots`, { more: s.more })}` : '';
    return s.slots.length ? t(`${TOOLS}.runSlots`, { date: s.date, slots: s.slots.join(', ') + more }) : t(`${TOOLS}.runNoSlots`, { date: s.date });
  }
  if (s.type === 'products') {
    return s.items
      .map((p) => [p.name, p.price, p.stock === null ? null : t(`${TOOLS}.runStock`, { stock: p.stock })].filter((x) => x !== null).join(' · '))
      .join('; ');
  }
  const parts =
    s.type === 'order'
      ? [s.status, s.total === null ? null : t(`${TOOLS}.runTotal`, { total: s.total })]
      : [s.shipping === null ? null : t(`${TOOLS}.runShipping`, { shipping: s.shipping }), s.total === null ? null : t(`${TOOLS}.runTotal`, { total: s.total })];
  return parts.filter((x) => x !== null).join(' · ');
}

// ── Sugerencias de tiempos (web-103) ──

const SUGGEST = 'agentEditor.proactive.suggestions';

/** El dato que justifica la sugerencia y lo que propone (null: solo informa). */
export function suggestionText(s: ProactiveSuggestion, t: Translate, language: string): { evidence: string; advice: string | null } {
  const rate = (r: { sent: number; replied: number }) => rateText(r, language);
  const time = (min: number) => {
    const d = shortDuration(min);
    return t(`agentEditor.proactive.units.${d.unit}`, { count: d.value });
  };
  if (s.id === 'template_off') {
    return { evidence: t(`${SUGGEST}.templateOff`, { replied: s.current.replied, sent: s.current.sent }), advice: t(`${SUGGEST}.templateOffAdvice`) };
  }
  if (s.id === 'attempt1_timing') {
    const params = { better: rate(s.better), current: rate(s.current), betterTime: time(s.better.min), currentTime: time(s.current.min) };
    return {
      evidence: t(`${SUGGEST}.${s.basis === 'range' ? 'attempt1Range' : 'attempt1Second'}`, params),
      advice: t(`${SUGGEST}.attempt1Advice`, { time: time(s.change.attempt1 ?? s.better.min) }),
    };
  }
  return {
    evidence: t(`${SUGGEST}.timeSlot`, {
      best: rate(s.best),
      bestSlot: t(`${SUGGEST}.bestSlot.${s.best.slot}`),
      worst: rate(s.worst),
      worstSlot: t(`${SUGGEST}.worstSlot.${s.worst.slot}`),
    }),
    advice: null,
  };
}
