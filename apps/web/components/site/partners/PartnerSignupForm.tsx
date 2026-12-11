'use client';

import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { AlertCircle, ArrowRight, CheckCircle2, Mail } from 'lucide-react';
import {
  PARTNER_COUNTRIES,
  PARTNER_COUNTRY_OTHER,
  partnerSignupSchema,
  type PartnerSignupInput,
} from '@gensmart/shared';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import { isSiteLanguage } from '@/lib/site-routes';
import { oauthStartHref } from '@/lib/oauth-links';
import { readPartnerRef } from '@/lib/partner-ref';
import { savePartnerDraft } from '@/lib/partner-draft';
import { signupTimeZone } from '@/lib/org-time';
import { partnerLoginHref } from '@/lib/site-links';
import SiteLink from '../SiteLink';
import TurnstileField, { TURNSTILE_SITE_KEY } from '../TurnstileField';
import { revealMessage } from '../revealMessage';
import { P } from './partnersData';
import styles from './PartnerSignupForm.module.css';
import { track, trackSignUp } from '@/lib/analytics';

const API_BASE = process.env['NEXT_PUBLIC_API_URL'] ?? '';
const F = `${P}.signup`;

type FieldName = 'displayName' | 'email' | 'password' | 'country' | 'website' | 'promotionPlan' | 'acceptServiceTerms' | 'acceptTerms';
type FieldErrors = Partial<Record<FieldName, string>>;
type Status = 'idle' | 'sending' | 'google' | 'done' | 'exists';
type Session = 'unknown' | 'in' | 'out';

const FIELD_ORDER: readonly FieldName[] = ['displayName', 'email', 'password', 'country', 'website', 'promotionPlan', 'acceptServiceTerms', 'acceptTerms'];

interface Values {
  displayName: string;
  email: string;
  password: string;
  country: string;
  website: string;
  promotionPlan: string;
  acceptServiceTerms: boolean;
  acceptTerms: boolean;
}

const EMPTY: Values = {
  displayName: '',
  email: '',
  password: '',
  country: '',
  website: '',
  promotionPlan: '',
  acceptServiceTerms: false,
  acceptTerms: false,
};

// La cookie `gs_ref` no cambia mientras la página está abierta (como /register)
const subscribeNever = () => () => undefined;
const readRefCookie = () => readPartnerRef(document.cookie) ?? '';
const noRefOnServer = () => '';

/**
 * web-65 (0b): registro de socio en un solo paso. Crea el usuario, su organización y la solicitud de socio
 * en una sola operación (POST /api/auth/register-partner), o con Google (los datos quedan en la API con un
 * token corto y la solicitud se crea al volver). Correo que ya existe: no se crea nada y se pide iniciar
 * sesión; Socios aparece prellenado. Con la sesión abierta: "Enviar solicitud" lleva a Socios.
 */
export default function PartnerSignupForm() {
  const { t, language } = useSiteTranslation();
  const lang = isSiteLanguage(language) ? language : 'en';
  const id = useId();
  const [values, setValues] = useState<Values>(EMPTY);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  // web-71b: al volver de Google con "atrás", el navegador restaura la página (bfcache) con el botón
  // en "google" (deshabilitado): se libera
  useEffect(() => {
    function onPageShow(e: PageTransitionEvent) {
      if (e.persisted) setStatus((cur) => (cur === 'google' ? 'idle' : cur));
    }
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);
  const [token, setToken] = useState('');
  const [captchaReset, setCaptchaReset] = useState(0);
  const [session, setSession] = useState<Session>('unknown');
  const ref = useSyncExternalStore(subscribeNever, readRefCookie, noRefOnServer);
  // web-79: el mensaje de resultado (éxito, cuenta existente o error) se ve y recibe el foco
  const resultRef = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (status === 'done' || status === 'exists') revealMessage(resultRef.current);
  }, [status]);
  useEffect(() => {
    if (formError) revealMessage(errorRef.current);
  }, [formError]);

  // ¿Hay sesión? GET /api/auth/session-status no rota el token (solo lo lee) y responde 200 siempre
  useEffect(() => {
    let alive = true;
    fetch(`${API_BASE}/api/auth/session-status`, { credentials: 'include' })
      .then((r) => (r.ok ? (r.json() as Promise<{ signedIn?: boolean }>) : { signedIn: false }))
      .then((d) => alive && setSession(d.signedIn ? 'in' : 'out'))
      .catch(() => alive && setSession('out'));
    return () => {
      alive = false;
    };
  }, []);

  const countries = useMemo(
    () => [...PARTNER_COUNTRIES].sort((a, b) => a.name[lang].localeCompare(b.name[lang], lang)),
    [lang]
  );

  const set = <K extends keyof Values>(key: K, value: Values[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
  };

  /** Valida con el mismo esquema que la API; con Google no hacen falta correo ni contraseña. */
  function validate(withPassword: boolean): PartnerSignupInput | null {
    const body = {
      ...values,
      email: withPassword ? values.email : 'google@example.com',
      password: withPassword ? values.password : 'Google1234',
      language: lang,
      turnstileToken: token || (TURNSTILE_SITE_KEY ? '' : 'local'),
      ...(ref ? { ref } : {}),
      // web-71b: la zona del navegador (con correo y con Google: va también en el borrador)
      ...(signupTimeZone() ? { timezone: signupTimeZone() } : {}),
    };
    const parsed = partnerSignupSchema.safeParse(body);
    if (parsed.success) {
      setErrors({});
      return parsed.data;
    }
    const next: FieldErrors = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0] as FieldName;
      if (!FIELD_ORDER.includes(key) || next[key]) continue;
      next[key] = t(`${F}.errors.${key}`);
    }
    setErrors(next);
    if (Object.keys(next).length === 0) setFormError(t(`${F}.errors.captcha`));
    const first = FIELD_ORDER.find((k) => next[k]);
    if (first) document.getElementById(`${id}-${first}`)?.focus();
    return null;
  }

  function keepDraft() {
    savePartnerDraft({
      displayName: values.displayName,
      country: values.country,
      website: values.website,
      promotionPlan: values.promotionPlan,
    });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (status === 'sending' || status === 'google') return;
    setFormError('');
    const data = validate(true);
    if (!data) return;
    setStatus('sending');
    try {
      const res = await fetch(`${API_BASE}/api/auth/register-partner`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (res.ok) {
        // web-67: cuenta y solicitud de socio en un paso
        // web-76: con consentimiento de publicidad, también el correo cifrado (SHA-256)
        void trackSignUp({ method: 'email', flow: 'partner', promo: 'no' }, values.email);
        track('partner_apply', { flow: 'site' });
        setStatus('done');
        return;
      }
      const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
      const code = body?.error?.code;
      if (code === 'EMAIL_TAKEN') {
        // No se crea nada: al iniciar sesión, Socios aparece con lo que escribió
        keepDraft();
        setStatus('exists');
        return;
      }
      setFormError(
        code === 'ORG_SLUG_TAKEN'
          ? t(`${F}.errors.nameTaken`)
          : code === 'CAPTCHA_FAILED'
            ? t(`${F}.errors.captcha`)
            : res.status === 429
              ? t(`${F}.errors.rateLimited`)
              : t(`${F}.errors.generic`)
      );
      setStatus('idle');
    } catch {
      setFormError(t(`${F}.errors.network`));
      setStatus('idle');
    }
    setToken('');
    setCaptchaReset((n) => n + 1);
  }

  async function continueWithGoogle() {
    if (status === 'sending' || status === 'google') return;
    setFormError('');
    const data = validate(false);
    if (!data) return;
    setStatus('google');
    try {
      const { email: _e, password: _p, ...draft } = data;
      void _e;
      void _p;
      const res = await fetch(`${API_BASE}/api/auth/partner-draft`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      if (!res.ok) throw new Error(String(res.status));
      const { token: partnerDraft } = (await res.json()) as { token: string };
      // Si la cuenta ya existía, Socios se prellena con esto al volver
      keepDraft();
      window.location.assign(oauthStartHref('google', { intent: 'register', lang, ref: ref || undefined, partnerDraft }));
    } catch {
      setFormError(t(`${F}.errors.generic`));
      setStatus('idle');
      setToken('');
      setCaptchaReset((n) => n + 1);
    }
  }

  if (session === 'in') {
    return (
      <div className={styles.form}>
        <h3 className={styles.title}>{t(`${F}.signedIn.title`)}</h3>
        <p className={styles.lead}>{t(`${F}.signedIn.text`)}</p>
        <SiteLink className={styles.submit} to="partnerPanel">
          {t(`${F}.signedIn.cta`)}
          <ArrowRight size={18} aria-hidden="true" />
        </SiteLink>
      </div>
    );
  }

  if (status === 'done') {
    return (
      <div ref={resultRef} className={`${styles.form} ${styles.result}`} role="status" tabIndex={-1}>
        <p className={styles.success}>
          <CheckCircle2 size={20} aria-hidden="true" />
          {t(`${F}.done.title`)}
        </p>
        <p className={styles.lead}>{t(`${F}.done.text`, { email: values.email })}</p>
      </div>
    );
  }

  if (status === 'exists') {
    return (
      <div ref={resultRef} className={`${styles.form} ${styles.result}`} role="status" tabIndex={-1}>
        <p className={styles.notice}>
          <Mail size={18} aria-hidden="true" />
          {t(`${F}.exists.title`)}
        </p>
        <p className={styles.lead}>{t(`${F}.exists.text`)}</p>
        <SiteLink className={styles.submit} href={partnerLoginHref()}>
          {t(`${F}.exists.cta`)}
          <ArrowRight size={18} aria-hidden="true" />
        </SiteLink>
      </div>
    );
  }

  const fieldProps = (name: FieldName) => ({
    id: `${id}-${name}`,
    'aria-invalid': errors[name] ? true : undefined,
    'aria-describedby': errors[name] ? `${id}-${name}-error` : undefined,
  });
  const fieldError = (name: FieldName) =>
    errors[name] ? (
      <p id={`${id}-${name}-error`} className={styles.fieldError}>
        <AlertCircle size={15} aria-hidden="true" />
        {errors[name]}
      </p>
    ) : null;
  const busy = status === 'sending' || status === 'google';

  return (
    <form className={styles.form} onSubmit={submit} noValidate aria-describedby={`${id}-note`}>
      <p id={`${id}-note`} className={styles.note}>{t(`${F}.note`)}</p>

      <button type="button" className={styles.google} onClick={() => void continueWithGoogle()} disabled={busy} aria-busy={status === 'google' || undefined}>
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z" />
          <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z" />
          <path fill="#FBBC05" d="M3.97 10.72a5.4 5.4 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3.01-2.33z" />
          <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z" />
        </svg>
        {t(`${F}.google`)}
      </button>
      <p className={styles.divider}><span>{t(`${F}.or`)}</span></p>

      <div className={styles.field}>
        <label htmlFor={`${id}-displayName`} className={styles.label}>{t(`${F}.displayName`)}</label>
        <input className={styles.input} value={values.displayName} onChange={(e) => set('displayName', e.target.value)} maxLength={120} autoComplete="organization" {...fieldProps('displayName')} />
        {fieldError('displayName')}
      </div>
      <div className={styles.row}>
        <div className={styles.field}>
          <label htmlFor={`${id}-email`} className={styles.label}>{t(`${F}.email`)}</label>
          <input className={styles.input} type="email" inputMode="email" value={values.email} onChange={(e) => set('email', e.target.value)} maxLength={254} autoComplete="email" {...fieldProps('email')} />
          {fieldError('email')}
        </div>
        <div className={styles.field}>
          <label htmlFor={`${id}-password`} className={styles.label}>{t(`${F}.password`)}</label>
          <input className={styles.input} type="password" value={values.password} onChange={(e) => set('password', e.target.value)} maxLength={128} autoComplete="new-password" {...fieldProps('password')} />
          {errors.password ? fieldError('password') : <p className={styles.help}>{t(`${F}.passwordHint`)}</p>}
        </div>
      </div>
      <div className={styles.row}>
        <div className={styles.field}>
          <label htmlFor={`${id}-country`} className={styles.label}>{t(`${F}.country`)}</label>
          <select className={styles.input} value={values.country} onChange={(e) => set('country', e.target.value)} {...fieldProps('country')}>
            <option value="">{t(`${F}.countryPlaceholder`)}</option>
            {countries.map((c) => (
              <option key={c.code} value={c.code}>{c.name[lang]}</option>
            ))}
            <option value={PARTNER_COUNTRY_OTHER}>{t(`${F}.countryOther`)}</option>
          </select>
          {fieldError('country')}
        </div>
        <div className={styles.field}>
          <label htmlFor={`${id}-website`} className={styles.label}>
            {t(`${F}.website`)} <span className={styles.optional}>{t(`${F}.optional`)}</span>
          </label>
          <input className={styles.input} type="url" inputMode="url" placeholder="https://" value={values.website} onChange={(e) => set('website', e.target.value)} maxLength={300} {...fieldProps('website')} />
          {fieldError('website')}
        </div>
      </div>
      <div className={styles.field}>
        <label htmlFor={`${id}-promotionPlan`} className={styles.label}>{t(`${F}.promotion`)}</label>
        <textarea className={styles.input} rows={4} value={values.promotionPlan} onChange={(e) => set('promotionPlan', e.target.value)} maxLength={2000} {...fieldProps('promotionPlan')} />
        {errors.promotionPlan ? fieldError('promotionPlan') : <p className={styles.help}>{t(`${F}.promotionHint`)}</p>}
      </div>

      <div className={styles.check}>
        <input
          type="checkbox"
          checked={values.acceptServiceTerms}
          onChange={(e) => set('acceptServiceTerms', e.target.checked)}
          aria-label={t(`${F}.serviceTermsLabel`)}
          {...fieldProps('acceptServiceTerms')}
        />
        <label htmlFor={`${id}-acceptServiceTerms`}>
          {t(`${F}.serviceTermsBefore`)}
          <SiteLink to="legalTerms" className={styles.legalLink}>{t(`${F}.termsLink`)}</SiteLink>
          {t(`${F}.serviceTermsAnd`)}
          <SiteLink to="legalPrivacy" className={styles.legalLink}>{t(`${F}.privacyLink`)}</SiteLink>
          {t(`${F}.serviceTermsAfter`)}
        </label>
      </div>
      {fieldError('acceptServiceTerms')}
      <div className={styles.check}>
        <input
          type="checkbox"
          checked={values.acceptTerms}
          onChange={(e) => set('acceptTerms', e.target.checked)}
          aria-label={t(`${F}.programTermsLabel`)}
          {...fieldProps('acceptTerms')}
        />
        <label htmlFor={`${id}-acceptTerms`}>
          {t(`${F}.programTermsBefore`)}
          <SiteLink to="partnerTerms" className={styles.legalLink}>{t(`${F}.programTermsLink`)}</SiteLink>
          {t(`${F}.programTermsAfter`)}
        </label>
      </div>
      {fieldError('acceptTerms')}

      <TurnstileField onToken={setToken} resetKey={captchaReset} language={lang} className={styles.captcha} />

      {formError && (
        <p ref={errorRef} className={`${styles.error} ${styles.result}`} role="alert" tabIndex={-1}>
          {formError}
        </p>
      )}
      <button type="submit" className={styles.submit} disabled={busy} aria-busy={status === 'sending' || undefined}>
        {status === 'sending' ? t(`${F}.sending`) : t(`${F}.submit`)}
        {status !== 'sending' && <ArrowRight size={18} aria-hidden="true" />}
      </button>
      <p className={styles.legal}>{t(`${F}.after`)}</p>
    </form>
  );
}
