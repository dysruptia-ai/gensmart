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
  /** web-86: el método usado (Wise, PayPal, banco); null en pagos anteriores. */
  method?: 'wise' | 'paypal' | 'bank' | null;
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
          ...(data.method ? [{ label: s.method, value: s.methods[data.method] }] : []),
        ],
      },
      { type: 'paragraph', parts: [s.next] },
      { type: 'button', label: s.cta, href: webUrl(APP_PATHS.partners) },
      contactParagraph(lang),
    ],
  });
}

export interface PartnerDocumentEmailData {
  name: string;
  approved: boolean;
  kind: 'tax_form' | 'invoice';
  formType: string | null;
  /** Solo al rechazar: el motivo que escribió Admin. */
  reason: string | null;
}

/** web-86: al socio, cuando Admin aprueba o rechaza su formulario fiscal o su cuenta de cobro. */
export function partnerDocumentEmail(data: PartnerDocumentEmailData, lang: EmailLang): RenderedEmail {
  const s = getStrings(lang).partnerDocument;
  const doc = data.kind === 'tax_form' ? s.taxForm(data.formType ?? 'W-8BEN') : s.invoice;
  return renderEmail({
    lang,
    subject: data.approved ? s.approvedSubject : s.rejectedSubject,
    preheader: data.approved ? s.approvedPreheader : s.rejectedPreheader,
    footerReason: getStrings(lang).layout.footerAccount,
    blocks: [
      { type: 'heading', text: data.approved ? s.approvedHeading : s.rejectedHeading },
      { type: 'paragraph', parts: [data.approved ? s.approvedBody(data.name, doc) : s.rejectedBody(data.name, doc)] },
      ...(!data.approved && data.reason ? [{ type: 'details' as const, rows: [{ label: s.reasonLabel, value: data.reason }] }] : []),
      { type: 'paragraph', parts: [data.approved ? s.approvedNext : s.rejectedNext] },
      { type: 'button', label: s.cta, href: webUrl(APP_PATHS.partners) },
      contactParagraph(lang),
    ],
  });
}
