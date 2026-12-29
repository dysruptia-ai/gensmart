/** Herramientas gratis (web-108). Sin `'use client'`: las páginas arman el JSON-LD en el servidor. */
import type { SiteLinkKey } from '@/lib/site-links';
import { SITE_ORIGIN, absoluteUrl, publicPath, type SiteLanguage } from '@/lib/site-routes';
import type { SiteT } from '@/lib/site-t';
import { breadcrumbJsonLd, type Crumb } from '../Breadcrumbs/crumbs';
import { faqPageJsonLd, type FaqItem } from '../FaqList/faq';
import { subpageValues } from '../product/ProductSubpage/subpageData';

export const L = 'site.toolWhatsappLink';

/** Inicio / Recursos / Herramientas gratis (sin página todavía) / Link de WhatsApp. */
export const LINK_TOOL_CRUMBS: readonly Crumb[] = [
  { id: 'home', labelKey: 'site.crumbs.home' },
  { id: 'resources', labelKey: 'site.crumbs.resources' },
  { id: null, labelKey: 'site.crumbs.tools' },
  { id: 'toolWhatsappLink', labelKey: 'site.crumbs.toolWhatsappLink' },
];

export const HOW_STEPS = [1, 2, 3] as const;
const FAQ_COUNT = 6;

/** Enlaces dentro de "Qué sigue después de crear tu link". */
export const LINK_TOOL_TEXT_LINKS: Record<string, SiteLinkKey> = { agents: 'productAgents', crm: 'productCrm' };

export function linkToolFaqItems(t: SiteT, lang: SiteLanguage): FaqItem[] {
  const values = subpageValues(lang);
  return Array.from({ length: FAQ_COUNT }, (_, i) => ({
    question: t(`${L}.faq.items.q${i + 1}`, values),
    answer: t(`${L}.faq.items.a${i + 1}`, values),
  }));
}

/** `WebApplication` (gratis), `HowTo`, `FAQPage` y `BreadcrumbList`. */
export function linkToolJsonLd(t: SiteT, lang: SiteLanguage) {
  const url = absoluteUrl(publicPath('toolWhatsappLink', lang));
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebApplication',
        '@id': `${url}#app`,
        name: t(`${L}.app.name`),
        description: t(`${L}.app.description`),
        url,
        applicationCategory: 'BusinessApplication',
        operatingSystem: 'Any',
        browserRequirements: 'Requires JavaScript',
        inLanguage: lang,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        publisher: { '@type': 'Organization', name: 'GenSmart', url: `${SITE_ORIGIN}/` },
      },
      {
        '@type': 'HowTo',
        '@id': `${url}#howto`,
        name: t(`${L}.how.name`),
        inLanguage: lang,
        step: HOW_STEPS.map((n) => ({
          '@type': 'HowToStep',
          position: n,
          name: t(`${L}.how.s${n}`),
          text: t(`${L}.how.s${n}Text`),
        })),
      },
      faqPageJsonLd(linkToolFaqItems(t, lang), url, lang),
      breadcrumbJsonLd(LINK_TOOL_CRUMBS, t, lang),
    ],
  };
}
