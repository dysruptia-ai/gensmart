/**
 * Partners: programa de socios (`/partners`) y directorio (`/partners/directorio`)
 * (design/web: `partners` y `directorio`). Los textos van en `site.partners.*` y
 * `site.partnerDirectory.*`. Sin `'use client'`: las páginas arman con esto los
 * metadatos y el JSON-LD en el servidor, y los componentes pintan lo mismo.
 */
import {
  PARTNER_COUNTRIES,
  PARTNER_COUNTRY_LATAM,
  PARTNER_HOLD_DAYS,
  PARTNER_PROGRAM,
  type PartnerCountry,
  type PublicDirectoryPartner,
} from '@gensmart/shared';
import { formatPercent } from '@/lib/formatters';
import type { SiteT } from '@/lib/site-t';
import { absoluteUrl, publicPath, type SiteLanguage } from '@/lib/site-routes';
import { breadcrumbJsonLd, type Crumb } from '../Breadcrumbs/crumbs';
import { faqPageJsonLd, type FaqItem } from '../FaqList/faq';
import { CHANNEL_COUNT } from '../product/productData';
import { PLAN_NAMES, formatNumber } from '../pricing/pricingData';
import { SITE_TRIAL_DAYS } from '../siteTrial';

export const P = 'site.partners';
export const D = 'site.partnerDirectory';

export const PARTNERS_CRUMBS: readonly Crumb[] = [
  { id: 'home', labelKey: 'site.crumbs.home' },
  { id: 'partners', labelKey: 'site.crumbs.partners' },
];

export const DIRECTORY_CRUMBS: readonly Crumb[] = [
  ...PARTNERS_CRUMBS,
  { id: 'partnersDirectory', labelKey: 'site.crumbs.partnersDirectory' },
];

/** Anclas por idioma de "¿Tienes una agencia?" (las mismas que `partnersTiers` en lib/site-links). */
export const TIERS_ID: Record<SiteLanguage, string> = { es: 'niveles', en: 'tiers' };
/** web-65: el formulario de socio (las mismas que `partnerSignup` en lib/site-links). */
export const JOIN_ID: Record<SiteLanguage, string> = { es: 'unirme', en: 'join' };
export const WHY_ID = 'por-que';
export const HOW_ID = 'como';
export const SEARCH_ID = 'buscar';

/**
 * Valores del programa para interpolar en los textos: ningún número del programa
 * ni los días de prueba se escriben a mano en i18n.
 */
export function programValues(t: SiteT, lang: SiteLanguage) {
  return {
    percent: formatPercent(PARTNER_PROGRAM.commissionPercent, lang),
    months: PARTNER_PROGRAM.commissionInvoices,
    bonus: PARTNER_PROGRAM.bonusUsd,
    bonusLabel: `$${PARTNER_PROGRAM.bonusUsd}`,
    ordinal: t(`${P}.ordinals.${PARTNER_PROGRAM.bonusOnInvoice}`),
    days: SITE_TRIAL_DAYS,
    hold: PARTNER_HOLD_DAYS,
    channels: CHANNEL_COUNT,
    // web-66: el agente de demo del socio (PARTNER_PROGRAM.demoAgent)
    demoPlan: PLAN_NAMES[PARTNER_PROGRAM.demoAgent.featuresOf],
    demoMessages: formatNumber(lang, PARTNER_PROGRAM.demoAgent.messagesPerMonth),
    demoContacts: formatNumber(lang, PARTNER_PROGRAM.demoAgent.contacts),
  };
}

export const PARTNER_FAQ_COUNT = 4;

export function partnersFaqItems(t: SiteT, lang: SiteLanguage): FaqItem[] {
  const v = programValues(t, lang);
  return Array.from({ length: PARTNER_FAQ_COUNT }, (_, i) => ({
    question: t(`${P}.faq.items.q${i + 1}.question`, v),
    answer: t(`${P}.faq.items.q${i + 1}.answer`, v),
  }));
}

/* ---------- Directorio ---------- */

export { PARTNER_LANGUAGES, PARTNER_SERVICES, type PartnerLanguage, type PartnerService } from '@gensmart/shared';

/** País del filtro (design/web: `PAISES`). web-65: la lista vive en `@gensmart/shared` (la usan la solicitud, Admin y el directorio). */
export type DirectoryCountry = PartnerCountry;
export const COUNTRIES: readonly DirectoryCountry[] = PARTNER_COUNTRIES;

/**
 * Ficha del directorio. web-65: llega de la API (`PublicDirectoryPartner`, ya en el idioma de la página),
 * leída en el servidor (lib/partner-directory.ts). Ya no hay lista estática.
 */
export type DirectoryPartner = PublicDirectoryPartner;

/** Partner del directorio por su nombre exacto (para `?partner=` en Contacto), o `null`. */
export function findDirectoryPartner(partners: readonly DirectoryPartner[], name: string | null): DirectoryPartner | null {
  if (!name) return null;
  // Sin distinguir mayúsculas ni espacios de más: `?partner=dysruptia` también sirve.
  const key = name.trim().toLocaleLowerCase();
  return partners.find((p) => p.name.toLocaleLowerCase() === key) ?? null;
}

/** "A, B y C" / "A, B and C" (sin coma antes de la conjunción, como los textos de antes). En español, "e" antes de "i". */
export function joinList(items: readonly string[], lang: SiteLanguage): string {
  if (items.length <= 1) return items[0] ?? '';
  const last = items[items.length - 1]!;
  const conj = lang === 'es' ? (/^h?i(?![aeiouáéíóú])/i.test(last) ? 'e' : 'y') : 'and';
  return `${items.slice(0, -1).join(', ')} ${conj} ${last}`;
}

/** "Dónde trabaja": los países de la ficha (y Latinoamérica), en el idioma de la página. */
export function partnerWhere(p: Pick<DirectoryPartner, 'countries'>, t: SiteT, lang: SiteLanguage): string {
  return joinList(
    p.countries.map((code) =>
      code === PARTNER_COUNTRY_LATAM ? t(`${D}.card.latam`) : (COUNTRIES.find((c) => c.code === code)?.name[lang] ?? code)
    ),
    lang
  );
}

/** "Idiomas": "Español e inglés" / "Spanish and English". */
export function partnerLanguages(p: Pick<DirectoryPartner, 'languages'>, t: SiteT, lang: SiteLanguage): string {
  const names = p.languages.map((l, i) => {
    const name = t(`${D}.search.languages.${l}`);
    return lang === 'es' && i > 0 ? name.toLocaleLowerCase('es') : name;
  });
  return joinList(names, lang);
}

/** ¿El partner trabaja en ese país? (`latam` cubre todos los de Latinoamérica). */
export function servesCountry(partner: DirectoryPartner, code: string): boolean {
  if (partner.countries.includes(code)) return true;
  const country = COUNTRIES.find((c) => c.code === code);
  return Boolean(country?.latam && partner.countries.includes('latam'));
}

/* ---------- JSON-LD ---------- */

/** Partners: `BreadcrumbList` y `FAQPage`. */
export function partnersJsonLd(t: SiteT, lang: SiteLanguage) {
  const url = absoluteUrl(publicPath('partners', lang));
  return {
    '@context': 'https://schema.org',
    '@graph': [breadcrumbJsonLd(PARTNERS_CRUMBS, t, lang), faqPageJsonLd(partnersFaqItems(t, lang), url, lang)],
  };
}

/** Directorio: `BreadcrumbList` e `ItemList` (con las fichas que llegaron de la API). */
export function directoryJsonLd(t: SiteT, lang: SiteLanguage, partners: readonly DirectoryPartner[]) {
  return {
    '@context': 'https://schema.org',
    '@graph': [breadcrumbJsonLd(DIRECTORY_CRUMBS, t, lang), directoryItemListJsonLd(t, lang, partners)],
  };
}

/** `ItemList` con cada partner como `Organization`. */
export function directoryItemListJsonLd(t: SiteT, lang: SiteLanguage, partners: readonly DirectoryPartner[]) {
  const url = absoluteUrl(publicPath('partnersDirectory', lang));
  return {
    '@type': 'ItemList',
    '@id': `${url}#partners`,
    name: t('site.meta.partnersDirectory.ogAlt'),
    numberOfItems: partners.length,
    itemListElement: partners.map((p, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      item: {
        '@type': 'Organization',
        name: p.name,
        url: p.url,
        description: p.description,
        areaServed: partnerWhere(p, t, lang),
        knowsLanguage: p.languages,
      },
    })),
  };
}
