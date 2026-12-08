/** Remitente y envíos del newsletter (web-63). */
import { env } from '../config/env';
import { sendRendered } from '../config/email';
import { newsletterConfirmEmail, newsletterConfirmUrl } from '../emails';
import type { NewsletterLang } from './newsletter.service';

/** `NEWSLETTER_FROM`, o `SMTP_FROM` si falta. */
export function newsletterFrom(): string {
  return env.NEWSLETTER_FROM || env.SMTP_FROM;
}

export function sendNewsletterConfirm(to: string, lang: NewsletterLang, token: string): Promise<unknown> {
  // Local sin SMTP: el enlace va al log para poder confirmar a mano (nunca en producción)
  if (!env.SMTP_HOST && env.NODE_ENV !== 'production') {
    console.log(`[newsletter] Confirmation link for ${to}: ${newsletterConfirmUrl(token, lang)}`);
  }
  return sendRendered(to, newsletterConfirmEmail({ token }, lang), {
    from: newsletterFrom(),
    replyTo: env.NEWSLETTER_REPLY_TO || undefined,
  });
}
