/**
 * Messenger e Instagram (web-91): la ventana para responder.
 * - `standard`: menos de 24 h desde el último mensaje del cliente → se responde como siempre (`RESPONSE`).
 * - `human_agent`: de 24 h a menos de 7 días → solo una persona, con la etiqueta `HUMAN_AGENT` de Meta.
 * - `closed`: 7 días o más, o el cliente nunca escribió → Meta no permite responder.
 * Funciones puras: las usan la API y la web.
 */

export type MetaMessagingWindow = 'standard' | 'human_agent' | 'closed';

export const META_STANDARD_WINDOW_HOURS = 24;
export const META_HUMAN_AGENT_WINDOW_DAYS = 7;
const HOUR_MS = 60 * 60 * 1000;
const STANDARD_MS = META_STANDARD_WINDOW_HOURS * HOUR_MS;
const HUMAN_AGENT_MS = META_HUMAN_AGENT_WINDOW_DAYS * 24 * HOUR_MS;

type Instant = string | number | Date | null | undefined;

function toMs(value: Instant): number | null {
  if (value === null || value === undefined || value === '') return null;
  const at = new Date(value).getTime();
  return Number.isFinite(at) ? at : null;
}

/** En qué ventana está la conversación. Justo a las 24 h ya es `human_agent`; justo a los 7 días, `closed`. */
export function metaMessagingWindow(lastCustomerMessageAt: Instant, now: number | Date = Date.now()): MetaMessagingWindow {
  const at = toMs(lastCustomerMessageAt);
  if (at === null) return 'closed';
  const current = typeof now === 'number' ? now : now.getTime();
  const elapsed = current - at;
  if (elapsed < STANDARD_MS) return 'standard';
  if (elapsed < HUMAN_AGENT_MS) return 'human_agent';
  return 'closed';
}

/**
 * Hasta cuándo se puede responder: con `humanAgent` (interruptor encendido) a los 7 días, si no a las 24 h.
 * null si no hay mensaje del cliente o la fecha no es válida.
 */
export function metaWindowClosesAt(lastCustomerMessageAt: Instant, humanAgent = true): Date | null {
  const at = toMs(lastCustomerMessageAt);
  if (at === null) return null;
  return new Date(at + (humanAgent ? HUMAN_AGENT_MS : STANDARD_MS));
}

/** Los canales de Meta con esta regla (WhatsApp tiene la suya, en `whatsapp.ts`). */
export function isMetaWindowChannel(channel: string | null | undefined): channel is 'facebook' | 'instagram' {
  return channel === 'facebook' || channel === 'instagram';
}

export type MetaSendMode = 'standard' | 'human_agent' | 'blocked';

/** Cómo sale una respuesta de una persona: el interruptor apagado trata `human_agent` como cerrada. */
export function metaSendMode(window: MetaMessagingWindow, humanAgentEnabled: boolean): MetaSendMode {
  if (window === 'standard') return 'standard';
  if (window === 'human_agent' && humanAgentEnabled) return 'human_agent';
  return 'blocked';
}
