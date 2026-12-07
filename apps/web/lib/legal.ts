/**
 * Páginas legales desde `content/legal/{es,en}/<slug>.md` (solo servidor: usa `fs`).
 * Los slugs y los ids salen de `lib/legal-routes.ts`; si el frontmatter no coincide,
 * el build falla en vez de publicar una ruta rota.
 */
import fs from 'fs';
import path from 'path';
import matter from 'gray-matter';
import { marked } from 'marked';
import { PARTNER_HOLD_DAYS, PARTNER_PROGRAM, PARTNER_REF_COOKIE, PARTNER_REF_COOKIE_DAYS, PARTNER_TERMS_VERSION } from '@gensmart/shared';
import { formatPercent } from './formatters';
import { formatNumber } from '@/components/site/pricing/pricingData';
import { LEGAL_DOCS, LEGAL_ROUTES, TERMS_ANNEX_A_ANCHOR, TERMS_ANNEX_A_HEADING, type LegalId, type LegalRoute } from './legal-routes';
import { publicPath, type SiteLanguage } from './site-routes';

const LEGAL_DIR = path.join(process.cwd(), 'content', 'legal');

export interface LegalDoc {
  id: LegalId;
  route: LegalRoute;
  lang: SiteLanguage;
  title: string;
  description: string;
  /** Título para `<title>` cuando `title | GenSmart` no cabe en 60. */
  seoTitle?: string;
  /** `YYYY-MM-DD`. */
  lastUpdated: string;
  /** Cuerpo en HTML, sin el `# Título` del Markdown (el `h1` lo pone la página). */
  html: string;
}

function requireString(data: Record<string, unknown>, key: string, file: string): string {
  const value = data[key];
  if (typeof value !== 'string' || !value) throw new Error(`legal: falta "${key}" en ${file}`);
  return value;
}

/** Los enlaces entre legales del Markdown (`/legal/cookie-policy`) van a la versión del idioma. */
function localizeLegalLinks(html: string, lang: SiteLanguage): string {
  return html.replace(/href="\/legal\/([a-z-]+)"/g, (match, slug: string) => {
    const target = LEGAL_ROUTES.find((l) => l.slug.en === slug || l.slug.es === slug);
    return target ? `href="${publicPath(target.routeId, lang)}"` : match;
  });
}

/** web-70: `id` estable solo para el título del Anexo A de los Términos (marked no pone ids). */
function annexAnchor(html: string, id: LegalId, lang: SiteLanguage): string {
  if (id !== 'terms') return html;
  const heading = TERMS_ANNEX_A_HEADING[lang];
  const out = html.replace(new RegExp(`<h2>(${heading}\\b)`), `<h2 id="${TERMS_ANNEX_A_ANCHOR[lang]}">$1`);
  if (out === html) throw new Error(`legal: falta el título «${heading}» en los Términos (${lang})`);
  return out;
}

/**
 * Números del programa de socios para los `{{nombre}}` del Markdown (web-64): ninguno se escribe a
 * mano en `content/legal`. Un `{{…}}` desconocido rompe el build.
 */
function legalValues(lang: SiteLanguage): Record<string, string> {
  return {
    percent: formatPercent(PARTNER_PROGRAM.commissionPercent, lang),
    invoices: String(PARTNER_PROGRAM.commissionInvoices),
    bonus: `${PARTNER_PROGRAM.bonusUsd} USD`,
    bonusOn: String(PARTNER_PROGRAM.bonusOnInvoice),
    holdDays: String(PARTNER_HOLD_DAYS),
    refCookie: PARTNER_REF_COOKIE,
    refCookieDays: String(PARTNER_REF_COOKIE_DAYS),
    partnerTermsVersion: PARTNER_TERMS_VERSION,
    // web-70: cupos del agente de demo del socio (Términos de socios, §1), 1.000 / 1,000 como en Precios
    demoMessages: formatNumber(lang, PARTNER_PROGRAM.demoAgent.messagesPerMonth),
    demoContacts: formatNumber(lang, PARTNER_PROGRAM.demoAgent.contacts),
  };
}

function interpolate(text: string, lang: SiteLanguage, file: string): string {
  const values = legalValues(lang);
  return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`legal: valor desconocido {{${name}}} en ${file}`);
    return value;
  });
}

/** Solo en producción: en desarrollo cada carga relee el Markdown y los cambios se ven sin reiniciar. */
const cache = process.env.NODE_ENV === 'production' ? new Map<string, LegalDoc>() : null;

export function getLegalDoc(id: LegalId, lang: SiteLanguage): LegalDoc {
  const key = `${lang}:${id}`;
  const cached = cache?.get(key);
  if (cached) return cached;
  const route = LEGAL_DOCS.find((l) => l.id === id);
  if (!route) throw new Error(`legal: id desconocido ${id}`);
  const file = path.join(LEGAL_DIR, lang, `${route.slug[lang]}.md`);
  const { data, content } = matter(fs.readFileSync(file, 'utf-8'));
  const meta = data as Record<string, unknown>;
  if (meta['id'] !== id || meta['slug'] !== route.slug[lang]) {
    throw new Error(`legal: el frontmatter de ${file} no coincide con lib/legal-routes.ts`);
  }
  const body = interpolate(content.replace(/^\s*# .+\n/, ''), lang, file);
  const lastUpdated = meta['lastUpdated'];
  const doc: LegalDoc = {
    id,
    route,
    lang,
    title: requireString(meta, 'title', file),
    description: requireString(meta, 'description', file),
    seoTitle: typeof meta['seoTitle'] === 'string' ? meta['seoTitle'] : undefined,
    lastUpdated: lastUpdated instanceof Date ? lastUpdated.toISOString().slice(0, 10) : requireString(meta, 'lastUpdated', file),
    html: annexAnchor(localizeLegalLinks(marked.parse(body, { async: false }), lang), id, lang),
  };
  cache?.set(key, doc);
  return doc;
}

/** Legal por el slug interno (el inglés), como lo recibe `app/(site)/[lang]/legal/[slug]`. */
export function legalIdByInternalSlug(slug: string): LegalId | null {
  return LEGAL_ROUTES.find((l) => l.slug.en === slug)?.id ?? null;
}
