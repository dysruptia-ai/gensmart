/**
 * web-106: el formato de un mensaje como lo ve el cliente, en datos para dibujarlo con React (sin HTML del
 * contenido). Entiende el de WhatsApp (`*negrita*`, `_cursiva_`, `~tachado~`, `` `código` ``, listas) y el
 * markdown que escribe el modelo (`**negrita**`, `__cursiva__`, `~~tachado~~`, `## título`, `[texto](url)`),
 * que el servidor convierte al enviar por WhatsApp (whatsapp-format.ts). Dentro de una URL no se toca nada.
 */
export type FormatPiece =
  | { kind: 'text' | 'code'; text: string }
  | { kind: 'bold' | 'em' | 'strike'; pieces: FormatPiece[] };

export type FormatBlock =
  | { kind: 'line'; pieces: FormatPiece[] }
  | { kind: 'list'; ordered: boolean; items: { value: number | null; pieces: FormatPiece[] }[] };

export interface FormatOptions {
  /** Qué es `*texto*`: negrita en WhatsApp, cursiva en el chat web (markdown). */
  singleStar?: 'bold' | 'em';
}

const TOKEN = new RegExp(
  [
    '(https?:\\/\\/[^\\s<>"\'`]+)',
    '`([^`]+)`',
    '\\*\\*(?!\\s)([^*]+)(?<!\\s)\\*\\*',
    '(?<![\\p{L}\\p{N}_])__(?!\\s)([^_]+)(?<!\\s)__(?![\\p{L}\\p{N}_])',
    '~~(?!\\s)([^~]+)(?<!\\s)~~',
    '(?<![\\p{L}\\p{N}*])\\*(?!\\s)([^*]+)(?<!\\s)\\*(?![\\p{L}\\p{N}*])',
    '(?<![\\p{L}\\p{N}_])_(?!\\s)([^_]+)(?<!\\s)_(?![\\p{L}\\p{N}_])',
    '(?<![\\p{L}\\p{N}~])~(?!\\s)([^~]+)(?<!\\s)~(?![\\p{L}\\p{N}~])',
  ].join('|'),
  'gu',
);
const MD_LINK = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;
const HEADING = /^#{1,6}[ \t]+(\S.*)$/;
const BULLET = /^[ \t]*[-*•][ \t]+(\S.*)$/;
const NUMBERED = /^[ \t]*(\d{1,3})[.)][ \t]+(\S.*)$/;

function parseInline(text: string, star: 'bold' | 'em'): FormatPiece[] {
  const out: FormatPiece[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (m[1] !== undefined) continue; // una URL: queda en el texto, el enlace se arma al dibujar
    const start = m.index ?? 0;
    if (start > last) out.push({ kind: 'text', text: text.slice(last, start) });
    const inner = (s: string) => parseInline(s, star);
    if (m[2] !== undefined) out.push({ kind: 'code', text: m[2] });
    else if (m[3] !== undefined) out.push({ kind: 'bold', pieces: inner(m[3]) });
    else if (m[6] !== undefined) out.push({ kind: star, pieces: inner(m[6]) });
    else if (m[4] !== undefined || m[7] !== undefined) out.push({ kind: 'em', pieces: inner((m[4] ?? m[7])!) });
    else out.push({ kind: 'strike', pieces: inner((m[5] ?? m[8])!) });
    last = start + m[0].length;
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) });
  return out;
}

export function parseMessage(text: string, options: FormatOptions = {}): FormatBlock[] {
  const star = options.singleStar ?? 'bold';
  const inline = (s: string) => parseInline(s.replace(MD_LINK, '$1 ($2)'), star);
  const out: FormatBlock[] = [];
  for (const line of text.split('\n')) {
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet || numbered) {
      const item = bullet
        ? { value: null, pieces: inline(bullet[1]!) }
        : { value: Number(numbered![1]), pieces: inline(numbered![2]!) };
      const prev = out[out.length - 1];
      if (prev?.kind === 'list' && prev.ordered === !bullet) prev.items.push(item);
      else out.push({ kind: 'list', ordered: !bullet, items: [item] });
      continue;
    }
    const heading = HEADING.exec(line);
    out.push({ kind: 'line', pieces: heading ? [{ kind: 'bold', pieces: inline(heading[1]!.replace(/[ \t]*#+$/, '')) }] : inline(line) });
  }
  return out;
}

const plain = (pieces: FormatPiece[]): string => pieces.map((p) => ('pieces' in p ? plain(p.pieces) : p.text)).join('');

/** El texto sin marcas, para la vista previa de una línea en la lista. */
export function plainMessage(text: string): string {
  return parseMessage(text)
    .map((b) => (b.kind === 'line' ? plain(b.pieces) : b.items.map((i) => `${i.value === null ? '•' : `${i.value}.`} ${plain(i.pieces)}`).join('\n')))
    .join('\n');
}
