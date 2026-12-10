/**
 * web-76: el editor de Prompt no muestra las marcas técnicas (`<!-- gensmart:wizard … -->`,
 * `<!-- gensmart:training … -->`). El prompt se parte en segmentos: texto editable y marcas que se guardan
 * tal cual (con hasta dos saltos de línea antes y uno después). Unir los segmentos devuelve el prompt exacto, así
 * que guardar, publicar y "Volver a esta" conservan las marcas, y Entrenamiento sigue encontrando su bloque.
 * Funciones puras.
 */

export type PromptSection = 'wizard' | 'training';

export type PromptSegment =
  | { kind: 'text'; text: string; /** Sección en la que está el texto, o null fuera de las marcas. */ section: PromptSection | null }
  | { kind: 'marker'; raw: string; section: PromptSection; edge: 'open' | 'close' };

const MARKER_RE = /\n{0,2}<!-- (\/?)gensmart:(wizard|training)(?: [0-9a-f]{8})? -->\n?/g;

/** Parte el prompt. `joinPrompt(splitPrompt(p)) === p` para cualquier texto. */
export function splitPrompt(prompt: string): PromptSegment[] {
  const out: PromptSegment[] = [];
  let section: PromptSection | null = null;
  let last = 0;
  for (const m of prompt.matchAll(MARKER_RE)) {
    const at = m.index ?? 0;
    out.push({ kind: 'text', text: prompt.slice(last, at), section });
    const edge = m[1] === '/' ? 'close' : 'open';
    const kind = m[2] as PromptSection;
    out.push({ kind: 'marker', raw: m[0], section: kind, edge });
    section = edge === 'open' ? kind : null;
    last = at + m[0].length;
  }
  out.push({ kind: 'text', text: prompt.slice(last), section });
  return out;
}

export function joinPrompt(segments: readonly PromptSegment[]): string {
  return segments.map((s) => (s.kind === 'text' ? s.text : s.raw)).join('');
}

export function hasMarkers(prompt: string): boolean {
  // sin la bandera g: test() con /g deja lastIndex movido y matchAll lo copiaría
  return new RegExp(MARKER_RE.source).test(prompt);
}

/** Cambia el texto del segmento `index` (solo texto: las marcas no se tocan) y devuelve el prompt unido. */
export function editSegment(segments: readonly PromptSegment[], index: number, text: string): string {
  return joinPrompt(segments.map((s, i) => (i === index && s.kind === 'text' ? { ...s, text } : s)));
}

/**
 * ¿Se muestra el cuadro de este texto? Siempre el primero y el último; los de dentro de una sección
 * también. Un texto vacío entre dos secciones (solo separaba las marcas) no.
 */
export function showTextSegment(segments: readonly PromptSegment[], index: number): boolean {
  const s = segments[index];
  if (!s || s.kind !== 'text') return false;
  if (index === 0 || index === segments.length - 1 || s.section !== null) return true;
  return s.text.trim() !== '';
}
