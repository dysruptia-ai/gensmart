import { renderEmail } from '../layout';
import { APP_PATHS, webUrl } from '../links';
import { contactParagraph } from '../parts';
import { getStrings } from '../strings';
import type { EmailLang, RenderedEmail } from '../types';

export interface PartnerAppliedEmailData {
  name: string;
}

/** web-64: confirmación al usuario que pidió unirse al programa de socios. */
export function partnerAppliedEmail(data: PartnerAppliedEmailData, lang: EmailLang): RenderedEmail {
  const s = getStrings(lang).partnerApplied;
  return renderEmail({
    lang,
    subject: s.subject,
    preheader: s.preheader,
    footerReason: getStrings(lang).layout.footerAccount,
    blocks: [
      { type: 'heading', text: s.heading },
      { type: 'paragraph', parts: [s.body(data.name)] },
      { type: 'paragraph', parts: [s.next] },
      { type: 'button', label: s.cta, href: webUrl(APP_PATHS.partners) },
      contactParagraph(lang),
    ],
  });
}
