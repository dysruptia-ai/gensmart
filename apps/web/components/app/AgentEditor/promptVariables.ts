/**
 * web-77: panel "Variables" de la pestaña Prompt. Funciones puras: qué variables se muestran y cómo se
 * inserta una en el cursor sin tocar las marcas de `promptSegments.ts`.
 */
import { CONTACT_VARIABLES, CONTACT_VARIABLES_NOTE, type ConfigVariableSchema } from '@gensmart/shared';
import { editSegment, hasMarkers, showTextSegment, splitPrompt } from './promptSegments';

/** Dónde estaba el cursor. `segment` = índice del segmento de texto; null = el editor sin marcas. */
export interface PromptCursor {
  segment: number | null;
  start: number;
  end: number;
}

export interface InsertResult {
  prompt: string;
  /** Segmento en el que quedó el texto (null = editor sin marcas). */
  segment: number | null;
  /** Posición del cursor después de la variable, dentro de ese bloque. */
  caret: number;
}

function clamp(n: number, max: number): number {
  return Math.max(0, Math.min(Number.isFinite(n) ? n : max, max));
}

function spliceText(text: string, start: number, end: number, token: string): { text: string; caret: number } {
  const a = clamp(start, text.length);
  const b = Math.max(a, clamp(end, text.length));
  return { text: text.slice(0, a) + token + text.slice(b), caret: a + token.length };
}

/**
 * Inserta `token` en el cursor del bloque que tenía el foco. Nunca dentro de una marca: solo se cambia un
 * segmento de texto y el prompt se vuelve a unir con las marcas byte a byte. Sin cursor (ningún bloque tuvo
 * el foco, o el cursor ya no corresponde a un bloque visible), va al final del último bloque editable.
 */
export function insertVariable(prompt: string, cursor: PromptCursor | null, token: string): InsertResult {
  if (!hasMarkers(prompt)) {
    if (cursor && cursor.segment === null) {
      const r = spliceText(prompt, cursor.start, cursor.end, token);
      return { prompt: r.text, segment: null, caret: r.caret };
    }
    return { prompt: prompt + token, segment: null, caret: prompt.length + token.length };
  }
  const segments = splitPrompt(prompt);
  let index = cursor && cursor.segment !== null ? cursor.segment : -1;
  const seg = segments[index];
  if (index < 0 || !seg || seg.kind !== 'text' || !showTextSegment(segments, index)) {
    index = segments.length - 1; // siempre es texto y siempre se muestra
    const last = segments[index];
    const len = last && last.kind === 'text' ? last.text.length : 0;
    cursor = { segment: index, start: len, end: len };
  }
  const target = segments[index];
  const text = target && target.kind === 'text' ? target.text : '';
  const r = spliceText(text, cursor!.start, cursor!.end, token);
  return { prompt: editSegment(segments, index, r.text), segment: index, caret: r.caret };
}

export interface ContactVariableItem {
  token: string;
  description: string;
  example: string;
}

/** Variables del contacto en la forma del idioma de la interfaz (las dos funcionan en el servidor). */
export function contactVariableItems(language: 'es' | 'en'): { items: ContactVariableItem[]; note: string } {
  return {
    items: CONTACT_VARIABLES.map((v) => ({
      token: `{{${language === 'es' ? v.name : v.alias}}}`,
      description: language === 'es' ? v.description_es : v.description_en,
      example: v.example,
    })),
    note: CONTACT_VARIABLES_NOTE[language],
  };
}

export interface ConfigVariableItem {
  token: string;
  label: string;
  /** Valor actual (o el valor por defecto) recortado; '' si está vacío. */
  value: string;
}

export const CONFIG_VALUE_MAX = 40;

export function shortValue(v: unknown, max = CONFIG_VALUE_MAX): string {
  if (v === null || v === undefined) return '';
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/** `{{config.<clave>}}` del esquema efectivo del agente (plantilla + las propias), con su valor. */
export function configVariableItems(
  schema: readonly Pick<ConfigVariableSchema, 'key' | 'label_es' | 'label_en' | 'default'>[],
  values: Record<string, unknown>,
  language: 'es' | 'en'
): ConfigVariableItem[] {
  return schema.map((s) => {
    const raw = values[s.key];
    const value = raw === undefined || raw === null || raw === '' ? s.default : raw;
    return {
      token: `{{config.${s.key}}}`,
      label: (language === 'es' ? s.label_es : s.label_en) || s.key,
      value: shortValue(value),
    };
  });
}
