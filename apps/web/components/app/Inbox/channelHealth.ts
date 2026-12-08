import type { InboxCounts } from './types';

/**
 * web-71: el estado del chip de un canal en el riel.
 * - `ok`: sin fallas.
 * - `partial`: falla algún agente pero otros del canal están sanos (se muestra el número y una marca).
 * - `offline`: fallan todos, o no llegó `channelAgents` y hay alguna falla (como antes de web-71).
 */
export type ChannelChipState = { kind: 'ok' } | { kind: 'partial'; failing: number; total: number } | { kind: 'offline' };

export function channelChipState(counts: Pick<InboxCounts, 'channelIssues' | 'channelAgents'> | null | undefined, channel: string): ChannelChipState {
  const failing = new Set(
    (counts?.channelIssues ?? []).filter((i) => i.kind === 'disconnected' && i.channel === channel).map((i) => i.agentId),
  ).size;
  if (failing === 0) return { kind: 'ok' };
  if (!counts?.channelAgents) return { kind: 'offline' };
  const total = counts.channelAgents.find((c) => c.channel === channel)?.agents ?? 0;
  return failing < total ? { kind: 'partial', failing, total } : { kind: 'offline' };
}
