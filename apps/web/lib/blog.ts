/**
 * Artículos del blog: Markdown con frontmatter en `content/blog/{es,en}/<slug>.md`,
 * leídos con `gray-matter` y convertidos con `marked`. Solo servidor (usa `fs`).
 *
 * Sintaxis propia: la nota del diseño (`note`) se escribe como un bloque
 *   :::nota
 *   Texto del consejo.
 *   :::
 * y se renderiza como `<aside class="note">` con la etiqueta "Consejo" / "Tip", o con otra si va en la
 * primera línea (`:::nota Ojo`).
 *
 * Los enlaces internos se escriben con la ruta pública de ese idioma (`/producto/canales`); si no está en
 * el registro de rutas, falla el build.
 */
import fs from 'fs';
import path from 'path';
import matter from 'gray-matter';
import { Marked, type Token, type TokenizerAndRendererExtension, type Tokens } from 'marked';
import { BLOG_POST_ROUTES, isBlogCategoryId, type BlogCategoryId } from './blog-routes';
import { matchPublicPath, type SiteLanguage } from './site-routes';

const BLOG_DIR = path.join(process.cwd(), 'content', 'blog');

export interface BlogPostMeta {
  /** `slug[0]` del diseño: une las dos traducciones. */
  id: string;
  slug: string;
  language: SiteLanguage;
  title: string;
  /** El `excerpt` del diseño: lead, meta descripción y resumen de las tarjetas. */
  description: string;
  /** `<title>` cuando `title` no cabe en 60 caracteres (ya con " | GenSmart" si cabe). */
  seoTitle?: string;
  /** `<meta name="description">` cuando `description` pasa de 155 caracteres. */
  seoDescription?: string;
  /** `datePublished` (AAAA-MM-DD). */
  date: string;
  /** `dateModified` (AAAA-MM-DD). */
  updated: string;
  category: BlogCategoryId;
  sub: string;
  /** Minutos de lectura. */
  read: number;
  /** Ruta pública de la portada (1200×900). */
  cover: string;
}

export interface BlogHeading {
  id: string;
  text: string;
}

export interface BlogPost extends BlogPostMeta {
  /** Cuerpo antes y después de la tarjeta "¿Quieres verlo en tu propio negocio?". */
  htmlBefore: string;
  htmlAfter: string;
  headings: BlogHeading[];
  /**
   * Las preguntas (`h3`) de la sección "Preguntas frecuentes" con su respuesta; sin esa sección, los `h2` que
   * terminan en "?" con su primer párrafo. Solo si hay 2 o más.
   */
  faq: Array<{ question: string; answer: string }>;
  wordCount: number;
}

/* ---------- Markdown ---------- */

const NOTE_TAG: Record<SiteLanguage, string> = { es: 'Consejo', en: 'Tip' };

/** design/web `slugify`: sin tildes, en minúsculas y hasta 48 caracteres. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

/** Título de la sección de preguntas de los artículos que la traen aparte. */
const FAQ_HEADING: Record<SiteLanguage, string> = { es: 'Preguntas frecuentes', en: 'Frequently asked questions' };

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };

/** Texto plano de un HTML corto (títulos, párrafos de la FAQ). */
function plain(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m] ?? m)
    .replace(/\s+/g, ' ')
    .trim();
}

const TABLE_LABEL: Record<SiteLanguage, string> = { es: 'Tabla comparativa', en: 'Comparison table' };

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

interface NoteToken extends Tokens.Generic {
  type: 'note';
  raw: string;
  /** Etiqueta propia (`:::nota Ojo`); vacía = la del idioma. */
  tag: string;
  tokens: Token[];
}

function createMarked(lang: SiteLanguage): Marked {
  const note: TokenizerAndRendererExtension = {
    name: 'note',
    level: 'block',
    start(src: string) {
      return src.match(/^:::nota/m)?.index;
    },
    tokenizer(src: string) {
      const match = /^:::nota[ \t]*([^\n]*)\n([\s\S]*?)\n:::[ \t]*(?:\n+|$)/.exec(src);
      if (!match) return undefined;
      const token: NoteToken = { type: 'note', raw: match[0], tag: (match[1] ?? '').trim(), tokens: [] };
      this.lexer.blockTokens(match[2] ?? '', token.tokens);
      return token;
    },
    renderer(token) {
      const { tokens, tag } = token as NoteToken;
      const inner = this.parser.parse(tokens);
      return `<aside class="note"><span class="note-tag">${escapeHtml(tag) || NOTE_TAG[lang]}</span>${inner}</aside>\n`;
    },
  };
  const marked = new Marked({ gfm: true });
  marked.use({
    extensions: [note],
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        const id = depth === 2 ? ` id="${slugify(plain(html))}"` : '';
        return `<h${depth}${id}>${html}</h${depth}>\n`;
      },
      link({ href, tokens }) {
        if (!href.startsWith('/')) return false;
        if (matchPublicPath(href)?.lang !== lang) throw new Error(`blog: enlace interno desconocido en ${lang}: ${href}`);
        return `<a href="${escapeHtml(href)}">${this.parser.parseInline(tokens)}</a>`;
      },
      // Tabla con desplazamiento propio (no mueve la página en móvil); la primera columna son los títulos de fila
      table({ header, rows }) {
        const cells = (row: Tokens.TableCell[]) => row.map((c) => this.parser.parseInline(c.tokens));
        const head = cells(header).map((c) => (c ? `<th scope="col">${c}</th>` : '<td></td>')).join('');
        const body = rows
          .map((row) => {
            const [first, ...rest] = cells(row);
            return `<tr><th scope="row">${first}</th>${rest.map((c) => `<td>${c}</td>`).join('')}</tr>`;
          })
          .join('');
        return `<div class="table" role="region" aria-label="${TABLE_LABEL[lang]}" tabindex="0"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>\n`;
      },
    },
  });
  return marked;
}

const MARKED: Record<SiteLanguage, Marked> = { es: createMarked('es'), en: createMarked('en') };

/* ---------- Lectura ---------- */

function str(data: Record<string, unknown>, key: string, file: string): string {
  const value = data[key];
  if (typeof value !== 'string' || !value) throw new Error(`blog: ${file} sin "${key}"`);
  return value;
}

/** Campo opcional con tope de caracteres: si viene vacío o largo, falla el build. */
function optStr(data: Record<string, unknown>, key: string, file: string, max: number): string | undefined {
  const value = data[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value) throw new Error(`blog: ${file} con "${key}" vacío`);
  if ([...value].length > max) throw new Error(`blog: ${file} con "${key}" de más de ${max} caracteres`);
  return value;
}

/** Preguntas (`h3`) y respuestas (sus párrafos) de "Preguntas frecuentes", hasta el siguiente `h2`. */
function faqSection(blocks: Token[], marked: Marked): BlogPost['faq'] {
  const items: BlogPost['faq'] = [];
  for (const token of blocks) {
    if (token.type === 'heading') {
      const { depth, text } = token as Tokens.Heading;
      if (depth === 2) break;
      items.push({ question: plain(marked.parseInline(text) as string), answer: '' });
    } else if (token.type === 'paragraph') {
      const item = items.at(-1);
      if (item) item.answer = `${item.answer} ${plain(marked.parseInline((token as Tokens.Paragraph).text) as string)}`.trim();
    }
  }
  return items;
}

function readPost(lang: SiteLanguage, file: string): BlogPost {
  const raw = fs.readFileSync(path.join(BLOG_DIR, lang, file), 'utf-8');
  const { data, content } = matter(raw);
  const category = str(data, 'category', file);
  if (!isBlogCategoryId(category)) throw new Error(`blog: ${file} con categoría desconocida ${category}`);
  if (data['language'] !== lang) throw new Error(`blog: ${file} no está en ${lang}`);
  const read = Number(data['read']);

  const marked = MARKED[lang];
  // Bloques del diseño (p, h2, ul, ol, nota): los tokens de primer nivel sin los espacios
  const blocks = marked.lexer(content).filter((t) => t.type !== 'space');
  // La tarjeta va después del bloque `corte`, con la regla del diseño (`postPage`)
  let corte = Math.min(4, Math.max(2, Math.floor(blocks.length / 2)));
  // Nunca entre un título y su texto
  if (corte > 1 && blocks[corte - 1]?.type === 'heading') corte -= 1;
  const render = (tokens: Token[]) => marked.parser(tokens);

  const headings: BlogHeading[] = [];
  const faqAt = blocks.findIndex((t) => t.type === 'heading' && (t as Tokens.Heading).text === FAQ_HEADING[lang]);
  const faq: BlogPost['faq'] = faqAt >= 0 ? faqSection(blocks.slice(faqAt + 1), marked) : [];
  blocks.forEach((token, i) => {
    if (token.type !== 'heading' || (token as Tokens.Heading).depth !== 2) return;
    const text = plain(marked.parseInline((token as Tokens.Heading).text) as string);
    headings.push({ id: slugify(text), text });
    const next = blocks[i + 1];
    if (faqAt < 0 && /\?\s*$/.test(text) && next?.type === 'paragraph') {
      faq.push({ question: text, answer: plain(marked.parseInline((next as Tokens.Paragraph).text) as string) });
    }
  });

  const htmlBefore = render(blocks.slice(0, corte));
  const htmlAfter = render(blocks.slice(corte));
  const wordCount = plain(`${htmlBefore} ${htmlAfter}`).split(' ').filter(Boolean).length;

  return {
    id: str(data, 'id', file),
    slug: file.replace(/\.md$/, ''),
    language: lang,
    title: str(data, 'title', file),
    description: str(data, 'description', file),
    seoTitle: optStr(data, 'seoTitle', file, 60),
    seoDescription: optStr(data, 'seoDescription', file, 155),
    date: str(data, 'date', file),
    updated: str(data, 'updated', file),
    category,
    sub: str(data, 'sub', file),
    read: Number.isFinite(read) ? read : 0,
    cover: str(data, 'cover', file),
    htmlBefore,
    htmlAfter,
    headings,
    faq: faq.length >= 2 ? faq : [],
    wordCount,
  };
}

const cache = new Map<SiteLanguage, BlogPost[]>();

/** Todos los artículos de un idioma, del más nuevo al más viejo. */
export function getAllPosts(lang: SiteLanguage): BlogPost[] {
  const hit = cache.get(lang);
  if (hit) return hit;
  const dir = path.join(BLOG_DIR, lang);
  const posts = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .map((f) => readPost(lang, f))
    .sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date < b.date ? 1 : -1));
  // El registro de rutas sale de `blog-index.generated.json`: si no coincide con los Markdown, falla
  const indexed = new Map(BLOG_POST_ROUTES.map((r) => [r.id, r]));
  if (indexed.size !== posts.length) {
    throw new Error('blog: lib/blog-index.generated.json está desactualizado (node scripts/blog-index.mjs)');
  }
  for (const p of posts) {
    const route = indexed.get(p.id);
    if (!route || route.slug[lang] !== p.slug || route.category !== p.category) {
      throw new Error(`blog: ${p.id} no coincide con lib/blog-index.generated.json (node scripts/blog-index.mjs)`);
    }
  }
  cache.set(lang, posts);
  return posts;
}

export function getPostById(id: string, lang: SiteLanguage): BlogPost | undefined {
  return getAllPosts(lang).find((p) => p.id === id);
}

/** Artículo por el slug de la ruta interna (`/blog/[post]` usa el slug en inglés). */
export function getPostByInternalSlug(slug: string, lang: SiteLanguage): BlogPost | undefined {
  const route = BLOG_POST_ROUTES.find((r) => r.slug.en === slug);
  return route ? getPostById(route.id, lang) : undefined;
}

export function getPostsByCategory(category: BlogCategoryId, lang: SiteLanguage): BlogPost[] {
  return getAllPosts(lang).filter((p) => p.category === category);
}
