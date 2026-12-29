/** Metadatos y JSON-LD de las subpáginas de Producto (solo servidor). */
import type { Metadata } from 'next';
import { siteT } from '@/lib/site-i18n';
import { sitePageMetadata } from '@/lib/site-metadata';
import { absoluteUrl, publicPath, type SiteLanguage } from '@/lib/site-routes';
import { breadcrumbJsonLd } from '../../Breadcrumbs/crumbs';
import { featureJsonLd, isFeaturePage } from '../feature/featureData';
import { subpageCrumbs, subpageValues, type ProductSubpageId } from './subpageData';

export function subpageMeta(id: ProductSubpageId, lang: SiteLanguage) {
  const t = siteT(lang);
  const values = subpageValues(lang);
  return {
    title: t(`site.meta.${id}.title`, values),
    description: t(`site.meta.${id}.description`, values),
    ogAlt: t(`site.meta.${id}.ogAlt`, values),
  };
}

export function subpageMetadata(id: ProductSubpageId, lang: SiteLanguage): Metadata {
  return sitePageMetadata(id, lang, subpageMeta(id, lang));
}

/**
 * `BreadcrumbList` (Inicio / Producto / Página), con `inLanguage`. Las páginas de función
 * (web-107 y web-108, `isFeaturePage`) suman `WebPage` y `FAQPage`.
 */
export function subpageJsonLd(id: ProductSubpageId, lang: SiteLanguage) {
  const t = siteT(lang);
  const graph: object[] = [breadcrumbJsonLd(subpageCrumbs(id), t, lang)];
  if (isFeaturePage(id)) {
    const { title, description } = subpageMeta(id, lang);
    graph.push(...featureJsonLd(id, t, lang, { url: absoluteUrl(publicPath(id, lang)), title, description }));
  }
  return { '@context': 'https://schema.org', '@graph': graph };
}
