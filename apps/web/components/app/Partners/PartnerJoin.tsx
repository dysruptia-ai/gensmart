'use client';

import React, { useState } from 'react';
import { BadgePercent, Gift, Clock } from 'lucide-react';
import { PARTNER_HOLD_DAYS, partnerApplicationSchema, type PartnerTerms } from '@gensmart/shared';
import { api, ApiError } from '@/lib/api';
import { appSiteHref } from '@/lib/app-links';
import { formatPercent } from '@/lib/formatters';
import { useTranslation } from '@/hooks/useTranslation';
import { AppButton, Checkbox, Notice, TextField } from '..';
import { formatUsd } from '../Billing/billingFormat';
import styles from './PartnerJoin.module.css';

interface PartnerJoinProps {
  program: PartnerTerms;
  onApplied: () => void;
}

type Field = 'displayName' | 'country' | 'website' | 'promotionPlan' | 'acceptTerms';

/** Sin solicitud: el programa en tres líneas (números de PARTNER_PROGRAM) y el formulario corto. */
export default function PartnerJoin({ program, onApplied }: PartnerJoinProps) {
  const { t, language } = useTranslation();
  const lang = language === 'es' ? 'es' : 'en';
  const v = {
    percent: formatPercent(program.percent, lang),
    invoices: program.invoices,
    bonus: formatUsd(program.bonusUsd, lang),
    bonusOn: program.bonusOnInvoice,
    days: PARTNER_HOLD_DAYS,
  };

  const [displayName, setDisplayName] = useState('');
  const [country, setCountry] = useState('');
  const [website, setWebsite] = useState('');
  const [promotionPlan, setPromotionPlan] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [formError, setFormError] = useState('');
  const [sending, setSending] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = partnerApplicationSchema.safeParse({ displayName, country, website, promotionPlan, language: lang, acceptTerms });
    if (!parsed.success) {
      const next: Partial<Record<Field, string>> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as Field;
        if (next[key]) continue;
        next[key] =
          key === 'website' ? t('partners.join.errors.website')
          : key === 'promotionPlan' ? t('partners.join.errors.promotion')
          : key === 'acceptTerms' ? t('partners.join.errors.terms')
          : t('partners.join.errors.required');
      }
      setErrors(next);
      return;
    }
    setErrors({});
    setFormError('');
    setSending(true);
    try {
      await api.post('/api/partners/apply', parsed.data);
      onApplied();
    } catch (err) {
      setFormError(err instanceof ApiError && err.status === 409 ? t('partners.join.errors.already') : t('partners.join.errors.generic'));
      if (err instanceof ApiError && err.status === 409) onApplied();
    } finally {
      setSending(false);
    }
  }

  return (
    <div className={styles.wrap}>
      <section className={styles.card} aria-labelledby="partners-join-title">
        <h2 id="partners-join-title" className={styles.heading}>{t('partners.join.title', v)}</h2>
        <p className={styles.lead}>{t('partners.join.lead')}</p>
        <ul className={styles.points}>
          <li><BadgePercent size={18} aria-hidden="true" /><span>{t('partners.join.commission', v)}</span></li>
          <li><Gift size={18} aria-hidden="true" /><span>{t('partners.join.bonus', v)}</span></li>
          <li><Clock size={18} aria-hidden="true" /><span>{t('partners.join.hold', v)}</span></li>
        </ul>
      </section>

      <form className={styles.card} onSubmit={submit} noValidate aria-labelledby="partners-form-title">
        <h2 id="partners-form-title" className={styles.title}>{t('partners.join.formTitle')}</h2>
        {formError && <Notice kind="error">{formError}</Notice>}
        <TextField label={t('partners.join.displayName')} value={displayName} onChange={(e) => setDisplayName(e.target.value)} error={errors.displayName} maxLength={120} autoComplete="organization" />
        <TextField label={t('partners.join.country')} value={country} onChange={(e) => setCountry(e.target.value)} error={errors.country} maxLength={80} autoComplete="country-name" />
        <TextField label={t('partners.join.website')} value={website} onChange={(e) => setWebsite(e.target.value)} error={errors.website} maxLength={300} type="url" inputMode="url" placeholder="https://" />
        <div className={styles.field}>
          <label htmlFor="partners-promotion" className={styles.label}>{t('partners.join.promotion')}</label>
          <textarea
            id="partners-promotion"
            className={styles.textarea}
            value={promotionPlan}
            onChange={(e) => setPromotionPlan(e.target.value)}
            rows={4}
            maxLength={2000}
            aria-invalid={errors.promotionPlan ? true : undefined}
            aria-describedby={errors.promotionPlan ? 'partners-promotion-error' : 'partners-promotion-help'}
          />
          {errors.promotionPlan
            ? <p id="partners-promotion-error" className={styles.error}>{errors.promotionPlan}</p>
            : <p id="partners-promotion-help" className={styles.help}>{t('partners.join.promotionHint')}</p>}
        </div>
        <Checkbox checked={acceptTerms} onChange={(e) => setAcceptTerms(e.target.checked)} error={errors.acceptTerms}>
          {t('partners.join.termsBefore')}
          <a href={appSiteHref('partnerTerms', lang)} target="_blank" rel="noopener">{t('partners.join.termsLink')}</a>
          {t('partners.join.termsAfter')}
        </Checkbox>
        <AppButton type="submit" loading={sending} disabled={sending} fullWidth={false}>
          {sending ? t('partners.join.sending') : t('partners.join.submit')}
        </AppButton>
      </form>
    </div>
  );
}
