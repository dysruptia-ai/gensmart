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

export const DEFAULT_PROACTIVE_QUIET_HOURS = { start: '20:00', end: '08:00' } as const;

/** Lo que acepta PUT /api/agents/:id/proactive. */
export const proactiveConfigSchema = z
  .object({
    enabled: z.boolean(),
    objective: z.enum(PROACTIVE_OBJECTIVES),
    preset: z.enum(PROACTIVE_OBJECTIVES).optional(),
    quiet_hours: proactiveQuietHoursSchema.optional(),
    template_id: z.string().uuid().nullable().optional(),
  })
  .strict();

export type ProactiveConfigInput = z.infer<typeof proactiveConfigSchema>;

export interface ProactiveConfig {
  enabled: boolean;
  objective: ProactiveObjective;
  preset: ProactivePreset;
  quiet_hours: { start: string; end: string };
  template_id: string | null;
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
  const qh = proactiveQuietHoursSchema.safeParse(o['quiet_hours']);
  return {
    enabled: o['enabled'] === true,
    objective,
    preset,
    quiet_hours: qh.success ? qh.data : { ...DEFAULT_PROACTIVE_QUIET_HOURS },
    template_id: typeof o['template_id'] === 'string' ? o['template_id'] : null,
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
