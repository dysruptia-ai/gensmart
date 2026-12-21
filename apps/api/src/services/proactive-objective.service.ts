/**
 * web-99: "Sugerir desde el prompt" en la pestaña Seguimiento proactivo. Una llamada barata a Haiku 5.5 con
 * el prompt del agente; devuelve el objetivo y una frase de por qué. La persona confirma antes de guardar.
 */
import { z } from 'zod';
import { PROACTIVE_OBJECTIVES, type ProactiveObjective } from '@gensmart/shared';
import { chat, type ChatResponse } from './llm.service';
import { PROACTIVE_DECISION_MODEL, summarizeAgentPrompt } from './proactive-followup.service';

const suggestionSchema = z.object({
  objective: z.enum(PROACTIVE_OBJECTIVES),
  why: z.string().min(1).max(240),
});

export interface ObjectiveSuggestion {
  objective: ProactiveObjective;
  why: string;
}

export type ObjectiveDecider = (params: { system: string; user: string }) => Promise<ChatResponse>;

const defaultDecider: ObjectiveDecider = ({ system, user }) =>
  chat({
    provider: 'anthropic',
    model: PROACTIVE_DECISION_MODEL,
    system,
    messages: [{ role: 'user', content: user }],
    temperature: 0,
    maxTokens: 150,
    disableThinking: true,
  });

let override: ObjectiveDecider | null = null;
/** Solo pruebas. */
export function setObjectiveDeciderForTests(fn: ObjectiveDecider | null): void {
  override = fn;
}

export function buildObjectivePrompt(agentPrompt: string, language: 'es' | 'en'): { system: string; user: string } {
  const system = [
    'You classify what a business assistant is for, to pick its follow-up objective.',
    'Answer ONLY with JSON: {"objective": "scheduling" | "sales" | "dropshipping" | "leads" | "other", "why": string}',
    '- scheduling: books appointments (clinics, salons, services).',
    '- sales: sells products or services online (e-commerce, quotes, checkout).',
    '- dropshipping: confirms cash-on-delivery orders.',
    '- leads: qualifies B2B leads or captures contact details for a sales team.',
    '- other: none of the above.',
    `- "why": one short sentence (max 200 characters) in ${language === 'es' ? 'Spanish (neutral, no voseo)' : 'English'}.`,
  ].join('\n');
  return { system, user: `Assistant instructions:\n${summarizeAgentPrompt(agentPrompt, 6000)}` };
}

export function parseObjectiveSuggestion(raw: string): ObjectiveSuggestion | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = suggestionSchema.safeParse(JSON.parse(raw.slice(start, end + 1)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** null si la IA falla o responde algo que no sirve. */
export async function suggestObjective(agentPrompt: string, language: 'es' | 'en'): Promise<ObjectiveSuggestion | null> {
  try {
    const res = await (override ?? defaultDecider)(buildObjectivePrompt(agentPrompt, language));
    return parseObjectiveSuggestion(res.content);
  } catch (err) {
    console.error('[proactive] Objective suggestion failed:', (err as Error).message);
    return null;
  }
}
