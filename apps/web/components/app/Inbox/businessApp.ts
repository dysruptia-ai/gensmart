// web-97: coexistencia de WhatsApp en la Bandeja. Sin JSX: lo usan la burbuja, el hilo y las pruebas.
import type { ThreadMessage } from './types';

/** Mensaje del dueño escrito en la app WhatsApp Business (eco o historial importado). */
export function isFromBusinessApp(message: Pick<ThreadMessage, 'role' | 'metadata'>): boolean {
  return message.role === 'human' && message.metadata.source === 'business_app';
}

/** El primer mensaje importado de la app, en el orden del hilo: el separador va solo antes de ese. */
export function firstImportedId(messages: ReadonlyArray<Pick<ThreadMessage, 'id' | 'metadata'>>): string | null {
  return messages.find((m) => m.metadata.imported === true)?.id ?? null;
}

/** El aviso "Estás respondiendo desde el celular": solo con la ventana del dueño en el futuro. */
export function ownerActive(humanActiveUntil: string | null | undefined, now: number): boolean {
  if (!humanActiveUntil) return false;
  const at = new Date(humanActiveUntil).getTime();
  return Number.isFinite(at) && at > now;
}
