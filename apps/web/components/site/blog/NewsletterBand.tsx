'use client';

import { useId, useState, type FormEvent } from 'react';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import Container from '../Container';
import Section from '../Section';
import SiteLink from '../SiteLink';
import TurnstileField, { TURNSTILE_SITE_KEY } from '../TurnstileField';
import styles from './NewsletterBand.module.css';
import { bandIsError, bandMessageKey, bandPrecheck, bandStatusFromResponse, type BandStatus } from './newsletterBandState';
import { track } from '@/lib/analytics';

const API_BASE = process.env['NEXT_PUBLIC_API_URL'] ?? '';

export interface NewsletterBandProps {
  /** De dónde se suscribe: `blog-index`, `blog-category:<id>` o `blog-post:<slug>`. */
  source: string;
}

/**
 * Banda de suscripción del blog (design/web: `newsletter`), web-63. Doble opt-in: tras enviar dice
 * "revisa tu correo", nunca "quedaste suscrito". La API responde igual exista o no el correo.
 */
export default function NewsletterBand({ source }: NewsletterBandProps) {
  const { t, language } = useSiteTranslation();
  const lang = language === 'en' ? 'en' : 'es';
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<BandStatus>('idle');
  const [token, setToken] = useState('');
  const [captchaReset, setCaptchaReset] = useState(0);
  const inputId = useId();
  const msgId = useId();
  const consentId = useId();

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (status === 'sending') return;
    const blocked = bandPrecheck(email, Boolean(TURNSTILE_SITE_KEY), token);
    if (blocked) {
      setStatus(blocked);
      return;
    }
    setStatus('sending');
    try {
      const res = await fetch(`${API_BASE}/api/newsletter/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), language: lang, source, turnstileToken: token || undefined }),
      });
      // Los tokens de Turnstile son de un solo uso
      setCaptchaReset((n) => n + 1);
      const data = res.ok ? null : ((await res.json().catch(() => null)) as { error?: { code?: string } } | null);
      const next = bandStatusFromResponse(res.status, data?.error?.code);
      setStatus(next);
      if (next === 'ok') {
        setEmail('');
        track('newsletter_subscribe', { source });
      }
    } catch {
      setCaptchaReset((n) => n + 1);
      setStatus('error');
    }
  };

  const messageKey = bandMessageKey(status);
  const message = messageKey ? t(messageKey) : '';
  const isError = bandIsError(status);

  return (
    <Section surface="alt" rhythm="m" id="newsletter">
      <Container className={styles.band}>
        <div className={styles.copy}>
          <h2 id={`${inputId}-h`} className={styles.title}>
            {t('site.blog.newsletter.title')}
          </h2>
          <p className={styles.lead}>{t('site.blog.newsletter.lead')}</p>
        </div>
        <form className={styles.form} onSubmit={onSubmit} noValidate aria-labelledby={`${inputId}-h`}>
          <label className={styles.srOnly} htmlFor={inputId}>
            {t('site.blog.newsletter.label')}
          </label>
          <input
            id={inputId}
            className={styles.input}
            name="email"
            type="email"
            required
            autoComplete="email"
            placeholder={t('site.blog.newsletter.placeholder')}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (status !== 'idle' && status !== 'sending') setStatus('idle');
            }}
            aria-invalid={status === 'invalid' ? true : undefined}
            aria-describedby={message ? `${msgId} ${consentId}` : consentId}
          />
          <button className={styles.button} type="submit" disabled={status === 'sending'}>
            {status === 'sending' ? t('site.blog.newsletter.sending') : t('site.blog.newsletter.submit')}
          </button>
          <TurnstileField
            className={styles.captcha}
            language={lang}
            resetKey={captchaReset}
            onToken={(tk) => {
              setToken(tk);
              if (tk && status === 'captcha') setStatus('idle');
            }}
          />
          <p id={consentId} className={styles.consent}>
            {t('site.blog.newsletter.consentBefore')}
            <SiteLink to="legalPrivacy" className={styles.consentLink}>
              {t('site.blog.newsletter.consentLink')}
            </SiteLink>
            {t('site.blog.newsletter.consentAfter')}
          </p>
          <p id={msgId} className={`${styles.msg} ${isError ? styles.err : styles.ok}`} role="status" aria-live="polite">
            {message}
          </p>
        </form>
      </Container>
    </Section>
  );
}
