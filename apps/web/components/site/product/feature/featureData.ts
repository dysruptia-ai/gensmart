/**
 * Páginas de una función del producto (web-107): Canales, Coexistencia de WhatsApp Business y Seguimiento
 * proactivo. Funciones puras: las usan los componentes (cliente) y las páginas (JSON-LD), así las preguntas
 * visibles y las del `FAQPage` son el mismo texto.
 */
import { PRICING } from '@gensmart/shared';
import { blogPostRouteId } from '@/lib/blog-routes';
import type { SiteLinkKey } from '@/lib/site-links';
import type { SiteLanguage } from '@/lib/site-routes';
import type { SiteT } from '@/lib/site-t';
import { faqPageJsonLd, type FaqItem } from '../../FaqList/faq';
import { subpageValues, type ProductSubpageId } from '../ProductSubpage/subpageData';

export type FeaturePageId = Extract<ProductSubpageId, 'productChannels' | 'productCoexistence' | 'productFollowUp'>;

const FAQ_COUNT: Record<FeaturePageId, number> = { productChannels: 4, productCoexistence: 6, productFollowUp: 6 };

export function isFeaturePage(id: ProductSubpageId): id is FeaturePageId {
  return id in FAQ_COUNT;
}

export function featureFaqItems(id: FeaturePageId, t: SiteT, lang: SiteLanguage): FaqItem[] {
  const values = subpageValues(lang);
  return Array.from({ length: FAQ_COUNT[id] }, (_, i) => ({
    question: t(`site.${id}.faq.items.q${i + 1}`, values),
    answer: t(`site.${id}.faq.items.a${i + 1}`, values),
  }));
}

/** `WebPage` (con la aplicación y su rango de precios, salvo Canales) y `FAQPage`. */
export function featureJsonLd(
  id: FeaturePageId,
  t: SiteT,
  lang: SiteLanguage,
  page: { url: string; title: string; description: string }
): object[] {
  const about = {
    '@type': 'SoftwareApplication',
    name: 'GenSmart',
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web',
    offers: {
      '@type': 'AggregateOffer',
      lowPrice: String(PRICING.solo.monthly),
      highPrice: String(PRICING.enterprise.monthly),
      priceCurrency: 'USD',
    },
  };
  return [
    {
      '@type': 'WebPage',
      '@id': `${page.url}#page`,
      url: page.url,
      name: page.title,
      description: page.description,
      inLanguage: lang,
      ...(id === 'productChannels' ? {} : { about }),
    },
    faqPageJsonLd(featureFaqItems(id, t, lang), page.url, lang),
  ];
}

/**
 * Destino de cada tarjeta de "Cada canal, con sus reglas", en el orden de los textos.
 * PROVISIONAL: las páginas por canal llegan en web-108; mientras tanto, la página existente más cercana.
 */
export const CHANNEL_CARD_LINKS: readonly SiteLinkKey[] = [
  'doc-conectar-whatsapp', // Chatbot de WhatsApp
  blogPostRouteId('responder-mensajes-directos-de-instagram-con-un-agente'), // Agente en Instagram
  'productInbox', // Agente en Messenger
  'productInbox', // Agente en Telegram
  'productInbox', // Agente en el correo
  'productInbox', // Chat web con IA
];

/** Enlaces dentro de los textos (`[[guide|…]]`, `[[article|…]]`, `[[pricing|…]]`). */
export const TEXT_LINKS: Record<Exclude<FeaturePageId, 'productChannels'>, Record<string, SiteLinkKey>> = {
  productCoexistence: {
    guide: 'doc-coexistencia-whatsapp-business',
    // PROVISIONAL: el artículo de coexistencia llega en web-109
    article: blogPostRouteId('conectar-whatsapp-en-dos-clics'),
    pricing: 'pricing',
  },
  productFollowUp: {
    guide: 'doc-seguimiento-proactivo',
    // PROVISIONAL: el artículo de seguimiento proactivo llega en web-109
    article: blogPostRouteId('seguimiento-a-clientes-que-no-responden'),
    pricing: 'pricing',
  },
};

/** Tarjetas de "Sigue con": páginas y guías del mismo tema (textos en `site.productRelated.<text>`). */
export interface RelatedCard {
  to: SiteLinkKey;
  text: FeaturePageId | 'docCoexistence' | 'docFollowUp';
}

export const RELATED_CARDS: readonly RelatedCard[] = [
  { to: 'productChannels', text: 'productChannels' },
  { to: 'productCoexistence', text: 'productCoexistence' },
  { to: 'productFollowUp', text: 'productFollowUp' },
  { to: 'doc-coexistencia-whatsapp-business', text: 'docCoexistence' },
  { to: 'doc-seguimiento-proactivo', text: 'docFollowUp' },
];
