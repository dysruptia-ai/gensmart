/**
 * web-98: seguimiento proactivo ("Seguimiento proactivo" en la UI; `agent_followups` / `proactive_*` en el
 * código). Configuración por agente, objetivos, presets y cadencia. Puro: lo usan la API y la web.
 */
import { z } from 'zod';

export const PROACTIVE_OBJECTIVES = ['scheduling', 'sales', 'dropshipping', 'leads', 'other'] as const;
export type ProactiveObjective = (typeof PROACTIVE_OBJECTIVES)[number];
/** Los presets de cadencia tienen los mismos nombres que los objetivos. */
export type ProactivePreset = ProactiveObjective;

export const PROACTIVE_MAX_ATTEMPTS = 3;
/** Al menos 1 h entre un intento y el siguiente. */
export const PROACTIVE_MIN_GAP_MS = 60 * 60 * 1000;
/** El horario inteligente ("escríbeme el lunes") solo se acepta hasta 14 días adelante. */
export const PROACTIVE_SMART_MAX_MS = 14 * 24 * 60 * 60 * 1000;

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const proactiveQuietHoursSchema = z
  .object({
    start: z.string().regex(HH_MM, 'HH:MM'),
    end: z.string().regex(HH_MM, 'HH:MM'),
  })
  .strict();

// ── web-102: atribución de resultados ──

/** Un resultado se le atribuye al último seguimiento enviado antes de él, hasta estos días después. */
export const PROACTIVE_ATTRIBUTION_DAYS = 7;

/** Monedas del valor estimado (lo que el dueño dice que vale una cita o un lead). */
export const PROACTIVE_CURRENCIES = [
  'COP', 'USD', 'MXN', 'ARS', 'BOB', 'BRL', 'CLP', 'CRC', 'DOP', 'EUR', 'GTQ', 'HNL', 'PEN', 'PYG', 'UYU',
] as const;
export type ProactiveCurrency = (typeof PROACTIVE_CURRENCIES)[number];
/** Las organizaciones no guardan moneda: COP mientras no elijan otra. */
export const DEFAULT_PROACTIVE_CURRENCY: ProactiveCurrency = 'COP';

const estimatedAmount = z.number().positive().max(1_000_000_000).optional();
export const proactiveEstimatedValueSchema = z
  .object({ appointment: estimatedAmount, qualified_lead: estimatedAmount, currency: z.enum(PROACTIVE_CURRENCIES) })
  .strict();
export type ProactiveEstimatedValue = z.infer<typeof proactiveEstimatedValueSchema>;

// ── web-103: sugerencias de tiempos (proactive-insights.ts) ──

export const PROACTIVE_SUGGESTION_IDS = ['template_off', 'attempt1_timing', 'time_slot'] as const;
export type ProactiveSuggestionId = (typeof PROACTIVE_SUGGESTION_IDS)[number];

const dismissedSuggestionSchema = z.object({ id: z.enum(PROACTIVE_SUGGESTION_IDS), at: z.string().datetime({ offset: true }) });

// ── web-104: citas (recordatorio al cliente y oferta para reagendar) ──

/** Momentos del recordatorio, en horas antes de la cita. */
export const APPOINTMENT_REMINDER_OFFSETS_H = [24, 2] as const;

export const proactiveAppointmentsSchema = z
  .object({
    /** Recordar la cita al cliente. */
    remind: z.boolean(),
    remind_offsets_h: z.array(z.union([z.literal(24), z.literal(2)])).max(APPOINTMENT_REMINDER_OFFSETS_H.length),
    /** Plantilla de Utilidad para WhatsApp fuera de las 24 h. */
    template_id: z.string().uuid().nullable(),
    /** Si el negocio cancela desde el panel, ofrecer dos horarios. */
    offer_reschedule: z.boolean(),
  })
  .strict()
  .refine((v) => !v.remind || v.remind_offsets_h.length > 0, { message: 'Pick at least one reminder time', path: ['remind_offsets_h'] });

export type ProactiveAppointmentsConfig = z.infer<typeof proactiveAppointmentsSchema>;

/** Lo que ve quien nunca tocó la sección: todo apagado, 24 h marcado. */
export const DEFAULT_PROACTIVE_APPOINTMENTS: ProactiveAppointmentsConfig = {
  remind: false,
  remind_offsets_h: [24],
  template_id: null,
  offer_reschedule: false,
};

/** ¿La sección "Citas" hace algo en este agente? */
export function appointmentsActive(config: { appointments?: ProactiveAppointmentsConfig }): boolean {
  return !!config.appointments && (config.appointments.remind || config.appointments.offer_reschedule);
}

export type AppointmentTemplateVariable = 'contact' | 'agent' | 'company' | 'date' | 'time' | 'service';

const APPOINTMENT_TEMPLATE_VARIABLES: Record<AppointmentTemplateVariable, readonly string[]> = {
  contact: ['nombre', 'first_name', 'name'],
  agent: ['agente', 'agent_name', 'agent'],
  company: ['empresa', 'company', 'company_name'],
  date: ['fecha', 'date', 'dia', 'day'],
  time: ['hora', 'time'],
  service: ['servicio', 'service', 'cita', 'appointment'],
};

/** Con qué dato de la cita se llena una variable de la plantilla del recordatorio; null = no se sabe llenar. */
export function appointmentTemplateVariable(name: string): AppointmentTemplateVariable | null {
  for (const [kind, names] of Object.entries(APPOINTMENT_TEMPLATE_VARIABLES)) {
    if (names.includes(name)) return kind as AppointmentTemplateVariable;
  }
  return null;
}

export const DEFAULT_PROACTIVE_QUIET_HOURS = { start: '20:00', end: '08:00' } as const;

/** Lo que acepta PUT /api/agents/:id/proactive. */
export const proactiveConfigSchema = z
  .object({
    enabled: z.boolean(),
    objective: z.enum(PROACTIVE_OBJECTIVES),
    preset: z.enum(PROACTIVE_OBJECTIVES).optional(),
    quiet_hours: proactiveQuietHoursSchema.optional(),
    template_id: z.string().uuid().nullable().optional(),
    // web-99b: tiempos del preset de su objetivo o personalizados (validados con validateCadence)
    cadence_mode: z.enum(['preset', 'custom']).optional(),
    custom_cadence: z.unknown().optional(),
    // web-101: datos reales con las herramientas de consulta del agente
    use_tools: z.boolean().optional(),
    // web-102: cuánto vale una cita o un lead para el negocio; null lo quita, sin el campo se conserva
    estimated_value: proactiveEstimatedValueSchema.nullable().optional(),
    // web-104: recordatorios de citas; sin el campo se conserva lo guardado
    appointments: proactiveAppointmentsSchema.optional(),
  })
  .strict();

export type ProactiveConfigInput = z.infer<typeof proactiveConfigSchema>;

export interface ProactiveConfig {
  enabled: boolean;
  objective: ProactiveObjective;
  preset: ProactivePreset;
  quiet_hours: { start: string; end: string };
  template_id: string | null;
  /** web-99b: 'preset' = los tiempos de su objetivo (Admin o código); 'custom' = `custom_cadence`. */
  cadence_mode: 'preset' | 'custom';
  custom_cadence: ProactiveCadence | null;
  /** web-101: consultar con las herramientas del agente (nunca escribir). Encendido salvo que se apague. */
  use_tools: boolean;
  /** web-102: solo está si el dueño definió al menos un valor. */
  estimated_value?: ProactiveEstimatedValue;
  /** web-103: sugerencias de tiempos descartadas (vuelven a los 30 días). Solo está si hay alguna. */
  dismissed_suggestions?: Array<{ id: ProactiveSuggestionId; at: string }>;
  /** web-104: solo está si alguien guardó la sección "Citas". */
  appointments?: ProactiveAppointmentsConfig;
}

/** La configuración guardada (JSONB, puede venir vacía o vieja) con los valores por defecto. */
export function normalizeProactiveConfig(raw: unknown): ProactiveConfig {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const objective = (PROACTIVE_OBJECTIVES as readonly string[]).includes(String(o['objective']))
    ? (o['objective'] as ProactiveObjective)
    : 'other';
  const preset = (PROACTIVE_OBJECTIVES as readonly string[]).includes(String(o['preset']))
    ? (o['preset'] as ProactivePreset)
    : objective;
  const estimated = proactiveEstimatedValueSchema.safeParse(o['estimated_value']);
  const hasEstimate = estimated.success && (estimated.data.appointment !== undefined || estimated.data.qualified_lead !== undefined);
  const dismissed = (Array.isArray(o['dismissed_suggestions']) ? o['dismissed_suggestions'] : []).flatMap((d: unknown) => {
    const parsed = dismissedSuggestionSchema.safeParse(d);
    return parsed.success ? [parsed.data] : [];
  });
  const qh = proactiveQuietHoursSchema.safeParse(o['quiet_hours']);
  const appointments = proactiveAppointmentsSchema.safeParse(o['appointments']);
  return {
    enabled: o['enabled'] === true,
    objective,
    preset,
    quiet_hours: qh.success ? qh.data : { ...DEFAULT_PROACTIVE_QUIET_HOURS },
    template_id: typeof o['template_id'] === 'string' ? o['template_id'] : null,
    cadence_mode: o['cadence_mode'] === 'custom' ? 'custom' : 'preset',
    custom_cadence: parseCadence(o['custom_cadence']),
    use_tools: o['use_tools'] !== false,
    ...(hasEstimate ? { estimated_value: estimated.data } : {}),
    ...(dismissed.length ? { dismissed_suggestions: dismissed } : {}),
    ...(appointments.success
      ? { appointments: { ...appointments.data, remind_offsets_h: APPOINTMENT_REMINDER_OFFSETS_H.filter((h) => appointments.data.remind_offsets_h.includes(h)) } }
      : {}),
  };
}

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/**
 * Cadencia (B.3 del plan). El intento 1 cuenta desde la última respuesta del agente; los intentos 2 y 3,
 * desde el último mensaje del cliente (el 2 cae cerca del cierre de la ventana de 24 h).
 */
export const PROACTIVE_CADENCE: Record<ProactivePreset, readonly [number, number, number]> = {
  scheduling: [1 * HOUR, 20 * HOUR, 3 * DAY],
  sales: [45 * MIN, 20 * HOUR, 2 * DAY],
  dropshipping: [25 * MIN, 4 * HOUR, 1 * DAY],
  leads: [4 * HOUR, 22 * HOUR, 5 * DAY],
  other: [2 * HOUR, 20 * HOUR, 3 * DAY],
};

/** Canales con seguimiento proactivo en esta versión (email queda fuera). */
export const PROACTIVE_CHANNELS = ['whatsapp', 'instagram', 'facebook', 'web', 'telegram'] as const;

export function isProactiveChannel(channel: string | null | undefined): boolean {
  return !!channel && (PROACTIVE_CHANNELS as readonly string[]).includes(channel);
}

/**
 * web-99: ¿el texto de un botón de respuesta rápida es un "no" claro? ("No, gracias", "No me interesa",
 * "Stop", "No more messages"…). Se usa para el opt-out por botón de las plantillas del seguimiento.
 */
export function isOptOutButtonText(text: string | null | undefined): boolean {
  const t = (text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t) return false;
  const patterns = [
    /^no$/,
    /^no gracias$/,
    /^no me interesa( mas)?$/,
    /^ya no me interesa$/,
    /^no quiero (recibir )?(mas )?(mensajes|seguimientos|informacion)?$/,
    /^no (me )?escrib(an|as) mas$/,
    /^no mas mensajes$/,
    /^stop$/,
    /^parar$/,
    /^baja$/,
    /^darme de baja$/,
    /^unsubscribe$/,
    /^no thanks?( you)?$/,
    /^not interested$/,
    /^no more messages$/,
  ];
  return patterns.some((p) => p.test(t));
}

// ── web-99b: cadencia editable (Admin y "Personalizado" por agente) ──────────────────────────────

/** Todo en minutos. `null` = ese intento no se envía. */
export interface ProactiveCadence {
  attempt1: { afterAgentReplyMin: number };
  attempt2: { afterCustomerMin: number } | null;
  attempt3: { afterCustomerMin: number } | null;
}

/**
 * Límites (minutos). Las reglas de Meta: texto libre solo dentro de las 24 h desde el último mensaje del
 * cliente (WhatsApp, Instagram, Messenger); fuera, solo plantillas aprobadas.
 * - Intento 1: 15 min (no presionar) a 22 h (dentro de la ventana, con margen).
 * - Intento 2: al menos 1 h después del 1 (peor caso) y hasta 23 h (1 h de margen antes de cerrar la ventana).
 * - Intento 3: plantilla, de 24 h a 7 días (más tarde ya no es retomar la conversación).
 * - Al menos 1 h entre intentos consecutivos.
 */
export const CADENCE_LIMITS = {
  attempt1: { min: 15, max: 22 * 60 },
  attempt2: { max: 23 * 60 },
  attempt3: { min: 24 * 60, max: 7 * 24 * 60 },
  gap: 60,
} as const;

export type CadenceErrorCode =
  | 'invalid'
  | 'attempt1_min'
  | 'attempt1_max'
  | 'attempt2_gap'
  | 'attempt2_max'
  | 'attempt3_min'
  | 'attempt3_max'
  | 'attempt3_gap';

export interface CadenceError {
  field: 'attempt1' | 'attempt2' | 'attempt3' | 'cadence';
  code: CadenceErrorCode;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** La forma de la cadencia (sin revisar límites); null si no es una cadencia. */
export function parseCadence(raw: unknown): ProactiveCadence | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const a1 = o['attempt1'] as Record<string, unknown> | undefined;
  if (!a1 || !isNum(a1['afterAgentReplyMin'])) return null;
  const step = (v: unknown): { afterCustomerMin: number } | null | undefined => {
    if (v === null) return null;
    if (!v || typeof v !== 'object' || !isNum((v as Record<string, unknown>)['afterCustomerMin'])) return undefined;
    return { afterCustomerMin: (v as { afterCustomerMin: number }).afterCustomerMin };
  };
  const a2 = step(o['attempt2']);
  const a3 = step(o['attempt3']);
  if (a2 === undefined || a3 === undefined) return null;
  return { attempt1: { afterAgentReplyMin: a1['afterAgentReplyMin'] as number }, attempt2: a2, attempt3: a3 };
}

/** Todos los errores de la cadencia (lista vacía = válida). La misma regla en la API, Admin, el motor y la UI. */
export function validateCadence(raw: unknown): CadenceError[] {
  const c = parseCadence(raw);
  if (!c) return [{ field: 'cadence', code: 'invalid' }];
  const errors: CadenceError[] = [];
  const a1 = c.attempt1.afterAgentReplyMin;
  if (!Number.isInteger(a1) || a1 < 0) errors.push({ field: 'attempt1', code: 'invalid' });
  else if (a1 < CADENCE_LIMITS.attempt1.min) errors.push({ field: 'attempt1', code: 'attempt1_min' });
  else if (a1 > CADENCE_LIMITS.attempt1.max) errors.push({ field: 'attempt1', code: 'attempt1_max' });
  if (c.attempt2) {
    const a2 = c.attempt2.afterCustomerMin;
    if (!Number.isInteger(a2) || a2 < 0) errors.push({ field: 'attempt2', code: 'invalid' });
    else if (a2 > CADENCE_LIMITS.attempt2.max) errors.push({ field: 'attempt2', code: 'attempt2_max' });
    // Peor caso: el cliente escribió justo antes de la respuesta del agente (los dos cuentan desde ahí)
    else if (a2 < a1 + CADENCE_LIMITS.gap) errors.push({ field: 'attempt2', code: 'attempt2_gap' });
  }
  if (c.attempt3) {
    const a3 = c.attempt3.afterCustomerMin;
    const prev = c.attempt2 ? c.attempt2.afterCustomerMin : a1;
    if (!Number.isInteger(a3) || a3 < 0) errors.push({ field: 'attempt3', code: 'invalid' });
    else if (a3 < CADENCE_LIMITS.attempt3.min) errors.push({ field: 'attempt3', code: 'attempt3_min' });
    else if (a3 > CADENCE_LIMITS.attempt3.max) errors.push({ field: 'attempt3', code: 'attempt3_max' });
    else if (a3 < prev + CADENCE_LIMITS.gap) errors.push({ field: 'attempt3', code: 'attempt3_gap' });
  }
  return errors;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(Math.round(v), lo), hi);

/**
 * Una cadencia que siempre cumple los límites (datos viejos o editados a mano): ajusta cada valor al rango
 * y la separación de 1 h. Si no tiene forma de cadencia, `fallback`.
 */
export function normalizeCadence(raw: unknown, fallback: ProactiveCadence = DEFAULT_PROACTIVE_CADENCE.other): ProactiveCadence {
  const c = parseCadence(raw);
  if (!c) return fallback;
  const a1 = clamp(c.attempt1.afterAgentReplyMin, CADENCE_LIMITS.attempt1.min, CADENCE_LIMITS.attempt1.max);
  const a2 = c.attempt2 ? clamp(c.attempt2.afterCustomerMin, a1 + CADENCE_LIMITS.gap, CADENCE_LIMITS.attempt2.max) : null;
  const a3 = c.attempt3
    ? clamp(c.attempt3.afterCustomerMin, Math.max(CADENCE_LIMITS.attempt3.min, (a2 ?? a1) + CADENCE_LIMITS.gap), CADENCE_LIMITS.attempt3.max)
    : null;
  return {
    attempt1: { afterAgentReplyMin: a1 },
    attempt2: a2 === null ? null : { afterCustomerMin: a2 },
    attempt3: a3 === null ? null : { afterCustomerMin: a3 },
  };
}

function fromMs([a1, a2, a3]: readonly [number, number, number]): ProactiveCadence {
  return { attempt1: { afterAgentReplyMin: a1 / MIN }, attempt2: { afterCustomerMin: a2 / MIN }, attempt3: { afterCustomerMin: a3 / MIN } };
}

/** Los presets del código (los de web-98), en la forma editable. */
export const DEFAULT_PROACTIVE_CADENCE: Record<ProactivePreset, ProactiveCadence> = {
  scheduling: fromMs(PROACTIVE_CADENCE.scheduling),
  sales: fromMs(PROACTIVE_CADENCE.sales),
  dropshipping: fromMs(PROACTIVE_CADENCE.dropshipping),
  leads: fromMs(PROACTIVE_CADENCE.leads),
  other: fromMs(PROACTIVE_CADENCE.other),
};

/** Los presets de Admin (`proactive_presets`, JSON): cada objetivo normalizado; lo que falte, el del código. */
export function parseAdminPresets(raw: string | null | undefined): Record<ProactivePreset, ProactiveCadence> {
  let o: Record<string, unknown> = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === 'object') o = parsed as Record<string, unknown>;
  } catch {
    o = {};
  }
  const out = { ...DEFAULT_PROACTIVE_CADENCE };
  for (const key of PROACTIVE_OBJECTIVES) {
    if (o[key] !== undefined) out[key] = normalizeCadence(o[key], DEFAULT_PROACTIVE_CADENCE[key]);
  }
  return out;
}

/** Errores de un JSON de presets de Admin, por objetivo (vacío = válido). */
export function validateAdminPresets(raw: unknown): Array<CadenceError & { objective: string }> {
  if (!raw || typeof raw !== 'object') return [{ objective: '*', field: 'cadence', code: 'invalid' }];
  const o = raw as Record<string, unknown>;
  const errors: Array<CadenceError & { objective: string }> = [];
  for (const key of Object.keys(o)) {
    if (!(PROACTIVE_OBJECTIVES as readonly string[]).includes(key)) {
      errors.push({ objective: key, field: 'cadence', code: 'invalid' });
      continue;
    }
    for (const e of validateCadence(o[key])) errors.push({ objective: key, ...e });
  }
  return errors;
}

/** La cadencia en milisegundos por intento (null = intento desactivado). */
export function cadenceOffsetsMs(c: ProactiveCadence): [number, number | null, number | null] {
  return [
    c.attempt1.afterAgentReplyMin * MIN,
    c.attempt2 ? c.attempt2.afterCustomerMin * MIN : null,
    c.attempt3 ? c.attempt3.afterCustomerMin * MIN : null,
  ];
}
