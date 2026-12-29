/**
 * Registro de las páginas del sitio público con rutas por idioma.
 * Español vive en la raíz (`/`, `/precios`) e inglés bajo `/en` (`/en`, `/en/pricing`).
 * Internamente todas se sirven desde `app/(site)/[lang]/…`: `proxy.ts` reescribe
 * las rutas públicas en español a `/es{interna}`.
 */
import type { SupportedLanguage } from '@/contexts/LanguageContext';
import type { DocId } from '@gensmart/shared';
import { ACADEMY_ROUTES, academyRouteId, type AcademyRouteId } from './academy-routes';
import {
  BLOG_CATEGORY_ROUTES,
  BLOG_POST_ROUTES,
  blogCategoryRouteId,
  blogPostRouteId,
  type BlogCategoryRouteId,
  type BlogPostRouteId,
} from './blog-routes';
import { DOC_ROUTES, docRouteId, type DocRouteId } from './docs-routes';
import { LEGAL_ROUTES, type LegalRouteId } from './legal-routes';
import { inviteCounterpart } from './partner-invite';

export const SITE_LANGUAGES = ['es', 'en'] as const satisfies readonly SupportedLanguage[];
export type SiteLanguage = (typeof SITE_LANGUAGES)[number];

/** Idioma de `x-default` (mercado principal). */
export const DEFAULT_SITE_LANGUAGE: SiteLanguage = 'es';

/** Cabecera que `proxy.ts` agrega con el idioma de la URL (la lee `app/global-not-found.tsx`). */
export const SITE_LANG_HEADER = 'x-site-lang';

export const SITE_ORIGIN = 'https://www.gensmart.co';

export type SiteRouteId =
  | 'home'
  | 'pricing'
  | 'product'
  | 'productAgents'
  | 'productInbox'
  | 'productCrm'
  | 'productBooking'
  | 'productChannels'
  | 'productCoexistence'
  | 'productFollowUp'
  | 'productInstagram'
  | 'productMessenger'
  | 'productTelegram'
  | 'productEmail'
  | 'productWebChat'
  | 'productWhatsappChatbot'
  | 'productWhatsappApi'
  | 'integrations'
  | 'contact'
  | 'teamSales'
  | 'teamCustomerSupport'
  | 'teamMarketing'
  | 'teamOperationsBooking'
  | 'teamHumanResources'
  | 'teamCollections'
  | 'solutions'
  | 'ecommerce'
  | 'cases'
  | 'industryEcommerce'
  | 'industryClinics'
  | 'industryRealEstate'
  | 'industryFieldServices'
  | 'industryEducation'
  | 'industryRestaurants'
  | 'industryAutomotive'
  | 'industryBeautyWellness'
  | 'industryFinanceInsurance'
  | 'industryTravel'
  | 'industryProfessionalServices'
  | 'industryB2b'
  | 'partners'
  | 'partnersDirectory'
  | 'partnerTerms'
  | 'resources'
  | 'community'
  | 'toolWhatsappLink'
  | 'docs'
  | DocRouteId
  | 'academy'
  | AcademyRouteId
  | 'blog'
  | BlogCategoryRouteId
  | BlogPostRouteId
  | 'about'
  | 'brand'
  | 'newsletterConfirm'
  | 'newsletterUnsubscribe'
  | LegalRouteId;

export interface SiteRoute {
  id: SiteRouteId;
  /** Ruta bajo `[lang]`, sin el idioma. El home es `''`. */
  internal: string;
  /** Ruta pública por idioma. */
  paths: Record<SiteLanguage, string>;
  /** `noindex`: fuera del sitemap (y de `llms.txt`). P. ej. Acerca de mientras no tenga contenido. */
  noindex?: true;
}

/**
 * Base de conocimiento: el índice y una página por guía (`/docs/[doc]`). La ruta interna usa
 * el slug en inglés; `proxy.ts` reescribe `/docs/<slug-es>` a `/es/docs/<slug-en>`.
 */
const DOC_PAGES = Object.fromEntries(
  DOC_ROUTES.map((d) => {
    const id = docRouteId(d.id);
    const route: SiteRoute = {
      id,
      internal: `/docs/${d.slug.en}`,
      paths: { es: `/docs/${d.slug.es}`, en: `/en/docs/${d.slug.en}` },
    };
    return [id, route];
  })
) as Record<DocRouteId, SiteRoute>;

/**
 * Academy: el índice y una página por curso (`/academy/[course]`). Como en la base de
 * conocimiento, la ruta interna usa el slug en inglés y `proxy.ts` reescribe el español.
 */
const ACADEMY_PAGES = Object.fromEntries(
  ACADEMY_ROUTES.map((c) => {
    const id = academyRouteId(c.id);
    const route: SiteRoute = {
      id,
      internal: `/academy/${c.slug.en}`,
      paths: { es: `/academia/${c.slug.es}`, en: `/en/academy/${c.slug.en}` },
    };
    return [id, route];
  })
) as Record<AcademyRouteId, SiteRoute>;

/**
 * Blog: categorías bajo `categoria/` (`/blog/categoria/<slug-es>`, `/en/blog/category/<slug-en>`)
 * para que nunca choquen con el slug de un artículo. Las rutas internas usan el slug en inglés.
 */
const BLOG_CATEGORY_PAGES = Object.fromEntries(
  BLOG_CATEGORY_ROUTES.map((c) => {
    const id = blogCategoryRouteId(c.id);
    const route: SiteRoute = {
      id,
      internal: `/blog/category/${c.slug.en}`,
      paths: { es: `/blog/categoria/${c.slug.es}`, en: `/en/blog/category/${c.slug.en}` },
    };
    return [id, route];
  })
) as Record<BlogCategoryRouteId, SiteRoute>;

/** Artículos del blog, generados desde los Markdown (`lib/blog-index.generated.json`). */
const BLOG_POST_PAGES = Object.fromEntries(
  BLOG_POST_ROUTES.map((p) => {
    const id = blogPostRouteId(p.id);
    const route: SiteRoute = {
      id,
      internal: `/blog/${p.slug.en}`,
      paths: { es: `/blog/${p.slug.es}`, en: `/en/blog/${p.slug.en}` },
    };
    return [id, route];
  })
) as Record<BlogPostRouteId, SiteRoute>;

/**
 * Legales: `/legal/<slug-es>` y `/en/legal/<slug-en>`. La ruta interna usa el slug en inglés;
 * `/legal` y `/en/legal` no tienen página (308 a Términos en `next.config.ts`).
 */
const LEGAL_PAGES = Object.fromEntries(
  LEGAL_ROUTES.map((l) => {
    const route: SiteRoute = {
      id: l.routeId,
      internal: `/legal/${l.slug.en}`,
      paths: { es: `/legal/${l.slug.es}`, en: `/en/legal/${l.slug.en}` },
    };
    return [l.routeId, route];
  })
) as Record<LegalRouteId, SiteRoute>;

export const SITE_ROUTES: Record<SiteRouteId, SiteRoute> = {
  home: { id: 'home', internal: '', paths: { es: '/', en: '/en' } },
  pricing: { id: 'pricing', internal: '/pricing', paths: { es: '/precios', en: '/en/pricing' } },
  product: { id: 'product', internal: '/product', paths: { es: '/producto', en: '/en/product' } },
  integrations: {
    id: 'integrations',
    internal: '/integrations',
    paths: { es: '/integraciones', en: '/en/integrations' },
  },
  contact: { id: 'contact', internal: '/contact', paths: { es: '/contacto', en: '/en/contact' } },
  // Subpáginas de Producto: rutas jerárquicas (mejores migas y SEO)
  productAgents: {
    id: 'productAgents',
    internal: '/product/agents',
    paths: { es: '/producto/agentes', en: '/en/product/ai-agents' },
  },
  productInbox: {
    id: 'productInbox',
    internal: '/product/inbox',
    paths: { es: '/producto/bandeja', en: '/en/product/inbox' },
  },
  productCrm: {
    id: 'productCrm',
    internal: '/product/crm',
    paths: { es: '/producto/crm', en: '/en/product/crm' },
  },
  productBooking: {
    id: 'productBooking',
    internal: '/product/scheduling',
    paths: { es: '/producto/agenda', en: '/en/product/scheduling' },
  },
  // web-107: Centro de Canales, coexistencia con la app WhatsApp Business y seguimiento proactivo
  productChannels: {
    id: 'productChannels',
    internal: '/product/channels',
    paths: { es: '/producto/canales', en: '/en/product/channels' },
  },
  productCoexistence: {
    id: 'productCoexistence',
    internal: '/product/whatsapp-coexistence',
    paths: { es: '/producto/coexistencia-whatsapp', en: '/en/product/whatsapp-coexistence' },
  },
  productFollowUp: {
    id: 'productFollowUp',
    internal: '/product/proactive-follow-up',
    paths: { es: '/producto/seguimiento-proactivo', en: '/en/product/proactive-follow-up' },
  },
  // web-108: una página por canal y dos páginas de WhatsApp
  productInstagram: {
    id: 'productInstagram',
    internal: '/product/instagram-agent',
    paths: { es: '/producto/agente-instagram', en: '/en/product/instagram-agent' },
  },
  productMessenger: {
    id: 'productMessenger',
    internal: '/product/messenger-agent',
    paths: { es: '/producto/agente-messenger', en: '/en/product/messenger-agent' },
  },
  productTelegram: {
    id: 'productTelegram',
    internal: '/product/telegram-agent',
    paths: { es: '/producto/agente-telegram', en: '/en/product/telegram-agent' },
  },
  productEmail: {
    id: 'productEmail',
    internal: '/product/email-agent',
    paths: { es: '/producto/agente-correo', en: '/en/product/email-agent' },
  },
  productWebChat: {
    id: 'productWebChat',
    internal: '/product/web-chat-ai',
    paths: { es: '/producto/chat-web-con-ia', en: '/en/product/web-chat-ai' },
  },
  productWhatsappChatbot: {
    id: 'productWhatsappChatbot',
    internal: '/product/whatsapp-chatbot',
    paths: { es: '/producto/chatbot-whatsapp', en: '/en/product/whatsapp-chatbot' },
  },
  productWhatsappApi: {
    id: 'productWhatsappApi',
    internal: '/product/whatsapp-business-api',
    paths: { es: '/producto/whatsapp-business-api', en: '/en/product/whatsapp-business-api' },
  },
  // Soluciones por equipo: /soluciones/equipos/… y /en/solutions/teams/…
  teamSales: {
    id: 'teamSales',
    internal: '/solutions/teams/sales',
    paths: { es: '/soluciones/equipos/ventas', en: '/en/solutions/teams/sales' },
  },
  teamCustomerSupport: {
    id: 'teamCustomerSupport',
    internal: '/solutions/teams/customer-support',
    paths: { es: '/soluciones/equipos/atencion-al-cliente', en: '/en/solutions/teams/customer-support' },
  },
  teamMarketing: {
    id: 'teamMarketing',
    internal: '/solutions/teams/marketing',
    paths: { es: '/soluciones/equipos/marketing', en: '/en/solutions/teams/marketing' },
  },
  teamOperationsBooking: {
    id: 'teamOperationsBooking',
    internal: '/solutions/teams/operations-and-bookings',
    paths: { es: '/soluciones/equipos/operaciones-y-reservas', en: '/en/solutions/teams/operations-and-bookings' },
  },
  teamHumanResources: {
    id: 'teamHumanResources',
    internal: '/solutions/teams/human-resources',
    paths: { es: '/soluciones/equipos/recursos-humanos', en: '/en/solutions/teams/human-resources' },
  },
  teamCollections: {
    id: 'teamCollections',
    internal: '/solutions/teams/collections',
    paths: { es: '/soluciones/equipos/cobranzas', en: '/en/solutions/teams/collections' },
  },
  // Índice de Soluciones: industrias y equipos (/soluciones/equipos e /industrias redirigen aquí)
  solutions: { id: 'solutions', internal: '/solutions', paths: { es: '/soluciones', en: '/en/solutions' } },
  // Landing E-commerce (agente comercial para tiendas online); la industria va aparte
  ecommerce: { id: 'ecommerce', internal: '/solutions/ecommerce', paths: { es: '/soluciones/ecommerce', en: '/en/solutions/ecommerce' } },
  // Casos de uso: los 6 trabajos del agente
  cases: { id: 'cases', internal: '/solutions/use-cases', paths: { es: '/soluciones/casos-de-uso', en: '/en/solutions/use-cases' } },
  // Soluciones por industria: /soluciones/industrias/… y /en/solutions/industries/…
  industryEcommerce: {
    id: 'industryEcommerce',
    internal: '/solutions/industries/ecommerce',
    paths: { es: '/soluciones/industrias/ecommerce', en: '/en/solutions/industries/ecommerce' },
  },
  industryClinics: {
    id: 'industryClinics',
    internal: '/solutions/industries/clinics',
    paths: { es: '/soluciones/industrias/clinicas', en: '/en/solutions/industries/clinics' },
  },
  industryRealEstate: {
    id: 'industryRealEstate',
    internal: '/solutions/industries/real-estate',
    paths: { es: '/soluciones/industrias/inmobiliarias', en: '/en/solutions/industries/real-estate' },
  },
  industryFieldServices: {
    id: 'industryFieldServices',
    internal: '/solutions/industries/field-services',
    paths: { es: '/soluciones/industrias/servicios-en-campo', en: '/en/solutions/industries/field-services' },
  },
  industryEducation: {
    id: 'industryEducation',
    internal: '/solutions/industries/education',
    paths: { es: '/soluciones/industrias/educacion', en: '/en/solutions/industries/education' },
  },
  industryRestaurants: {
    id: 'industryRestaurants',
    internal: '/solutions/industries/restaurants',
    paths: { es: '/soluciones/industrias/restaurantes', en: '/en/solutions/industries/restaurants' },
  },
  industryAutomotive: {
    id: 'industryAutomotive',
    internal: '/solutions/industries/automotive',
    paths: { es: '/soluciones/industrias/automotriz', en: '/en/solutions/industries/automotive' },
  },
  industryBeautyWellness: {
    id: 'industryBeautyWellness',
    internal: '/solutions/industries/beauty-and-wellness',
    paths: { es: '/soluciones/industrias/belleza-y-bienestar', en: '/en/solutions/industries/beauty-and-wellness' },
  },
  industryFinanceInsurance: {
    id: 'industryFinanceInsurance',
    internal: '/solutions/industries/finance-and-insurance',
    paths: { es: '/soluciones/industrias/finanzas-y-seguros', en: '/en/solutions/industries/finance-and-insurance' },
  },
  industryTravel: {
    id: 'industryTravel',
    internal: '/solutions/industries/travel-and-tourism',
    paths: { es: '/soluciones/industrias/turismo-y-viajes', en: '/en/solutions/industries/travel-and-tourism' },
  },
  industryProfessionalServices: {
    id: 'industryProfessionalServices',
    internal: '/solutions/industries/professional-services',
    paths: { es: '/soluciones/industrias/servicios-profesionales', en: '/en/solutions/industries/professional-services' },
  },
  industryB2b: {
    id: 'industryB2b',
    internal: '/solutions/industries/b2b-and-saas',
    paths: { es: '/soluciones/industrias/b2b-y-saas', en: '/en/solutions/industries/b2b-and-saas' },
  },
  // Partners: programa de socios y directorio (/referidos y /en/referrals redirigen aquí)
  partners: { id: 'partners', internal: '/partners', paths: { es: '/partners', en: '/en/partners' } },
  partnersDirectory: {
    id: 'partnersDirectory',
    internal: '/partners/directory',
    paths: { es: '/partners/directorio', en: '/en/partners/directory' },
  },
  // web-64: Términos del programa de socios (Markdown en content/legal, como las legales)
  partnerTerms: {
    id: 'partnerTerms',
    internal: '/partners/terms',
    paths: { es: '/partners/terminos', en: '/en/partners/terms' },
  },
  // Recursos: el centro y Comunidad, anidada como en las migas (Inicio / Recursos / Comunidad)
  resources: { id: 'resources', internal: '/resources', paths: { es: '/recursos', en: '/en/resources' } },
  community: {
    id: 'community',
    internal: '/resources/community',
    paths: { es: '/recursos/comunidad', en: '/en/resources/community' },
  },
  // web-108: herramientas gratis (todavía no hay un índice de herramientas)
  toolWhatsappLink: {
    id: 'toolWhatsappLink',
    internal: '/tools/whatsapp-link-generator',
    paths: { es: '/herramientas/link-de-whatsapp', en: '/en/tools/whatsapp-link-generator' },
  },
  // Base de conocimiento (centro de ayuda). /docs/whatsapp-setup redirige a la guía de WhatsApp
  docs: { id: 'docs', internal: '/docs', paths: { es: '/docs', en: '/en/docs' } },
  ...DOC_PAGES,
  // Academy: cursos hechos de guías, artículos y páginas que ya existen
  academy: { id: 'academy', internal: '/academy', paths: { es: '/academia', en: '/en/academy' } },
  ...ACADEMY_PAGES,
  // Blog: índice, 7 categorías y los artículos de content/blog (web-32)
  blog: { id: 'blog', internal: '/blog', paths: { es: '/blog', en: '/en/blog' } },
  ...BLOG_CATEGORY_PAGES,
  ...BLOG_POST_PAGES,
  // Acerca de: marcador sin contenido todavía (noindex). /about redirige a /en/about
  about: { id: 'about', internal: '/about', paths: { es: '/acerca-de', en: '/en/about' }, noindex: true },
  // web-68: Guías de marca y logotipo (la página del diseñador). Los archivos del kit están en public/brand
  brand: { id: 'brand', internal: '/brand', paths: { es: '/marca', en: '/en/brand' } },
  // Newsletter del blog (web-63): resultado de confirmar y de darse de baja. Llevan un token: noindex
  newsletterConfirm: {
    id: 'newsletterConfirm',
    internal: '/newsletter/confirm',
    paths: { es: '/newsletter/confirmar', en: '/en/newsletter/confirm' },
    noindex: true,
  },
  newsletterUnsubscribe: {
    id: 'newsletterUnsubscribe',
    internal: '/newsletter/unsubscribe',
    paths: { es: '/newsletter/baja', en: '/en/newsletter/unsubscribe' },
    noindex: true,
  },
  // Legales en los dos idiomas (web-34). Las URL viejas en inglés (/legal/privacy-policy…) dan 301
  ...LEGAL_PAGES,
};

const ROUTE_LIST: SiteRoute[] = Object.values(SITE_ROUTES);

export function isSiteLanguage(value: string): value is SiteLanguage {
  return (SITE_LANGUAGES as readonly string[]).includes(value);
}

export function otherLanguage(lang: SiteLanguage): SiteLanguage {
  return lang === 'es' ? 'en' : 'es';
}

export function publicPath(id: SiteRouteId, lang: SiteLanguage): string {
  return SITE_ROUTES[id].paths[lang];
}

/**
 * Página de precios en el idioma del usuario. Para el dashboard, los componentes viejos
 * y cualquier enlace fuera de `SiteLink`: así nadie escribe `/precios` o `/en/pricing` a mano.
 */
export function pricingHref(language: SupportedLanguage): string {
  return publicPath('pricing', isSiteLanguage(language) ? language : DEFAULT_SITE_LANGUAGE);
}

/** Página de contacto en el idioma del usuario (componentes viejos y enlaces fuera de `SiteLink`). */
export function contactHref(language: SupportedLanguage): string {
  return publicPath('contact', isSiteLanguage(language) ? language : DEFAULT_SITE_LANGUAGE);
}

/** Guía de la base de conocimiento en el idioma del usuario (dashboard y componentes viejos). */
export function docGuideHref(id: DocId, language: SupportedLanguage): string {
  return publicPath(docRouteId(id), isSiteLanguage(language) ? language : DEFAULT_SITE_LANGUAGE);
}

/** Índice de la base de conocimiento en el idioma del usuario. */
export function docsHref(language: SupportedLanguage): string {
  return publicPath('docs', isSiteLanguage(language) ? language : DEFAULT_SITE_LANGUAGE);
}

export function absoluteUrl(path: string): string {
  return path === '/' ? `${SITE_ORIGIN}/` : `${SITE_ORIGIN}${path}`;
}

/** URLs absolutas por idioma + `x-default`, para `alternates` de metadatos y sitemap. */
export function alternates(id: SiteRouteId): Record<SiteLanguage | 'x-default', string> {
  const { paths } = SITE_ROUTES[id];
  return {
    es: absoluteUrl(paths.es),
    en: absoluteUrl(paths.en),
    'x-default': absoluteUrl(paths[DEFAULT_SITE_LANGUAGE]),
  };
}

function normalize(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

/** Ruta interna de la 404 del sitio: `proxy.ts` reescribe ahí las URL de una sección que no existen. */
export const SITE_NOT_FOUND_INTERNAL = '/not-found-page';

/** Primer segmento de las secciones en español (`/blog`, `/soluciones`…), sacado del registro. */
const ES_SECTIONS = new Set(
  ROUTE_LIST.map((route) => route.paths.es.split('/')[1]).filter((segment): segment is string => Boolean(segment))
);

/**
 * Idioma de una URL que no está en el registro pero cae dentro del sitio: todo `/en/…` y
 * las secciones en español. `null` = fuera del sitio (plataforma, `/no-existe`) o un archivo
 * (`/en/blog/rss.xml`), que siguen su camino normal.
 */
export function siteSectionLanguage(pathname: string): SiteLanguage | null {
  const segments = normalize(pathname).split('/');
  if (segments.at(-1)?.includes('.')) return null;
  if (segments[1] === 'en' && segments.length > 2) return 'en';
  return segments.length > 2 && ES_SECTIONS.has(segments[1] ?? '') ? 'es' : null;
}

/** Página del registro cuya ruta pública coincide, con su idioma. */
export function matchPublicPath(pathname: string): { route: SiteRoute; lang: SiteLanguage } | null {
  const path = normalize(pathname);
  for (const route of ROUTE_LIST) {
    for (const lang of SITE_LANGUAGES) {
      if (route.paths[lang] === path) return { route, lang };
    }
  }
  return null;
}

/** Página del registro por su ruta interna (sin idioma). */
export function matchInternalPath(internal: string): SiteRoute | null {
  const path = normalize(internal) === '/' ? '' : normalize(internal);
  return ROUTE_LIST.find((route) => route.internal === path) ?? null;
}

/** `/{idioma}{interna}` (la ruta reescrita por `proxy.ts`) como página de ese idioma. */
function matchRewritten(pathname: string): { route: SiteRoute; lang: SiteLanguage } | null {
  const path = normalize(pathname);
  for (const lang of SITE_LANGUAGES) {
    const prefix = `/${lang}`;
    if (path !== prefix && !path.startsWith(`${prefix}/`)) continue;
    const route = matchInternalPath(path.slice(prefix.length));
    if (route) return { route, lang };
  }
  return null;
}

/** La misma página en el otro idioma, o `null` si la ruta no está en el registro. */
export function counterpart(pathname: string): { lang: SiteLanguage; path: string } | null {
  // web-79: la invitación del socio no está en el registro (lleva el código): la otra versión lo conserva
  const invite = inviteCounterpart(pathname);
  if (invite) return invite;
  const match = matchPublicPath(pathname) ?? matchRewritten(pathname);
  if (!match) return null;
  const lang = otherLanguage(match.lang);
  return { lang, path: match.route.paths[lang] };
}

/** web-90: tipos de página del sitio para la medición (`chat_widget_open.page`). Nunca la ruta completa. */
export const SITE_PAGE_TYPES = [
  'home',
  'product',
  'pricing',
  'integrations',
  'contact',
  'solutions',
  'docs',
  'blog',
  'academy',
  'resources',
  'tools',
  'partners',
  'about',
  'brand',
  'legal',
  'newsletter',
  'other',
] as const;
export type SitePageType = (typeof SITE_PAGE_TYPES)[number];

/**
 * Tipo de página de una ruta del sitio (pública o reescrita `/{idioma}…`), por la primera parte de su
 * ruta interna. Lo que no está en el registro (404, invitación del socio…) es `other`.
 */
export function sitePageType(pathname: string): SitePageType {
  const match = matchPublicPath(pathname) ?? matchRewritten(pathname);
  if (!match) return 'other';
  const first = match.route.internal.split('/')[1] ?? '';
  if (first === '') return 'home';
  return (SITE_PAGE_TYPES as readonly string[]).includes(first) ? (first as SitePageType) : 'other';
}
