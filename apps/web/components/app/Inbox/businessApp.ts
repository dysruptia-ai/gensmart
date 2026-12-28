// web-97: coexistencia de WhatsApp en la Bandeja. Sin JSX: lo usan la burbuja, el hilo y las pruebas.
import type { ConversationRow, ThreadMessage } from './types';

/** Mensaje del dueño escrito en la app WhatsApp Business (eco o historial importado). */
export function isFromBusinessApp(message: Pick<ThreadMessage, 'role' | 'metadata'>): boolean {
  return message.role === 'human' && message.metadata.source === 'business_app';
}

const IMPORT_ERROR =
  /^\[(?:Mensaje no compatible: (?:errors|unsupported)|Mensaje que Meta no pudo importar|Message that Meta could not import)\]$/;

/** web-106: un mensaje del historial que Meta no pudo sincronizar (también los guardados con el texto viejo). */
export function isImportError(content: string): boolean {
  return IMPORT_ERROR.test(content);
}

/** web-106: `message:update` sobre el último mensaje de la fila (editado o eliminado). Si es otro, queda igual. */
export function updatedLastMessage(
  last: ConversationRow['lastMessage'],
  update: { id: string; content?: string; revoked?: boolean },
): ConversationRow['lastMessage'] {
  if (!last || last.id !== update.id) return last;
  if (update.revoked) return { ...last, content: '', revoked: true };
  return update.content === undefined ? last : { ...last, content: update.content.slice(0, 100) };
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
