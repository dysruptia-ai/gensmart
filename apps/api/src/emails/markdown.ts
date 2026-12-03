/**
 * Markdown simple del newsletter → bloques del layout (que escapan todo el texto).
 * Admite: `#`/`##`/`###` (título de sección), `**negrita**`, `[texto](https://…)`, listas con `-`/`*`
 * y numeradas (`1.`), y párrafos separados por una línea vacía. Nada de HTML: un `<script>` sale como
 * texto. Solo enlaces `https:`, `http:` y `mailto:`; cualquier otro esquema queda como texto.
 */
import type { Block, Inline } from './layout';

export interface MarkdownOptions {
  /** Transforma cada href permitido (p. ej. UTM en los enlaces del sitio). */
  mapHref?: (href: string) => string;
}

const SAFE_HREF = /^(https?:\/\/[^\s]+|mailto:[^\s]+)$/i;

/** `**negrita**` y `[texto](url)` → partes; todo lo demás es texto. */
export function parseInline(text: string, opts: MarkdownOptions = {}): Inline[] {
  const parts: Inline[] = [];
  const re = /\*\*([^*]+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  const pushText = (t: string) => {
    if (!t) return;
    const prev = parts[parts.length - 1];
    if (typeof prev === 'string') parts[parts.length - 1] = prev + t;
    else parts.push(t);
  };
  while ((m = re.exec(text)) !== null) {
    pushText(text.slice(last, m.index));
    if (m[1] !== undefined) {
      parts.push({ bold: m[1] });
    } else {
      const label = m[2]!;
      const href = m[3]!;
      if (SAFE_HREF.test(href)) parts.push({ link: label, href: opts.mapHref ? opts.mapHref(href) : href });
      else pushText(`${label} (${href})`);
    }
    last = re.lastIndex;
  }
  pushText(text.slice(last));
  return parts;
}

const HEADING = /^#{1,3}\s+(.+)$/;
const BULLET = /^[-*]\s+(.+)$/;
const ORDERED = /^\d{1,3}[.)]\s+(.+)$/;

export function markdownToBlocks(source: string, opts: MarkdownOptions = {}): Block[] {
  const blocks: Block[] = [];
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;

  const flushParagraph = () => {
    if (paragraph.length) blocks.push({ type: 'paragraph', parts: parseInline(paragraph.join('\n'), opts) });
    paragraph = [];
  };
  const flushList = () => {
    if (list) blocks.push({ type: 'list', ordered: list.ordered, items: list.items.map((i) => parseInline(i, opts)) });
    list = null;
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      flushParagraph();
      flushList();
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      flushParagraph();
      flushList();
      blocks.push({ type: 'subheading', text: h[1]!.trim() });
      continue;
    }
    const b = BULLET.exec(line);
    const o = b ? null : ORDERED.exec(line);
    if (b || o) {
      flushParagraph();
      const ordered = Boolean(o);
      if (list && list.ordered !== ordered) flushList();
      if (!list) list = { ordered, items: [] };
      list.items.push((b ?? o)![1]!.trim());
      continue;
    }
    flushList();
    paragraph.push(line);
  }
  flushParagraph();
  flushList();
  return blocks;
}
