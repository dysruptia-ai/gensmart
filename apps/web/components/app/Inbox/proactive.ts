// web-99: seguimiento proactivo en la Bandeja. Sin JSX: lo usan la burbuja y las pruebas.
import type { MessageMetadata } from './types';

/** Mensaje enviado por el seguimiento proactivo (texto o plantilla): `metadata.proactive = { attempt, followupId }`. */
export function isProactiveMessage(metadata: MessageMetadata | null | undefined): boolean {
  const p = metadata?.proactive;
  return !!p && typeof p === 'object' && typeof (p as { attempt?: unknown }).attempt === 'number';
}
