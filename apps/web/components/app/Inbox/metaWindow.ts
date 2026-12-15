/**
 * Messenger e Instagram en la Bandeja (web-91): qué muestra el cuadro de respuesta según la ventana de Meta.
 * - `null`: nada (otro canal, o menos de 24 h).
 * - `human_agent`: aviso discreto; la respuesta sale con la etiqueta HUMAN_AGENT hasta `closesAt`.
 * - `closed`: el cuadro se reemplaza por un aviso (la nota interna sigue disponible).
 */
import { isMetaWindowChannel, metaMessagingWindow, metaWindowClosesAt } from '@gensmart/shared';

export type MetaComposerNotice =
  | { kind: 'human_agent'; closesAt: string }
  | { kind: 'closed'; reason: '24h' | '7d' };

export function metaComposerNotice(input: {
  channel: string | null | undefined;
  lastCustomerMessageAt: string | null | undefined;
  humanAgentEnabled: boolean;
  /** La API respondió 409 META_WINDOW_CLOSED (el reloj del navegador puede ir atrasado). */
  closedByServer?: boolean;
  now?: number;
}): MetaComposerNotice | null {
  if (!isMetaWindowChannel(input.channel)) return null;
  const window = metaMessagingWindow(input.lastCustomerMessageAt, input.now ?? Date.now());
  // Sin mensaje del cliente o 7 días o más: Meta no permite responder
  if (window === 'closed') return { kind: 'closed', reason: input.lastCustomerMessageAt ? '7d' : '24h' };
  if (input.closedByServer) return { kind: 'closed', reason: input.humanAgentEnabled ? '7d' : '24h' };
  if (window === 'standard') return null;
  if (!input.humanAgentEnabled) return { kind: 'closed', reason: '24h' };
  const closesAt = metaWindowClosesAt(input.lastCustomerMessageAt, true);
  return closesAt ? { kind: 'human_agent', closesAt: closesAt.toISOString() } : { kind: 'closed', reason: '24h' };
}

/** La marca "Agente humano" en la burbuja: el mensaje salió con la etiqueta. */
export function sentWithHumanAgentTag(metadata: Record<string, unknown> | null | undefined): boolean {
  return metadata?.['metaTag'] === 'HUMAN_AGENT';
}
