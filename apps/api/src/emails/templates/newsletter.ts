import type { Block } from '../layout';
import { renderEmail } from '../layout';
import { isBlogPostPath, isSiteHref, SITE_PATHS, webUrl, withNewsletterUtm } from '../links';
import { markdownToBlocks } from '../markdown';
import { getStrings } from '../strings';
import type { EmailLang, RenderedEmail } from '../types';

/** Enlace de confirmación (página del sitio, que llama a la API). */
export function newsletterConfirmUrl(token: string, lang: EmailLang): string {
  return `${webUrl(SITE_PATHS.newsletterConfirm[lang])}?token=${encodeURIComponent(token)}`;
}

/** Enlace visible de baja (página del sitio). */
export function newsletterUnsubscribeUrl(token: string, lang: EmailLang): string {
  return `${webUrl(SITE_PATHS.newsletterUnsubscribe[lang])}?token=${encodeURIComponent(token)}`;
}

/**
 * web-77: en la vista previa y en "Enviarme una prueba" no hay suscriptor ni token. El enlace lleva a
 * la página de baja con `?test=1`, que explica que es un correo de prueba (antes decía "no sirve").
 */
export function newsletterTestUnsubscribeUrl(lang: EmailLang): string {
  return `${webUrl(SITE_PATHS.newsletterUnsubscribe[lang])}?test=1`;
}

export interface NewsletterConfirmEmailData {
  token: string;
}

/** Doble opt-in: el correo con el botón de confirmar (vence en 48 h). */
export function newsletterConfirmEmail(data: NewsletterConfirmEmailData, lang: EmailLang): RenderedEmail {
  const s = getStrings(lang).newsletterConfirm;
  const url = newsletterConfirmUrl(data.token, lang);
  return renderEmail({
    lang,
    subject: s.subject,
    preheader: s.preheader,
    footerReason: s.footer,
    blocks: [
      { type: 'heading', text: s.heading },
      { type: 'paragraph', parts: [s.body] },
      { type: 'button', label: s.cta, href: url },
      { type: 'linkFallback', intro: getStrings(lang).layout.buttonFallback, href: url },
      { type: 'paragraph', parts: [s.expiry], small: true },
    ],
  });
}

/** Snapshot del artículo elegido en Admin. `path` es una ruta del blog del sitio. */
export interface NewsletterPostCard {
  title: string;
  summary: string;
  path: string;
}

export interface NewsletterCampaignEmailData {
  subject: string;
  /** Markdown simple escrito en Admin (se escapa todo). */
  body: string;
  card?: NewsletterPostCard | null;
  /** Id corto para `utm_campaign`. */
  campaignRef: string;
  unsubscribeUrl: string;
}

/** Correo de una campaña: cuerpo en Markdown + tarjeta opcional del artículo + baja en un clic. */
export function newsletterCampaignEmail(data: NewsletterCampaignEmailData, lang: EmailLang): RenderedEmail {
  const s = getStrings(lang).newsletterCampaign;
  const mapHref = (href: string) => (isSiteHref(href) ? withNewsletterUtm(href, data.campaignRef) : href);
  const blocks: Block[] = [{ type: 'heading', text: data.subject }, ...markdownToBlocks(data.body, { mapHref })];
  if (data.card && isBlogPostPath(data.card.path, lang)) {
    blocks.push({
      type: 'article',
      label: s.articleLabel,
      title: data.card.title,
      summary: data.card.summary,
      href: withNewsletterUtm(webUrl(data.card.path), data.campaignRef),
      cta: s.articleCta,
    });
  }
  blocks.push({
    type: 'paragraph',
    small: true,
    parts: [s.unsubscribeIntro, { link: s.unsubscribe, href: data.unsubscribeUrl }, s.unsubscribeEnd],
  });
  const firstText = data.body.replace(/[#*_[\]()>`-]/g, ' ').replace(/\s+/g, ' ').trim();
  return renderEmail({
    lang,
    subject: data.subject,
    preheader: firstText.slice(0, 110),
    footerReason: s.footer,
    blocks,
  });
}
