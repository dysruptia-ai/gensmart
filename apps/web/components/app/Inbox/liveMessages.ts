/**
 * web-76: mensajes que llegan en vivo (`message:new`). Se deduplican por id: el mismo mensaje puede
 * llegar por la sala de la organización y por la de la conversación, o ya estar en el hilo cargado.
 * Los que llegan sin id (normalizeIncoming les inventa uno `ws-…`) se cruzan por rol y texto con los
 * recientes, y el que llega después con el id de la fila reemplaza al provisional.
 */
import type { ThreadMessage } from './types';

export const PROVISIONAL_PREFIX = 'ws-';
const RECENT = 20;

const isProvisional = (m: ThreadMessage): boolean => m.id.startsWith(PROVISIONAL_PREFIX);
const same = (a: ThreadMessage, b: ThreadMessage): boolean => a.role === b.role && a.content === b.content;

export interface MergeResult {
  messages: ThreadMessage[];
  /** Ids de mensajes propios ("enviando") que el eco reemplazó. */
  replacedPending: string[];
}

export function mergeIncomingMessages(prev: ThreadMessage[], incoming: ThreadMessage[]): MergeResult {
  let next = prev;
  const replacedPending: string[] = [];
  const seen = new Set(prev.map((m) => m.id));
  for (const msg of incoming) {
    if (seen.has(msg.id)) continue;
    const from = Math.max(0, next.length - RECENT);
    const recentIndex = (pred: (m: ThreadMessage) => boolean): number => {
      for (let i = next.length - 1; i >= from; i--) if (pred(next[i]!)) return i;
      return -1;
    };
    if (isProvisional(msg)) {
      // Sin id: si ya está (con su id o como otro provisional), no se repite
      if (recentIndex((m) => !m.delivery && same(m, msg)) >= 0) continue;
      next = [...next, msg];
      seen.add(msg.id);
      continue;
    }
    // El eco de un mensaje propio reemplaza al que se estaba enviando
    const tmpIndex =
      msg.role === 'human' ? next.findIndex((m) => m.delivery === 'sending' && m.role === 'human' && m.content === msg.content) : -1;
    // La fila real reemplaza a la copia provisional que llegó antes sin id
    const provIndex = tmpIndex >= 0 ? -1 : recentIndex((m) => isProvisional(m) && same(m, msg));
    const at = tmpIndex >= 0 ? tmpIndex : provIndex;
    if (at >= 0) {
      if (tmpIndex >= 0) replacedPending.push(next[tmpIndex]!.id);
      next = next.map((m, i) => (i === at ? msg : m));
    } else {
      next = [...next, msg];
    }
    seen.add(msg.id);
  }
  return { messages: next, replacedPending };
}
