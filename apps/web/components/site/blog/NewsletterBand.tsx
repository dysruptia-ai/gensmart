'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { MailCheck } from 'lucide-react';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import Container from '../Container';
import Section from '../Section';
import SiteLink from '../SiteLink';
import TurnstileField, { TURNSTILE_SITE_KEY } from '../TurnstileField';
import styles from './NewsletterBand.module.css';
import { bandIsError, bandMessageKey, bandPrecheck, bandStatusFromResponse, type BandStatus } from './newsletterBandState';
import { newsletterSourceSlug, track } from '@/lib/analytics';

const API_BASE = process.env['NEXT_PUBLIC_API_URL'] ?? '';

export interface NewsletterBandProps {
  /** De dónde se suscribe: `blog-index`, `blog-category-<id>` o `blog-post-<slug>` (web-77: antes con `:`). */
  source: string;
}

/**
 * Banda de suscripción del blog (design/web: `newsletter`), web-63. Doble opt-in: tras enviar dice
 * "revisa tu correo", nunca "quedaste suscrito". La API responde igual exista o no el correo.
 *
 * web-71b: al enviarse bien, el formulario se reemplaza por una confirmación con la dirección escrita,
 * que toma el foco (en iOS el campo conservaba el foco y el teclado tapaba el mensaje, que además
 * quedaba bajo el consentimiento). Los errores van junto al campo.
 */
export default function NewsletterBand({ source }: NewsletterBandProps) {
  const { t, language } = useSiteTranslation();
  const lang = language === 'en' ? 'en' : 'es';
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<BandStatus>('idle');
  const [token, setToken] = useState('');
  const [captchaReset, setCaptchaReset] = useState(0);
  /** web-71b: la dirección confirmada (la que se muestra) y la altura del formulario, para no saltar. */
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [formHeight, setFormHeight] = useState<number | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const confirmRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const backToForm = useRef(false);
  const inputId = useId();
  const msgId = useId();
  const consentId = useId();
  const confirmTitleId = useId();
  const confirmBodyId = useId();

  useEffect(() => {
    if (sentTo !== null) {
      const el = confirmRef.current;
      el?.focus({ preventScroll: true });
      el?.scrollIntoView({ block: 'nearest' });
    } else if (backToForm.current) {
      backToForm.current = false;
      inputRef.current?.focus();
    }
  }, [sentTo]);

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
        setFormHeight(formRef.current?.offsetHeight ?? null);
        setSentTo(email.trim());
        setEmail('');
        track('newsletter_subscribe', { source: newsletterSourceSlug(source) });
      }
    } catch {
      setCaptchaReset((n) => n + 1);
      setStatus('error');
    }
  };

  const isError = bandIsError(status);
  const messageKey = bandMessageKey(status);
  const message = messageKey ? t(messageKey) : '';

  const useAnother = () => {
    backToForm.current = true;
    setSentTo(null);
    setStatus('idle');
  };

  return (
    <Section surface="alt" rhythm="m" id="newsletter">
      <Container className={styles.band}>
        <div className={styles.copy}>
          <h2 id={`${inputId}-h`} className={styles.title}>
            {t('site.blog.newsletter.title')}
          </h2>
          <p className={styles.lead}>{t('site.blog.newsletter.lead')}</p>
        </div>
        {sentTo !== null ? (
          <div
            ref={confirmRef}
            className={styles.confirm}
            tabIndex={-1}
            role="status"
            aria-labelledby={confirmTitleId}
            aria-describedby={confirmBodyId}
            style={formHeight ? { minHeight: formHeight } : undefined}
          >
            <MailCheck className={styles.confirmIcon} size={24} aria-hidden="true" />
            <h3 id={confirmTitleId} className={styles.confirmTitle}>
              {t('site.blog.newsletter.confirmTitle')}
            </h3>
            <div id={confirmBodyId}>
              <p className={styles.confirmText}>
                {t('site.blog.newsletter.confirmBefore')}
                <strong className={styles.confirmEmail}>{sentTo}</strong>
                {t('site.blog.newsletter.confirmAfter')}
              </p>
              <p className={styles.confirmText}>{t('site.blog.newsletter.confirmSpam')}</p>
            </div>
            <button type="button" className={styles.confirmBack} onClick={useAnother}>
              {t('site.blog.newsletter.useAnother')}
            </button>
          </div>
        ) : (
          <form
            ref={formRef}
            className={styles.form}
            onSubmit={onSubmit}
            noValidate
            aria-labelledby={`${inputId}-h`}
          >
            <label className={styles.srOnly} htmlFor={inputId}>
              {t('site.blog.newsletter.label')}
            </label>
            <div className={styles.field}>
              <input
                ref={inputRef}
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
                aria-invalid={isError || undefined}
                aria-describedby={message ? `${msgId} ${consentId}` : consentId}
              />
              {/* web-71b: el error va junto al campo (antes quedaba bajo el consentimiento) */}
              <p
                id={msgId}
                className={`${styles.msg} ${styles.err}`}
                role="status"
                aria-live="polite"
              >
                {message}
              </p>
            </div>
            <button className={styles.button} type="submit" disabled={status === 'sending'}>
              {status === 'sending'
                ? t('site.blog.newsletter.sending')
                : t('site.blog.newsletter.submit')}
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
          </form>
        )}
      </Container>
    </Section>
  );
}
