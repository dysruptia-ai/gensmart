/**
 * Mapa de enlaces del sitio público.
 * `href: null` = página aún no disponible: el enlace se muestra igual pero no navega.
 * Cuando llegue el contenido, solo hay que cambiar el valor aquí.
 */
export type SiteLinkKey =
  | 'home'
  | 'pricing'
  | 'blog'
  | 'contact'
  | 'about'
  | 'brand'
  | 'newsletterConfirm'
  | 'newsletterUnsubscribe'
  | 'login'
  | 'register'
  | 'legalTerms'
  | 'legalPrivacy'
  | 'legalCookies'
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
  | 'industries'
  | 'industryEcommerce'
  | 'industryClinics'
  | 'industryRealEstate'
  | 'industryRestaurants'
  | 'industryEducation'
  | 'industryFinanceInsurance'
  | 'industryFieldServices'
  | 'industryAutomotive'
  | 'industryBeautyWellness'
  | 'industryTravel'
  | 'industryProfessionalServices'
  | 'industryB2b'
  | 'solutions'
  | 'teams'
  | 'teamSales'
  | 'teamCustomerSupport'
  | 'teamMarketing'
  | 'teamOperationsBooking'
  | 'teamHumanResources'
  | 'teamCollections'
  | 'resources'
  | 'docs'
  | 'docsTestAgent'
  | 'docsHandoff'
  | 'academy'
  | 'community'
  | 'toolWhatsappLink'
  | 'partners'
  | 'cases'
  | 'status'
  | 'ecommerce'
  | 'socialInstagram'
  | 'socialTiktok'
  | 'socialYoutube'
  | 'socialFacebook'
  | 'socialThreads'
  | 'whatsapp'
  | 'metaWhatsappPricing'
  | 'metaWhatsappPlatform'
  | 'partnersTiers'
  | 'partnersDirectory'
  | 'partnerSignup'
  | 'partnerPanel'
  | 'partnerTerms'
  | DocRouteId
  | AcademyRouteId
  | BlogCategoryRouteId
  | BlogPostRouteId;

import { ACADEMY_ROUTES, academyRouteId, type AcademyRouteId } from './academy-routes';
import {
  BLOG_CATEGORY_ROUTES,
  BLOG_POST_ROUTES,
  blogCategoryRouteId,
  blogPostRouteId,
  type BlogCategoryId,
  type BlogCategoryRouteId,
  type BlogPostRouteId,
} from './blog-routes';
import { DOC_ROUTES, docRouteId, type DocRouteId } from './docs-routes';
import type { LegalDocRouteId } from './legal-routes';
import { publicPath, type SiteLanguage, type SiteRouteId } from './site-routes';

/** Una clave por guía de la base de conocimiento (`doc-<id>`), con la ruta en inglés de respaldo. */
const DOC_LINKS = Object.fromEntries(
  DOC_ROUTES.map((d) => [docRouteId(d.id), { href: `/en/docs/${d.slug.en}` }])
) as Record<DocRouteId, SiteLinkTarget>;

/** Cursos de Academy (web-31). Con rutas por idioma: se resuelven en LOCALIZED_LINKS. */
const ACADEMY_LINKS = Object.fromEntries(
  ACADEMY_ROUTES.map((c) => [academyRouteId(c.id), { href: `/en/academy/${c.slug.en}` }])
) as Record<AcademyRouteId, SiteLinkTarget>;

/** Categorías y artículos del blog (web-32). Con rutas por idioma: se resuelven en LOCALIZED_LINKS. */
const BLOG_LINKS = Object.fromEntries([
  ...BLOG_CATEGORY_ROUTES.map((c) => [blogCategoryRouteId(c.id), { href: `/en/blog/category/${c.slug.en}` }]),
  ...BLOG_POST_ROUTES.map((p) => [blogPostRouteId(p.id), { href: `/en/blog/${p.slug.en}` }]),
]) as Record<BlogCategoryRouteId | BlogPostRouteId, SiteLinkTarget>;

/**
 * web-90: WhatsApp de GenSmart (canal secundario, nunca flotante). Una sola URL para el encabezado
 * (solo escritorio), el pie y Contacto. Es navegación (`wa.me`), no `connect-src`: la CSP no cambia.
 */
export const SITE_WHATSAPP_URL = 'https://wa.me/573212558052?text=Hola';

export interface SiteLinkTarget {
  href: string | null;
  external?: boolean;
}

export const SITE_LINKS: Record<SiteLinkKey, SiteLinkTarget> = {
  home: { href: '/' },
  // Con rutas por idioma: se resuelve en LOCALIZED_LINKS (`/precios` o `/en/pricing`)
  pricing: { href: '/en/pricing' },
  // Con rutas por idioma: se resuelve en LOCALIZED_LINKS (`/blog` o `/en/blog`)
  blog: { href: '/blog' },
  // Con ruta por idioma: se resuelve en LOCALIZED_LINKS (`/contacto` o `/en/contact`)
  contact: { href: '/en/contact' },
  // Acerca de: solo un marcador (noindex). Pendiente hasta que llegue el contenido
  about: { href: null },
  // web-68: Guías de marca y logotipo. Con rutas por idioma: se resuelve en LOCALIZED_LINKS
  brand: { href: '/en/brand' },
  // Resultado del newsletter (web-63, noindex). Con rutas por idioma: se resuelven en LOCALIZED_LINKS
  newsletterConfirm: { href: '/en/newsletter/confirm' },
  newsletterUnsubscribe: { href: '/en/newsletter/unsubscribe' },
  login: { href: '/login' },
  register: { href: '/register' },
  // Con rutas por idioma: se resuelven en LOCALIZED_LINKS
  legalTerms: { href: '/en/legal/terms-of-service' },
  legalPrivacy: { href: '/en/legal/privacy-policy' },
  legalCookies: { href: '/en/legal/cookie-policy' },

  // Con rutas por idioma: se resuelven en LOCALIZED_LINKS
  product: { href: '/en/product' },
  productAgents: { href: '/en/product/ai-agents' },
  productInbox: { href: '/en/product/inbox' },
  productCrm: { href: '/en/product/crm' },
  productBooking: { href: '/en/product/scheduling' },
  productChannels: { href: '/en/product/channels' },
  productCoexistence: { href: '/en/product/whatsapp-coexistence' },
  productFollowUp: { href: '/en/product/proactive-follow-up' },
  productInstagram: { href: '/en/product/instagram-agent' },
  productMessenger: { href: '/en/product/messenger-agent' },
  productTelegram: { href: '/en/product/telegram-agent' },
  productEmail: { href: '/en/product/email-agent' },
  productWebChat: { href: '/en/product/web-chat-ai' },
  productWhatsappChatbot: { href: '/en/product/whatsapp-chatbot' },
  productWhatsappApi: { href: '/en/product/whatsapp-business-api' },
  integrations: { href: '/en/integrations' },

  // Con rutas por idioma: se resuelven en LOCALIZED_LINKS
  solutions: { href: '/en/solutions' },
  industries: { href: '/en/solutions#industries' },
  teams: { href: '/en/solutions#teams' },
  industryEcommerce: { href: '/en/solutions/industries/ecommerce' },
  industryClinics: { href: '/en/solutions/industries/clinics' },
  industryRealEstate: { href: '/en/solutions/industries/real-estate' },
  industryFieldServices: { href: '/en/solutions/industries/field-services' },
  industryEducation: { href: '/en/solutions/industries/education' },
  industryRestaurants: { href: '/en/solutions/industries/restaurants' },
  industryAutomotive: { href: '/en/solutions/industries/automotive' },
  industryBeautyWellness: { href: '/en/solutions/industries/beauty-and-wellness' },
  industryFinanceInsurance: { href: '/en/solutions/industries/finance-and-insurance' },
  industryTravel: { href: '/en/solutions/industries/travel-and-tourism' },
  industryProfessionalServices: { href: '/en/solutions/industries/professional-services' },
  industryB2b: { href: '/en/solutions/industries/b2b-and-saas' },

  teamSales: { href: '/en/solutions/teams/sales' },
  teamCustomerSupport: { href: '/en/solutions/teams/customer-support' },
  teamMarketing: { href: '/en/solutions/teams/marketing' },
  teamOperationsBooking: { href: '/en/solutions/teams/operations-and-bookings' },
  teamHumanResources: { href: '/en/solutions/teams/human-resources' },
  teamCollections: { href: '/en/solutions/teams/collections' },

  // Con rutas por idioma: se resuelve en LOCALIZED_LINKS
  resources: { href: '/en/resources' },
  // Base de conocimiento y las guías que enlaza Agentes de IA. Con rutas por idioma: LOCALIZED_LINKS
  docs: { href: '/en/docs' },
  docsTestAgent: { href: '/en/docs/test-your-agent-before-publishing' },
  docsHandoff: { href: '/en/docs/handoff-to-a-person' },
  // Con rutas por idioma: se resuelve en LOCALIZED_LINKS
  academy: { href: '/en/academy' },
  // Con rutas por idioma: se resuelve en LOCALIZED_LINKS
  community: { href: '/en/resources/community' },
  // web-108: herramienta gratis. Con rutas por idioma: se resuelve en LOCALIZED_LINKS
  toolWhatsappLink: { href: '/en/tools/whatsapp-link-generator' },
  // Con rutas por idioma: se resuelve en LOCALIZED_LINKS
  partners: { href: '/en/partners' },
  status: { href: null },
  // Landing E-commerce (tiendas online). Con rutas por idioma: se resuelve en LOCALIZED_LINKS
  ecommerce: { href: '/en/solutions/ecommerce' },
  // Casos de uso. Con rutas por idioma: se resuelve en LOCALIZED_LINKS
  cases: { href: '/en/solutions/use-cases' },

  socialInstagram: { href: 'https://www.instagram.com/gensmart.co/', external: true },
  socialTiktok: { href: 'https://www.tiktok.com/@gensmart.co', external: true },
  socialYoutube: { href: 'https://www.youtube.com/@gensmartco', external: true },
  socialFacebook: { href: 'https://www.facebook.com/gensmart.co', external: true },
  // web-84: Threads reemplaza a X
  socialThreads: { href: 'https://www.threads.com/@gensmart.co', external: true },
  // web-90: WhatsApp (nueva pestaña, como las redes)
  whatsapp: { href: SITE_WHATSAPP_URL, external: true },
  // web-108: documentación oficial de Meta que cita la página de la API de WhatsApp Business
  metaWhatsappPricing: {
    href: 'https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing',
    external: true,
  },
  metaWhatsappPlatform: {
    href: 'https://developers.facebook.com/documentation/business-messaging/whatsapp/about-the-platform',
    external: true,
  },
  // Con rutas por idioma: se resuelven en LOCALIZED_LINKS
  partnersTiers: { href: '/en/partners#tiers' },
  partnersDirectory: { href: '/en/partners/directory' },
  // web-65: el formulario de socio en la misma página (registro en un paso). Se resuelve en LOCALIZED_LINKS
  partnerSignup: { href: '/en/partners#join' },
  // web-65: Socios en la plataforma (con la sesión abierta, "Enviar solicitud")
  partnerPanel: { href: '/dashboard/partners' },
  // Con rutas por idioma: se resuelve en LOCALIZED_LINKS
  partnerTerms: { href: '/en/partners/terms' },
  ...DOC_LINKS,
  ...ACADEMY_LINKS,
  ...BLOG_LINKS,
};

/**
 * Ruta ya resuelta desde este archivo. El tipo marcado evita que `SiteLink`
 * reciba strings armados a mano: solo los helpers de aquí pueden producirla.
 */
export type SiteHref = string & { readonly __siteHref: unique symbol };

/** Planes con prueba autoservicio. Enterprise no está: va por ventas. */
export type RegisterPlan = 'solo' | 'starter' | 'pro';

/** Registro con el plan preseleccionado (`/register?plan=…`). */
export function registerHref(plan: RegisterPlan): SiteHref {
  const base = SITE_LINKS.register.href ?? '/register';
  const params = new URLSearchParams({ plan });
  return `${base}?${params.toString()}` as SiteHref;
}

/** web-66b: registro con el código de la barra de Navidad (`?promo=`); la API lo valida. */
export function promoRegisterHref(promoCode: string): SiteHref {
  const base = SITE_LINKS.register.href ?? '/register';
  const params = new URLSearchParams({ promo: promoCode.trim() });
  return `${base}?${params.toString()}` as SiteHref;
}

/** web-65: iniciar sesión y volver a Socios con el formulario prellenado (el correo ya tenía cuenta). */
export function partnerLoginHref(): SiteHref {
  const base = SITE_LINKS.login.href ?? '/login';
  const params = new URLSearchParams({ from: '/dashboard/partners?prefill=1' });
  return `${base}?${params.toString()}` as SiteHref;
}

/** Variantes de Contacto que se enlazan desde el sitio (`?tipo=`). */
export type ContactLinkVariant = 'partner' | 'directorio' | 'recomendacion' | 'comunidad';

/**
 * Contacto en una variante (`/contacto?tipo=recomendacion&partner=Dysruptia`).
 * El canonical de Contacto sigue sin query.
 */
export function contactVariantHref(
  lang: SiteLanguage,
  tipo: ContactLinkVariant,
  partner?: string
): SiteHref {
  const params = new URLSearchParams({ tipo });
  if (partner) params.set('partner', partner);
  return `${publicPath('contact', lang)}?${params.toString()}` as SiteHref;
}

/** Artículo del blog por su id (`slug[0]` del diseño), en el idioma dado. */
export function blogPostHref(id: string, lang: SiteLanguage): SiteHref {
  return publicPath(blogPostRouteId(id), lang) as SiteHref;
}

/** Categoría del blog en el idioma dado. */
export function blogCategoryHref(id: BlogCategoryId, lang: SiteLanguage): SiteHref {
  return publicPath(blogCategoryRouteId(id), lang) as SiteHref;
}

/** Índice del blog en la banda del newsletter (`/blog#newsletter`): para volver a suscribirse. */
export function blogNewsletterHref(lang: SiteLanguage): SiteHref {
  return `${publicPath('blog', lang)}#newsletter` as SiteHref;
}

/** Índice del blog con una búsqueda (`/blog?q=…`). El canonical sigue sin query. */
export function blogSearchHref(lang: SiteLanguage, q: string): SiteHref {
  return `${publicPath('blog', lang)}?${new URLSearchParams({ q }).toString()}` as SiteHref;
}

/** Página del registro, con un ancla opcional por idioma (`/soluciones#equipos`). */
type LocalizedLink = SiteRouteId | { route: SiteRouteId; hash: Record<SiteLanguage, `#${string}`> };

/**
 * Claves que apuntan a páginas con rutas por idioma (lib/site-routes).
 * Se resuelven con el idioma actual: `home` → `/` o `/en`.
 */
const LOCALIZED_LINKS: Partial<Record<SiteLinkKey, LocalizedLink>> = {
  home: 'home',
  pricing: 'pricing',
  product: 'product',
  productAgents: 'productAgents',
  productInbox: 'productInbox',
  productCrm: 'productCrm',
  productBooking: 'productBooking',
  productChannels: 'productChannels',
  productCoexistence: 'productCoexistence',
  productFollowUp: 'productFollowUp',
  productInstagram: 'productInstagram',
  productMessenger: 'productMessenger',
  productTelegram: 'productTelegram',
  productEmail: 'productEmail',
  productWebChat: 'productWebChat',
  productWhatsappChatbot: 'productWhatsappChatbot',
  productWhatsappApi: 'productWhatsappApi',
  integrations: 'integrations',
  contact: 'contact',
  brand: 'brand',
  newsletterConfirm: 'newsletterConfirm',
  newsletterUnsubscribe: 'newsletterUnsubscribe',
  teamSales: 'teamSales',
  teamCustomerSupport: 'teamCustomerSupport',
  teamMarketing: 'teamMarketing',
  teamOperationsBooking: 'teamOperationsBooking',
  teamHumanResources: 'teamHumanResources',
  teamCollections: 'teamCollections',
  solutions: 'solutions',
  ecommerce: 'ecommerce',
  cases: 'cases',
  // "Ver todas las industrias" (mega menú, footer): el índice, sin ancla, porque arranca por industrias
  industries: { route: 'solutions', hash: { es: '#industrias', en: '#industries' } },
  teams: { route: 'solutions', hash: { es: '#equipos', en: '#teams' } },
  industryEcommerce: 'industryEcommerce',
  industryClinics: 'industryClinics',
  industryRealEstate: 'industryRealEstate',
  industryFieldServices: 'industryFieldServices',
  industryEducation: 'industryEducation',
  industryRestaurants: 'industryRestaurants',
  industryAutomotive: 'industryAutomotive',
  industryBeautyWellness: 'industryBeautyWellness',
  industryFinanceInsurance: 'industryFinanceInsurance',
  industryTravel: 'industryTravel',
  industryProfessionalServices: 'industryProfessionalServices',
  industryB2b: 'industryB2b',
  partners: 'partners',
  partnersTiers: { route: 'partners', hash: { es: '#niveles', en: '#tiers' } },
  partnerSignup: { route: 'partners', hash: { es: '#unirme', en: '#join' } },
  partnersDirectory: 'partnersDirectory',
  partnerTerms: 'partnerTerms',
  resources: 'resources',
  community: 'community',
  toolWhatsappLink: 'toolWhatsappLink',
  docs: 'docs',
  academy: 'academy',
  blog: 'blog',
  legalTerms: 'legalTerms',
  legalPrivacy: 'legalPrivacy',
  legalCookies: 'legalCookies',
  docsTestAgent: 'doc-probar-antes',
  docsHandoff: 'doc-traspaso',
  ...(Object.fromEntries(DOC_ROUTES.map((d) => [docRouteId(d.id), docRouteId(d.id)])) as Record<DocRouteId, DocRouteId>),
  ...(Object.fromEntries(ACADEMY_ROUTES.map((c) => [academyRouteId(c.id), academyRouteId(c.id)])) as Record<
    AcademyRouteId,
    AcademyRouteId
  >),
  ...(Object.fromEntries(
    [
      ...BLOG_CATEGORY_ROUTES.map((c) => blogCategoryRouteId(c.id)),
      ...BLOG_POST_ROUTES.map((p) => blogPostRouteId(p.id)),
    ].map((id) => [id, id])
  ) as Record<BlogCategoryRouteId | BlogPostRouteId, BlogCategoryRouteId | BlogPostRouteId>),
};

/** `href` de una clave en el idioma dado (`null` = enlace pendiente). */
export function resolveSiteHref(key: SiteLinkKey, lang: SiteLanguage): string | null {
  const link = LOCALIZED_LINKS[key];
  if (!link) return SITE_LINKS[key].href;
  return typeof link === 'string' ? publicPath(link, lang) : `${publicPath(link.route, lang)}${link.hash[lang]}`;
}

/** Una legal en un idioma dado (la nota de traducción enlaza a la versión en inglés). */
export function legalHref(routeId: LegalDocRouteId, lang: SiteLanguage): SiteHref {
  return publicPath(routeId, lang) as SiteHref;
}

/** Perfiles oficiales para `sameAs` del JSON-LD `Organization` (web-84: Threads en vez de X). */
export const ORGANIZATION_SAME_AS: readonly string[] = (
  ['socialInstagram', 'socialTiktok', 'socialYoutube', 'socialFacebook', 'socialThreads'] as const
)
  .map((key) => SITE_LINKS[key].href)
  .filter((href): href is string => href !== null);
