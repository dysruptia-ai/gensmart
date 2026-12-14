import { PARTNER_HOLD_DAYS, PARTNER_PROGRAM } from '@gensmart/shared';
import { renderEmail } from '../layout';
import { APP_PATHS, webUrl } from '../links';
import { contactParagraph } from '../parts';
import { getStrings } from '../strings';
import type { EmailLang, RenderedEmail } from '../types';

export interface PartnerApprovedEmailData {
  name: string;
  code: string;
  /** web-79: el enlace para compartir, la página de invitación del socio en el idioma del correo. */
  link: string;
}

/** web-65: al socio, cuando Admin aprueba su solicitud (con su enlace y el del panel). */
export function partnerApprovedEmail(data: PartnerApprovedEmailData, lang: EmailLang): RenderedEmail {
  const s = getStrings(lang).partnerApproved;
  return renderEmail({
    lang,
    subject: s.subject,
    preheader: s.preheader,
    footerReason: getStrings(lang).layout.footerAccount,
    blocks: [
      { type: 'heading', text: s.heading },
      { type: 'paragraph', parts: [s.body(data.name)] },
      { type: 'details', rows: [{ label: s.linkLabel, value: data.link }, { label: s.codeLabel, value: data.code }] },
      { type: 'paragraph', parts: [s.next] },
      {
        type: 'paragraph',
        parts: [
          s.rules({
            percent: PARTNER_PROGRAM.commissionPercent,
            invoices: PARTNER_PROGRAM.commissionInvoices,
            bonus: PARTNER_PROGRAM.bonusUsd,
            bonusOn: PARTNER_PROGRAM.bonusOnInvoice,
            hold: PARTNER_HOLD_DAYS,
          }),
        ],
      },
      { type: 'button', label: s.cta, href: webUrl(APP_PATHS.partners) },
      contactParagraph(lang),
    ],
  });
}

export interface PartnerRejectedEmailData {
  name: string;
  /** Motivo opcional que escribió Admin. */
  reason: string | null;
}

/** web-65: al socio, cuando Admin rechaza su solicitud (con el motivo, si lo hay). */
export function partnerRejectedEmail(data: PartnerRejectedEmailData, lang: EmailLang): RenderedEmail {
  const s = getStrings(lang).partnerRejected;
  return renderEmail({
    lang,
    subject: s.subject,
    preheader: s.preheader,
    footerReason: getStrings(lang).layout.footerAccount,
    blocks: [
      { type: 'heading', text: s.heading },
      { type: 'paragraph', parts: [s.body(data.name)] },
      ...(data.reason ? [{ type: 'details' as const, rows: [{ label: s.reasonLabel, value: data.reason }] }] : []),
      { type: 'paragraph', parts: [s.next] },
    ],
  });
}

export interface PartnerPayoutEmailData {
  name: string;
  /** Ya formateado (US$123,45 / $123.45). */
  amount: string;
  /** Ya formateada. */
  date: string;
  reference: string;
}

/** web-65: al socio, cuando Admin registra un pago (transferencia). */
export function partnerPayoutEmail(data: PartnerPayoutEmailData, lang: EmailLang): RenderedEmail {
  const s = getStrings(lang).partnerPayout;
  return renderEmail({
    lang,
    subject: s.subject(data.amount),
    preheader: s.preheader,
    footerReason: getStrings(lang).layout.footerAccount,
    blocks: [
      { type: 'heading', text: s.heading },
      { type: 'paragraph', parts: [s.body(data.name)] },
      {
        type: 'details',
        rows: [
          { label: s.amount, value: data.amount },
          { label: s.date, value: data.date },
          { label: s.reference, value: data.reference },
        ],
      },
      { type: 'paragraph', parts: [s.next] },
      { type: 'button', label: s.cta, href: webUrl(APP_PATHS.partners) },
      contactParagraph(lang),
    ],
  });
}
