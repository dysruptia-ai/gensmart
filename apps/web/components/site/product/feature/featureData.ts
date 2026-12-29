/**
 * Páginas de una función del producto: Canales, Coexistencia de WhatsApp Business y Seguimiento proactivo
 * (web-107); una por canal, el chatbot de WhatsApp y la API de WhatsApp Business (web-108). Funciones puras: las usan los componentes (cliente) y las páginas (JSON-LD), así las preguntas
 * visibles y las del `FAQPage` son el mismo texto.
 */
import { PRICING } from '@gensmart/shared';
import { blogPostRouteId } from '@/lib/blog-routes';
import type { SiteLinkKey } from '@/lib/site-links';
import type { SiteLanguage } from '@/lib/site-routes';
import type { SiteT } from '@/lib/site-t';
import { faqPageJsonLd, type FaqItem } from '../../FaqList/faq';
import { trialPlanNames } from '../../pricing/pricingData';
import { subpageValues, type ProductSubpageId } from '../ProductSubpage/subpageData';

/** Una página por canal (web-108), todas con las mismas secciones. WhatsApp tiene la suya aparte. */
export const CHANNEL_PAGE_IDS = [
  'productInstagram',
  'productMessenger',
  'productTelegram',
  'productEmail',
  'productWebChat',
] as const satisfies readonly ProductSubpageId[];
export type ChannelPageId = (typeof CHANNEL_PAGE_IDS)[number];

export type FeaturePageId =
  | Extract<
      ProductSubpageId,
      'productChannels' | 'productCoexistence' | 'productFollowUp' | 'productWhatsappChatbot' | 'productWhatsappApi'
    >
  | ChannelPageId;

const FAQ_COUNT: Record<FeaturePageId, number> = {
  productChannels: 4,
  productCoexistence: 6,
  productFollowUp: 6,
  productInstagram: 4,
  productMessenger: 4,
  productTelegram: 4,
  productEmail: 4,
  productWebChat: 4,
  productWhatsappChatbot: 6,
  productWhatsappApi: 6,
};

export function isFeaturePage(id: ProductSubpageId): id is FeaturePageId {
  return id in FAQ_COUNT;
}

export function featureFaqItems(id: FeaturePageId, t: SiteT, lang: SiteLanguage): FaqItem[] {
  const values = { ...subpageValues(lang), plans: trialPlanNames(t) };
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

/** Destino de cada tarjeta de "Cada canal, con sus reglas" (Canales), en el orden de los textos. */
export const CHANNEL_CARD_LINKS: readonly SiteLinkKey[] = [
  'productWhatsappChatbot',
  'productInstagram',
  'productMessenger',
  'productTelegram',
  'productEmail',
  'productWebChat',
];

/** Destino de las tarjetas de "Qué hace el agente de GenSmart en WhatsApp". */
export const CHATBOT_CARD_LINKS: readonly SiteLinkKey[] = ['productAgents', 'productCrm', 'productBooking', 'productInbox'];

/** Enlaces de las páginas de canal: la guía de la bandeja, el artículo del canal y Precios. */
function channelTextLinks(article: string): Record<string, SiteLinkKey> {
  return { inbox: 'doc-bandeja', article: blogPostRouteId(article), pricing: 'pricing' };
}

/** Enlaces dentro de los textos (`[[guide|…]]`, `[[article|…]]`, `[[pricing|…]]`). */
export const TEXT_LINKS = {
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
  // PROVISIONAL: los artículos de los cinco canales llegan en web-109; mientras tanto, el más cercano
  productInstagram: channelTextLinks('responder-mensajes-directos-de-instagram-con-un-agente'),
  productMessenger: channelTextLinks('que-es-un-agente-de-ia-multicanal'),
  productTelegram: channelTextLinks('que-es-un-agente-de-ia-multicanal'),
  productEmail: channelTextLinks('que-es-un-agente-de-ia-multicanal'),
  productWebChat: channelTextLinks('whatsapp-instagram-o-web-que-canal-para-cada-pregunta'),
  productWhatsappChatbot: { tool: 'toolWhatsappLink', api: 'productWhatsappApi', pricing: 'pricing' },
  productWhatsappApi: { metaPricing: 'metaWhatsappPricing', metaPlatform: 'metaWhatsappPlatform' },
} as const satisfies Record<Exclude<FeaturePageId, 'productChannels'>, Record<string, SiteLinkKey>>;

/** Tarjetas de "Sigue con": páginas y guías del mismo tema (textos en `<text>.title` y `<text>.desc`). */
export interface RelatedCard {
  to: SiteLinkKey;
  text: string;
}

const R = 'site.productRelated';

export const RELATED_CARDS: readonly RelatedCard[] = [
  { to: 'productChannels', text: `${R}.productChannels` },
  { to: 'productWhatsappChatbot', text: `${R}.productWhatsappChatbot` },
  { to: 'productWhatsappApi', text: `${R}.productWhatsappApi` },
  { to: 'productCoexistence', text: `${R}.productCoexistence` },
  { to: 'productFollowUp', text: `${R}.productFollowUp` },
  { to: 'doc-coexistencia-whatsapp-business', text: `${R}.docCoexistence` },
  { to: 'doc-seguimiento-proactivo', text: `${R}.docFollowUp` },
];

/** En las páginas de canal: Canales, WhatsApp y las dos páginas que explican el agente y la bandeja. */
const CHANNEL_RELATED_CARDS: readonly RelatedCard[] = [
  { to: 'productChannels', text: `${R}.productChannels` },
  { to: 'productWhatsappChatbot', text: `${R}.productWhatsappChatbot` },
  { to: 'productAgents', text: 'site.menu.productAgents' },
  { to: 'productInbox', text: 'site.menu.productInbox' },
];

/** Tarjetas de una página, sin ella misma. */
export function relatedCards(id: FeaturePageId): readonly RelatedCard[] {
  const isChannel = (CHANNEL_PAGE_IDS as readonly string[]).includes(id);
  return (isChannel ? CHANNEL_RELATED_CARDS : RELATED_CARDS).filter((card) => card.to !== id);
}
