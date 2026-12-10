/**
 * web-76: al devolver una conversación al agente se guardan dos cosas: el resumen de la intervención
 * (mensaje `system`, `intervention_summary`) y el evento `released`. En el hilo eran dos líneas, y la
 * del resumen decía "{name} la devolvió al agente" sin nombre. Aquí se juntan: el resumen va dentro del
 * evento (como su nota) y el mensaje suelto se esconde. Vale también para lo ya guardado.
 */
import type { ThreadMessage } from './types';
import type { ThreadEvent } from './useConversationThread';

/** El resumen se guarda antes que el evento (lo que tarda la IA en escribirlo); margen de sobra. */
const BEFORE_MS = 5 * 60 * 1000;
const AFTER_MS = 30 * 1000;

export const isInterventionSummary = (m: ThreadMessage): boolean =>
  m.role === 'system' && m.metadata.type === 'intervention_summary';

export function attachReleaseSummaries(
  messages: ThreadMessage[],
  events: ThreadEvent[],
): { events: ThreadEvent[]; hiddenMessageIds: Set<string> } {
  const summaries = messages.filter(isInterventionSummary);
  const hiddenMessageIds = new Set<string>();
  if (summaries.length === 0) return { events, hiddenMessageIds };
  const released = events
    .filter((e) => e.kind === 'released')
    .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  const notes = new Map<string, string>();
  for (const e of released) {
    const at = new Date(e.at).getTime();
    let best: ThreadMessage | null = null;
    let bestGap = Infinity;
    for (const s of summaries) {
      if (hiddenMessageIds.has(s.id)) continue;
      const gap = at - new Date(s.createdAt).getTime();
      if (gap > BEFORE_MS || gap < -AFTER_MS) continue;
      if (Math.abs(gap) < bestGap) {
        best = s;
        bestGap = Math.abs(gap);
      }
    }
    if (best && best.content.trim()) {
      hiddenMessageIds.add(best.id);
      notes.set(e.id, best.content.trim());
    }
  }
  if (notes.size === 0) return { events, hiddenMessageIds };
  return {
    events: events.map((e) => (notes.has(e.id) && !e.note ? { ...e, note: notes.get(e.id)! } : e)),
    hiddenMessageIds,
  };
}
