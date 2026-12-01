/**
 * El prompt compuesto del asistente «Crear agente» (web-53). Objetivo, tono y reglas se escriben DENTRO del
 * prompt, como un bloque visible y editable en la pestaña Prompt:
 *
 *   <base: prompt de la plantilla, el generado con IA o una base corta>
 *
 *   <!-- gensmart:wizard 1a2b3c4d -->
 *   ## Objetivo
 *   …
 *   ## Tono
 *   …
 *   ## Cuándo pedir ayuda a una persona
 *   - …
 *   <!-- /gensmart:wizard -->
 *
 * El número de la marca es una huella (FNV-1a) del prompt completo sin ese número. Si alguien edita el prompt
 * a mano (en el editor), la huella ya no coincide y el asistente deja de reescribirlo. Funciones puras.
 */

export type WizardLang = 'es' | 'en';
export type Tone = 'friendly' | 'formal' | 'direct' | 'enthusiastic';
export const TONES: readonly Tone[] = ['friendly', 'formal', 'direct', 'enthusiastic'];

export interface WizardSections {
  goal: string;
  tone: Tone;
  /** null = sin sección de reglas (el traspaso no quedó activo). */
  rules: string[] | null;
}

const OPEN_RE = /<!-- gensmart:wizard ([0-9a-f]{8}) -->/;
const CLOSE = '<!-- /gensmart:wizard -->';

const HEADINGS: Record<WizardLang, { goal: string; tone: string; rules: string; always: string }> = {
  es: {
    goal: '## Objetivo',
    tone: '## Tono',
    rules: '## Cuándo pedir ayuda a una persona',
    always: 'Cuando el cliente pide hablar con una persona.',
  },
  en: {
    goal: '## Goal',
    tone: '## Tone',
    rules: '## When to ask a person for help',
    always: 'When the customer asks to talk to a person.',
  },
};

export const TONE_LINES: Record<WizardLang, Record<Tone, string>> = {
  es: {
    friendly: 'Habla de tú, con calidez y frases cortas.',
    formal: 'Habla de usted, con respeto y un lenguaje cuidado.',
    direct: 'Ve al grano: respuestas breves y concretas, sin rodeos.',
    enthusiastic: 'Muestra energía y buena actitud, con un tono positivo sin exagerar.',
  },
  en: {
    friendly: 'Be warm and approachable, with short sentences.',
    formal: 'Be polite and professional, with careful language.',
    direct: 'Get to the point: brief, concrete answers.',
    enthusiastic: 'Show energy and a positive attitude, without overdoing it.',
  },
};

/** Base corta para «Desde cero» cuando no se generan instrucciones con IA. */
export function scratchBase(lang: WizardLang, agentName: string): string {
  const name = agentName.trim();
  return lang === 'es'
    ? `Eres ${name || 'un asistente virtual'}, el asistente virtual del negocio. Responde con amabilidad y precisión, solo con información que conozcas. Si no sabes algo, dilo y ofrece ayuda.`
    : `You are ${name || 'a virtual assistant'}, the business's virtual assistant. Answer kindly and accurately, only with information you know. If you don't know something, say so and offer help.`;
}

/** FNV-1a de 32 bits en hexadecimal (8 caracteres). */
export function fingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

const PLACEHOLDER = '<!-- gensmart:wizard -->';

function oneLine(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/** El bloque del asistente, sin la huella todavía. */
function blockBody(lang: WizardLang, s: WizardSections): string {
  const h = HEADINGS[lang];
  const parts: string[] = [];
  const goal = s.goal.trim();
  if (goal) parts.push(`${h.goal}\n${goal}`);
  parts.push(`${h.tone}\n${TONE_LINES[lang][s.tone]}`);
  if (s.rules) {
    const lines = s.rules.map(oneLine).filter(Boolean).map((r) => `- ${r}`);
    lines.push(`- ${h.always}`);
    parts.push(`${h.rules}\n${lines.join('\n')}`);
  }
  return parts.join('\n\n');
}

function seal(unsealed: string): string {
  return unsealed.replace(PLACEHOLDER, `<!-- gensmart:wizard ${fingerprint(unsealed)} -->`);
}

/** Compone el prompt completo: base + bloque del asistente, con la huella. */
export function composePrompt(base: string, lang: WizardLang, s: WizardSections): string {
  const b = base.trim();
  const unsealed = `${b ? `${b}\n\n` : ''}${PLACEHOLDER}\n${blockBody(lang, s)}\n${CLOSE}`;
  return seal(unsealed);
}

export interface ParsedPrompt {
  /** Lo que va antes del bloque (sin espacios al final). */
  base: string;
  /** El bloque existe y la huella coincide: el asistente puede reescribirlo. */
  owned: boolean;
  /** Hay bloque del asistente (aunque se haya editado a mano). */
  hasBlock: boolean;
}

export function parsePrompt(prompt: string): ParsedPrompt {
  const m = OPEN_RE.exec(prompt);
  const closeAt = prompt.lastIndexOf(CLOSE);
  if (!m || closeAt < m.index) return { base: prompt.trimEnd(), owned: false, hasBlock: false };
  const unsealed = prompt.replace(m[0], PLACEHOLDER);
  return { base: prompt.slice(0, m.index).trimEnd(), owned: fingerprint(unsealed) === m[1], hasBlock: true };
}

/**
 * Reescribe las secciones del asistente. Devuelve null si no le toca (el prompt se editó a mano o no tiene el
 * bloque): así nunca se pisa lo que alguien escribió en el editor.
 */
export function rewritePrompt(prompt: string, lang: WizardLang, s: WizardSections): string | null {
  const p = parsePrompt(prompt);
  if (!p.owned) return null;
  return composePrompt(p.base, lang, s);
}

/** Lee del bloque lo que el asistente escribió (para volver a un paso después de recargar). */
export function readSections(prompt: string): Partial<WizardSections> & { lang?: WizardLang } {
  const m = OPEN_RE.exec(prompt);
  const closeAt = prompt.lastIndexOf(CLOSE);
  if (!m || closeAt < m.index) return {};
  const block = prompt.slice(m.index + m[0].length, closeAt);
  const out: Partial<WizardSections> & { lang?: WizardLang } = { rules: null };
  for (const lang of ['es', 'en'] as const) {
    const h = HEADINGS[lang];
    if (!block.includes(h.tone)) continue;
    out.lang = lang;
    const sections = splitSections(block);
    const goal = sections.get(h.goal);
    if (goal !== undefined) out.goal = goal;
    const toneText = sections.get(h.tone);
    const tone = TONES.find((x) => TONE_LINES.es[x] === toneText || TONE_LINES.en[x] === toneText);
    if (tone) out.tone = tone;
    const rules = sections.get(h.rules);
    if (rules !== undefined) {
      out.rules = rules
        .split('\n')
        .map((l) => l.replace(/^-\s*/, '').trim())
        .filter((l) => l && l !== h.always);
    }
    break;
  }
  return out;
}

function splitSections(block: string): Map<string, string> {
  const map = new Map<string, string>();
  let current: string | null = null;
  let buf: string[] = [];
  const flush = () => {
    if (current) map.set(current, buf.join('\n').trim());
  };
  for (const line of block.split('\n')) {
    if (line.startsWith('## ')) {
      flush();
      current = line.trim();
      buf = [];
    } else buf.push(line);
  }
  flush();
  return map;
}

// ── Preguntas frecuentes (un .md en la base de conocimiento) ─────────────────

export interface FaqPair {
  question: string;
  answer: string;
}

export const FAQ_FILENAMES = ['preguntas-frecuentes.md', 'faq.md'] as const;
export function faqFilename(lang: WizardLang): string {
  return lang === 'es' ? FAQ_FILENAMES[0] : FAQ_FILENAMES[1];
}

/** "## Pregunta\nRespuesta", separadas por una línea en blanco. Los pares vacíos se omiten. */
export function composeFaq(pairs: readonly FaqPair[]): string {
  const blocks = pairs
    .map((p) => ({ q: oneLine(p.question), a: p.answer.trim() }))
    .filter((p) => p.q && p.a)
    .map((p) => {
      // Una línea de la respuesta que empezara con "#" se leería como otra pregunta
      const answer = p.a
        .split('\n')
        .map((l) => l.replace(/^\s*#+\s*/, ''))
        .join('\n');
      return `## ${p.q}\n${answer}`;
    });
  return blocks.length ? `${blocks.join('\n\n')}\n` : '';
}

export function parseFaq(text: string): FaqPair[] {
  const pairs: FaqPair[] = [];
  let current: FaqPair | null = null;
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    if (line.startsWith('## ')) {
      if (current) pairs.push(current);
      current = { question: line.slice(3).trim(), answer: '' };
    } else if (current) {
      current.answer += (current.answer ? '\n' : '') + line;
    }
  }
  if (current) pairs.push(current);
  return pairs.map((p) => ({ question: p.question, answer: p.answer.trim() })).filter((p) => p.question);
}

/** Pares con solo una de las dos partes (no se pueden guardar). */
export function incompleteFaq(pairs: readonly FaqPair[]): number[] {
  return pairs.flatMap((p, i) => (!!p.question.trim() !== !!p.answer.trim() ? [i] : []));
}
