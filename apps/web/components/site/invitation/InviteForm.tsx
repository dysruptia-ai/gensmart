'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import { trackSignUp } from '@/lib/analytics';
import { withGaClientId } from '@/lib/ga-client-id';
import { oauthStartHref } from '@/lib/oauth-links';
import { signupTimeZone } from '@/lib/org-time';
import { readPartnerRef } from '@/lib/partner-ref';
import type { SiteLanguage } from '@/lib/site-routes';
import SiteLink from '../SiteLink';
import TurnstileField, { TURNSTILE_SITE_KEY } from '../TurnstileField';
import { revealMessage } from '../revealMessage';
import type { Inviter } from './InvitationPage';
import { FIELD_ORDER as ORDER, validateInvite, type Field, type FieldErrors as Errors } from './inviteFormat';
import styles from './InviteForm.module.css';

const API_BASE = process.env['NEXT_PUBLIC_API_URL'] ?? '';
const T = 'site.invite.form';

type Status = 'idle' | 'sending' | 'google' | 'done';

/**
 * web-79: formulario de registro de la invitación (Google, nombre, correo, contraseña y términos), en el
 * "ticket" del diseño. Crea la cuenta con POST /api/auth/register, sin nombre de negocio (la API usa el de la
 * persona) y sin código promocional. Atribución: el `ref` es el código del socio aprobado (o, si no hay, la
 * cookie `gs_ref`), por el mismo camino que /register; con Google viaja en el `ref` del inicio.
 * `sign_up` sale con `flow: partner_invite`.
 */
export default function InviteForm({ lang, trialDays, inviter }: { lang: SiteLanguage; trialDays: number; inviter: Inviter | null }) {
  const { t } = useSiteTranslation();
  const id = useId();
  const [values, setValues] = useState({ name: '', email: '', password: '', terms: false });
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [showPw, setShowPw] = useState(false);
  const [token, setToken] = useState('');
  const [captchaReset, setCaptchaReset] = useState(0);
  const [sentTo, setSentTo] = useState('');
  const errorRef = useRef<HTMLParagraphElement>(null);
  const doneRef = useRef<HTMLDivElement>(null);

  // Al volver de Google con "atrás" (bfcache), el botón no se queda deshabilitado
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setStatus((s) => (s === 'google' ? 'idle' : s));
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  // El mensaje de resultado se ve y recibe el foco (éxito y error)
  useEffect(() => {
    if (status === 'done') revealMessage(doneRef.current);
  }, [status]);
  useEffect(() => {
    if (formError) revealMessage(errorRef.current);
  }, [formError]);

  const ref = (): string | undefined => inviter?.code ?? readPartnerRef(document.cookie) ?? undefined;

  const set = <K extends keyof typeof values>(key: K, value: (typeof values)[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    if (errors[key as Field]) setErrors((e) => ({ ...e, [key]: false }));
  };

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    if (status !== 'idle') return;
    setFormError('');
    const e = validateInvite(values);
    setErrors(e);
    const first = ORDER.find((k) => e[k]);
    if (first) {
      document.getElementById(`${id}-${first}`)?.focus();
      return;
    }
    const turnstileToken = token || (TURNSTILE_SITE_KEY ? '' : 'local');
    if (!turnstileToken) {
      setFormError(t(`${T}.errors.captcha`));
      return;
    }
    setStatus('sending');
    const email = values.email.trim();
    const timezone = signupTimeZone();
    try {
      const res = await fetch(`${API_BASE}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: values.name.trim(),
          email,
          password: values.password,
          acceptTerms: true,
          turnstileToken,
          language: lang,
          ...(ref() ? { ref: ref() } : {}),
          ...(timezone ? { timezone } : {}),
          ...withGaClientId(),
        }),
      });
      if (res.ok) {
        const data = (await res.json().catch(() => ({}))) as { email?: string };
        // web-79: `flow: partner_invite` (Nilson); con consentimiento de publicidad, el correo cifrado (web-76)
        void trackSignUp({ method: 'email', flow: 'partner_invite', promo: 'no' }, data.email ?? email);
        setSentTo(data.email ?? email);
        setStatus('done');
        return;
      }
      const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
      const code = body?.error?.code;
      setFormError(
        code === 'EMAIL_TAKEN'
          ? t(`${T}.errors.taken`)
          : code === 'CAPTCHA_FAILED'
            ? t(`${T}.errors.captcha`)
            : res.status === 429
              ? t(`${T}.errors.rateLimited`)
              : t(`${T}.errors.generic`)
      );
    } catch {
      setFormError(t(`${T}.errors.network`));
    }
    setStatus('idle');
    // Un token de Turnstile sirve una sola vez
    setToken('');
    setCaptchaReset((n) => n + 1);
  }

  function google() {
    if (status !== 'idle') return;
    setStatus('google');
    window.location.assign(oauthStartHref('google', { intent: 'register', lang, ref: ref(), source: 'partner_invite' }));
  }

  function again() {
    setValues((v) => ({ ...v, email: '', password: '' }));
    setStatus('idle');
    setSentTo('');
    requestAnimationFrame(() => document.getElementById(`${id}-email`)?.focus());
  }

  const busy = status !== 'idle';
  const fieldProps = (f: Field) => ({
    id: `${id}-${f}`,
    'aria-invalid': errors[f] ? true : undefined,
    'aria-describedby': errors[f] ? `${id}-${f}-err` : f === 'password' ? `${id}-pw-hint` : undefined,
  });
  const err = (f: Field, key: string) =>
    errors[f] ? (
      <p className={styles.err} id={`${id}-${f}-err`}>
        {t(`${T}.errors.${key}`)}
      </p>
    ) : null;

  return (
    <div className={styles.ticket}>
      <div className={styles.stub}>
        <div>
          <small>{inviter ? t('site.invite.ticket.invitedLabel') : t('site.invite.ticket.trialLabel')}</small>
          <strong>{inviter ? inviter.name : t('site.invite.ticket.trialDays', { days: trialDays })}</strong>
        </div>
        {inviter && (
          <span className={styles.code} aria-label={`${t('site.invite.ticket.codeLabel')}: ${inviter.code}`}>
            {inviter.code}
          </span>
        )}
      </div>
      <div className={styles.body}>
        {status === 'done' ? (
          <div ref={doneRef} className={styles.ok} role="status" tabIndex={-1}>
            <p className={styles.tag}>{t(`${T}.done.tag`)}</p>
            <h2>{t(`${T}.done.title`)}</h2>
            <p className={styles.msg}>{t(`${T}.done.text`, { email: sentTo })}</p>
            <button type="button" className={styles.again} onClick={again}>
              {t(`${T}.done.again`)}
            </button>
          </div>
        ) : (
          <>
            <h2>{t(`${T}.title`)}</h2>
            <p className={styles.sub}>{t(`${T}.subtitle`)}</p>
            <form className={styles.form} onSubmit={submit} noValidate aria-label={t(`${T}.aria`)}>
              <button type="button" className={styles.sso} onClick={google} disabled={busy} aria-busy={status === 'google' || undefined}>
                <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
                  <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z" />
                  <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z" />
                  <path fill="#FBBC05" d="M3.97 10.72a5.4 5.4 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3.01-2.33z" />
                  <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z" />
                </svg>
                {status === 'google' ? t(`${T}.google_busy`) : t(`${T}.google`)}
              </button>
              <p className={styles.or} aria-hidden="true">{t(`${T}.or`)}</p>

              <div className={styles.f}>
                <label htmlFor={`${id}-name`}>{t(`${T}.name`)}</label>
                <input className={styles.in} type="text" autoComplete="name" placeholder={t(`${T}.namePh`)} maxLength={100} value={values.name} onChange={(e) => set('name', e.target.value)} {...fieldProps('name')} />
                {err('name', 'name')}
              </div>
              <div className={styles.f}>
                <label htmlFor={`${id}-email`}>{t(`${T}.email`)}</label>
                <input className={styles.in} type="email" inputMode="email" autoComplete="email" placeholder={t(`${T}.emailPh`)} maxLength={254} value={values.email} onChange={(e) => set('email', e.target.value)} {...fieldProps('email')} />
                {err('email', 'email')}
              </div>
              <div className={styles.f}>
                <label htmlFor={`${id}-password`}>{t(`${T}.password`)}</label>
                <div className={styles.pw}>
                  <input className={styles.in} type={showPw ? 'text' : 'password'} autoComplete="new-password" placeholder={t(`${T}.passwordPh`)} maxLength={128} value={values.password} onChange={(e) => set('password', e.target.value)} {...fieldProps('password')} />
                  <button type="button" className={styles.eye} aria-pressed={showPw} aria-label={showPw ? t(`${T}.hideLabel`) : t(`${T}.showLabel`)} onClick={() => setShowPw((s) => !s)}>
                    {showPw ? t(`${T}.hide`) : t(`${T}.show`)}
                  </button>
                </div>
                {errors.password ? err('password', 'password') : <p className={styles.hint} id={`${id}-pw-hint`}>{t(`${T}.passwordHint`)}</p>}
              </div>
              <div className={styles.chk}>
                <label htmlFor={`${id}-terms`}>
                  <input type="checkbox" checked={values.terms} onChange={(e) => set('terms', e.target.checked)} {...fieldProps('terms')} />
                  <span>
                    {t(`${T}.termsBefore`)}
                    <SiteLink to="legalTerms" target="_blank" rel="noopener">{t(`${T}.termsLink`)}</SiteLink>
                    {t(`${T}.termsAnd`)}
                    <SiteLink to="legalPrivacy" target="_blank" rel="noopener">{t(`${T}.privacyLink`)}</SiteLink>
                    {t(`${T}.termsAfter`)}
                  </span>
                </label>
                {err('terms', 'terms')}
              </div>

              <TurnstileField onToken={setToken} resetKey={captchaReset} language={lang} className={styles.captcha} />

              {formError && (
                <p ref={errorRef} className={styles.alert} role="alert" tabIndex={-1}>
                  {formError}
                </p>
              )}
              <button className={styles.go} type="submit" disabled={busy} aria-busy={status === 'sending' || undefined}>
                {status === 'sending' ? t(`${T}.sending`) : t(`${T}.submit`)}
              </button>
              <p className={styles.alt}>
                {t(`${T}.have`)} <SiteLink to="login">{t(`${T}.login`)}</SiteLink>
              </p>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
