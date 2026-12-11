/**
 * web-78: parte el texto de un mensaje en segmentos de texto y enlaces, para dibujarlos con React (sin
 * `dangerouslySetInnerHTML`). Solo `http://` y `https://`: cualquier otro esquema (`javascript:`, `data:`…)
 * queda como texto. Se quita del final del enlace la puntuación de la frase (`.`, `,`, `)`, `!`, `?`, `:`,
 * `;`), salvo un `)` que cierre un `(` abierto dentro del enlace. El texto guardado no cambia.
 */

export type LinkSegment = { type: 'text'; text: string } | { type: 'link'; text: string; href: string };

/** Atributos de todo enlace que sale del texto de un mensaje. */
export const MESSAGE_LINK_REL = 'noopener noreferrer nofollow';

const URL_CANDIDATE = /\bhttps?:\/\/[^\s<>"'`]+/gi;
const TRAILING = new Set(['.', ',', '!', '?', ':', ';']);

function count(s: string, ch: string): number {
  let n = 0;
  for (const c of s) if (c === ch) n++;
  return n;
}

function trimTrailing(url: string): string {
  let out = url;
  for (;;) {
    const last = out.charAt(out.length - 1);
    if (TRAILING.has(last)) {
      out = out.slice(0, -1);
    } else if (last === ')' && count(out, ')') > count(out, '(')) {
      out = out.slice(0, -1);
    } else {
      return out;
    }
  }
}

/** La URL si es un enlace http(s) válido con host; si no, null. */
export function safeHttpUrl(raw: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (!parsed.hostname) return null;
  return parsed.href;
}

export function linkifySegments(text: string): LinkSegment[] {
  const out: LinkSegment[] = [];
  let last = 0;
  const pushText = (s: string) => {
    if (!s) return;
    const prev = out[out.length - 1];
    if (prev && prev.type === 'text') prev.text += s;
    else out.push({ type: 'text', text: s });
  };
  for (const m of text.matchAll(URL_CANDIDATE)) {
    const start = m.index ?? 0;
    const raw = trimTrailing(m[0]);
    const href = safeHttpUrl(raw);
    if (!href) continue;
    pushText(text.slice(last, start));
    out.push({ type: 'link', text: raw, href });
    last = start + raw.length;
  }
  pushText(text.slice(last));
  return out;
}

/**
 * web-78: el botón con enlace de un mensaje (`metadata.link_button`, herramienta "Botón con enlace"). Solo
 * https y con texto; cualquier otra cosa → null (no se dibuja). El servidor ya validó el enlace contra la
 * lista del dueño; esto es la segunda barrera en el navegador.
 */
export function readLinkButton(metadata: unknown): { url: string; text: string } | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const lb = (metadata as Record<string, unknown>)['link_button'];
  if (!lb || typeof lb !== 'object') return null;
  const url = (lb as Record<string, unknown>)['url'];
  const text = (lb as Record<string, unknown>)['text'];
  if (typeof url !== 'string' || typeof text !== 'string' || !text.trim()) return null;
  const safe = safeHttpUrl(url);
  if (!safe || !safe.startsWith('https://')) return null;
  return { url: safe, text: text.trim() };
}
