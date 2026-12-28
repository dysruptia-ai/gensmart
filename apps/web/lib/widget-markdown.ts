/**
 * web-78: el markdown corto que el widget muestra en los mensajes del agente (títulos `##`/`###`,
 * **negrita**, *cursiva*, `código` y saltos de línea), como datos para dibujarlo con React en vez de HTML
 * (antes: `renderMarkdown` + `dangerouslySetInnerHTML`). Los enlaces se resuelven después, en el texto de
 * cada pieza (lib/linkify), nunca dentro del código.
 */

export type InlinePiece = { kind: 'text' | 'bold' | 'em' | 'code'; text: string };
export interface MarkdownLine {
  heading: boolean;
  pieces: InlinePiece[];
}

// web-106: también `_cursiva_`; una URL se salta entera (sus `_` y `*` no son formato)
const INLINE = /(https?:\/\/[^\s<>"'`*]+)|\*\*(.+?)\*\*|`([^`]+)`|(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)|(?<![\p{L}\p{N}_])_(?![\s_])([^_]+)(?<!\s)_(?![\p{L}\p{N}_])/gu;

export function parseInline(text: string): InlinePiece[] {
  const out: InlinePiece[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m[1] !== undefined) continue;
    const start = m.index ?? 0;
    if (start > last) out.push({ kind: 'text', text: text.slice(last, start) });
    if (m[2] !== undefined) out.push({ kind: 'bold', text: m[2] });
    else if (m[3] !== undefined) out.push({ kind: 'code', text: m[3] });
    else out.push({ kind: 'em', text: m[4] ?? m[5] ?? '' });
    last = start + m[0].length;
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) });
  return out;
}

export function parseWidgetMarkdown(text: string): MarkdownLine[] {
  return text.split('\n').map((raw) => {
    const line = raw.replace(/^([ \t]*)[-*][ \t]+(?=\S)/, '$1• '); // web-106: listas
    const h = /^#{2,3}\s+(.+)$/.exec(line);
    return h ? { heading: true, pieces: parseInline(h[1]!) } : { heading: false, pieces: parseInline(line) };
  });
}
