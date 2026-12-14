'use client';

import React, { useState } from 'react';
import { Lock, Save } from 'lucide-react';
import {
  PARTNER_BANK_ACCOUNT_TYPES,
  PARTNER_COUNTRIES,
  PARTNER_PAYOUT_METHODS,
  type PartnerBankAccountType,
  type PartnerPayoutMethod,
  type PartnerPayoutMethodView,
} from '@gensmart/shared';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import { AppButton, Notice } from '..';
import {
  bankFieldsFor,
  EMPTY_PAYOUT_FORM,
  fieldErrors,
  payoutMethodBody,
  validatePayoutForm,
  type PayoutField,
  type PayoutFieldErrors,
  type PayoutMethodForm,
} from './payoutFormat';
import panel from './PartnerPanel.module.css';
import styles from './PartnerPayouts.module.css';

interface PartnerPayoutMethodFormProps {
  method: PartnerPayoutMethodView | null;
  available: boolean;
  formatDate: (iso: string) => string;
  onSaved: () => void;
}

const OTHER = 'other';

/**
 * web-86: método de pago (Wise, PayPal o cuenta bancaria). Después de guardar solo se ve enmascarado
 * (`p***@gmail.com`, `****1234`); para cambiarlo se escribe completo otra vez. El formulario se limpia al
 * guardar: el dato no queda en la página.
 */
export default function PartnerPayoutMethodForm({ method, available, formatDate, onSaved }: PartnerPayoutMethodFormProps) {
  const { t, language } = useTranslation();
  const lang = language === 'es' ? 'es' : 'en';
  const [editing, setEditing] = useState(!method);
  const [form, setForm] = useState<PayoutMethodForm>(EMPTY_PAYOUT_FORM);
  const [countryChoice, setCountryChoice] = useState('');
  const [errors, setErrors] = useState<PayoutFieldErrors>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<PartnerPayoutMethodView | null>(null);
  const bank = bankFieldsFor(form.country);

  const set = <K extends keyof PayoutMethodForm>(key: K, value: PayoutMethodForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (key !== 'method') setErrors((e) => ({ ...e, [key as PayoutField]: undefined }));
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const local = validatePayoutForm(form);
    setErrors(local);
    if (Object.keys(local).length) return;
    setBusy(true);
    try {
      const res = await api.put<{ method: PartnerPayoutMethodView }>('/api/partners/me/payout-method', payoutMethodBody(form));
      setSaved(res.method);
      setForm(EMPTY_PAYOUT_FORM);
      setCountryChoice('');
      setEditing(false);
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.status === 400 && Array.isArray(err.details?.['fields'])) {
        setErrors(fieldErrors(err.details['fields'] as Array<{ field: string; code: string }>));
      } else if (err instanceof ApiError && err.status === 429) {
        setError(t('partners.payout.method.tooMany'));
      } else if (err instanceof ApiError && err.code === 'PAYOUT_METHOD_UNAVAILABLE') {
        setError(t('partners.payout.unavailable'));
      } else {
        setError(t('partners.payout.method.error'));
      }
    } finally {
      setBusy(false);
    }
  }

  const fieldError = (f: PayoutField) =>
    errors[f] ? (
      <span id={`payout-${f}-error`} className={styles.fieldError}>{t(`partners.payout.errors.${errors[f]}`)}</span>
    ) : null;

  const input = (f: PayoutField, opts: { label: string; type?: string; autoComplete?: string; full?: boolean; hint?: string; inputMode?: 'numeric' | 'email' | 'text' }) => (
    <label className={`${panel.field} ${opts.full ? styles.full : ''}`}>
      {opts.label}
      <input
        className={panel.input}
        type={opts.type ?? 'text'}
        inputMode={opts.inputMode}
        autoComplete={opts.autoComplete ?? 'off'}
        spellCheck={false}
        value={form[f]}
        aria-invalid={!!errors[f] || undefined}
        aria-describedby={errors[f] ? `payout-${f}-error` : undefined}
        onChange={(e) => set(f, e.target.value as never)}
      />
      {opts.hint && <span className={panel.sub}>{opts.hint}</span>}
      {fieldError(f)}
    </label>
  );

  const current = saved ?? method;

  return (
    <section className={panel.card} aria-labelledby="partners-method-title">
      <div className={styles.headRow}>
        <h2 id="partners-method-title" className={panel.title}>{t('partners.payout.method.title')}</h2>
        {current && (
          <span className={`${styles.badge} ${styles.approved}`}>
            <Lock size={12} aria-hidden="true" />
            {t('partners.payout.method.encrypted')}
          </span>
        )}
      </div>
      <p className={panel.lead}>{t('partners.payout.method.lead')}</p>
      {!available && <Notice kind="warning">{t('partners.payout.unavailable')}</Notice>}

      {current && !editing && (
        <>
          <dl className={styles.facts}>
            <dt>{t('partners.payout.method.method')}</dt>
            <dd>{t(`partners.payout.method.methods.${current.method}`)}</dd>
            <dt>{current.method === 'bank' ? t('partners.payout.method.account') : t('partners.payout.method.email')}</dt>
            <dd className={styles.masked}>{current.masked}</dd>
            <dt>{t('partners.payout.method.updated')}</dt>
            <dd>{formatDate(current.updatedAt)}</dd>
          </dl>
          {current.holderMismatch && <Notice kind="warning">{t('partners.payout.method.holderMismatch')}</Notice>}
          {saved && <Notice kind="success">{t('partners.payout.method.saved')}</Notice>}
          {available && (
            <div className={panel.actions}>
              <button type="button" className={panel.pill} onClick={() => { setSaved(null); setEditing(true); }}>
                {t('partners.payout.method.change')}
              </button>
            </div>
          )}
        </>
      )}

      {available && editing && (
        <form className={panel.form} onSubmit={(e) => void submit(e)} noValidate autoComplete="off">
          <fieldset className={styles.question}>
            <legend>{t('partners.payout.method.how')}</legend>
            <div className={styles.options}>
              {PARTNER_PAYOUT_METHODS.map((m: PartnerPayoutMethod) => (
                <label key={m} className={styles.option}>
                  <input type="radio" name="payout-method" value={m} checked={form.method === m} onChange={() => set('method', m)} />
                  {t(`partners.payout.method.methods.${m}`)}
                </label>
              ))}
            </div>
          </fieldset>

          {form.method !== 'bank' ? (
            input('email', {
              label: t(`partners.payout.method.emailFor.${form.method}`),
              type: 'email',
              inputMode: 'email',
              full: true,
            })
          ) : (
            <div className={styles.fields}>
              {input('holderName', { label: t('partners.payout.method.holderName'), full: true, hint: t('partners.payout.method.holderHint') })}
              {input('bankName', { label: t('partners.payout.method.bankName') })}
              <label className={panel.field}>
                {t('partners.payout.method.country')}
                <select
                  className={panel.select}
                  value={countryChoice}
                  aria-invalid={!!errors.country || undefined}
                  onChange={(e) => {
                    setCountryChoice(e.target.value);
                    set('country', e.target.value === OTHER ? '' : e.target.value);
                  }}
                >
                  <option value="">{t('partners.payout.method.chooseCountry')}</option>
                  {PARTNER_COUNTRIES.map((c) => (
                    <option key={c.code} value={c.code.toUpperCase()}>{c.name[lang]}</option>
                  ))}
                  <option value={OTHER}>{t('partners.payout.method.otherCountry')}</option>
                </select>
                {countryChoice !== OTHER && fieldError('country')}
              </label>
              {countryChoice === OTHER &&
                input('country', { label: t('partners.payout.method.countryCode'), hint: t('partners.payout.method.countryCodeHint') })}
              <label className={panel.field}>
                {t('partners.payout.method.accountType')}
                <select className={panel.select} value={form.accountType} onChange={(e) => set('accountType', e.target.value as PartnerBankAccountType)}>
                  {PARTNER_BANK_ACCOUNT_TYPES.map((a) => (
                    <option key={a} value={a}>{t(`partners.payout.method.accountTypes.${a}`)}</option>
                  ))}
                </select>
              </label>
              {bank.iban && input('iban', { label: 'IBAN', full: true })}
              {bank.accountNumber && input('accountNumber', { label: t('partners.payout.method.accountNumber'), inputMode: 'numeric', hint: t('partners.payout.method.accountNumberHint') })}
              {bank.aba && input('aba', { label: t('partners.payout.method.aba'), inputMode: 'numeric' })}
              {input('swift', { label: bank.swift === 'required' ? 'SWIFT / BIC' : t('partners.payout.method.swiftOptional') })}
            </div>
          )}

          <p className={styles.small}>{t('partners.payout.method.privacy')}</p>
          {error && <p className={panel.error} role="alert">{error}</p>}
          <div className={panel.actions}>
            <AppButton type="submit" size="sm" fullWidth={false} loading={busy}>
              <Save size={14} aria-hidden="true" />
              {busy ? t('partners.payout.method.saving') : t('partners.payout.method.save')}
            </AppButton>
            {current && (
              <button type="button" className={panel.pill} onClick={() => { setEditing(false); setForm(EMPTY_PAYOUT_FORM); setErrors({}); }}>
                {t('partners.payout.cancel')}
              </button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
