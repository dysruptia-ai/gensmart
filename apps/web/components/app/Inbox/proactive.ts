// web-99: seguimiento proactivo en la Bandeja. Sin JSX: lo usan la burbuja y las pruebas.
import { PROACTIVE_ATTRIBUTION_DAYS } from '@gensmart/shared';
import type { MessageMetadata, ThreadMessage } from './types';

/** Mensaje enviado por el seguimiento proactivo (texto o plantilla): `metadata.proactive = { attempt, followupId }`. */
export function isProactiveMessage(metadata: MessageMetadata | null | undefined): boolean {
  const p = metadata?.proactive;
  return !!p && typeof p === 'object' && typeof (p as { attempt?: unknown }).attempt === 'number';
}

/** web-104: la marca de un mensaje de citas: el recordatorio o la oferta para reagendar una cita que canceló el negocio. */
export function appointmentTag(metadata: MessageMetadata | null | undefined): 'reminder' | 'offer' | null {
  if (metadata?.appointmentReminder) return 'reminder';
  return metadata?.rescheduleOffer ? 'offer' : null;
}

/**
 * web-102: el primer mensaje del cliente después de cada seguimiento (id del mensaje → intento), con la misma
 * regla de los resultados: en los 7 días siguientes y antes del seguimiento que le sigue. `messages` en orden.
 */
export function followupReplies(messages: ThreadMessage[]): Map<string, number> {
  const out = new Map<string, number>();
  let last: { attempt: number; at: number } | null = null;
  for (const m of messages) {
    const at = new Date(m.createdAt).getTime();
    if (m.role === 'assistant' && isProactiveMessage(m.metadata)) {
      // Uno que el canal no entregó no reemplaza al anterior
      if (m.deliveryStatus !== 'failed') last = { attempt: m.metadata.proactive!.attempt, at };
    } else if (m.role === 'user' && last) {
      if (at - last.at <= PROACTIVE_ATTRIBUTION_DAYS * 86_400_000) out.set(m.id, last.attempt);
      last = null;
    }
  }
  return out;
}
