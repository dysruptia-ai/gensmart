'use client';

import React from 'react';
import { PARTNER_HOLD_DAYS, type PartnerTerms, type PartnerTier } from '@gensmart/shared';
import { useTranslation } from '@/hooks/useTranslation';
import { appSiteHref } from '@/lib/app-links';
import { formatPercent } from '@/lib/formatters';
import { formatUsd } from '../Billing/billingFormat';
import styles from './PartnerTermsCard.module.css';

/** Nivel, porcentaje, facturas y bono del socio (los propios o los del programa) y enlace a los términos. */
export default function PartnerTermsCard({ tier, terms }: { tier: PartnerTier; terms: PartnerTerms }) {
  const { t, language } = useTranslation();
  const lang = language === 'es' ? 'es' : 'en';
  const v = {
    percent: formatPercent(terms.percent, lang),
    invoices: terms.invoices,
    bonus: formatUsd(terms.bonusUsd, lang),
    bonusOn: terms.bonusOnInvoice,
  };
  const rows: Array<[string, string]> = [
    [t('partners.terms.tier'), t(`partners.terms.tiers.${tier}`)],
    [t('partners.terms.percent'), t('partners.terms.percentValue', v)],
    [t('partners.terms.invoices'), t('partners.terms.invoicesValue', v)],
    [t('partners.terms.bonus'), t('partners.terms.bonusValue', v)],
    [t('partners.terms.hold'), t('partners.terms.holdValue', { days: PARTNER_HOLD_DAYS })],
    [t('partners.terms.payout'), t('partners.terms.payoutValue')],
  ];
  return (
    <section className={styles.card} aria-labelledby="partners-terms-title">
      <h2 id="partners-terms-title" className={styles.title}>{t('partners.terms.title')}</h2>
      <dl className={styles.list}>
        {rows.map(([k, val]) => (
          <div key={k} className={styles.row}>
            <dt>{k}</dt>
            <dd>{val}</dd>
          </div>
        ))}
      </dl>
      <a className={styles.link} href={appSiteHref('partnerTerms', lang)} target="_blank" rel="noopener">
        {t('partners.terms.read')}
      </a>
    </section>
  );
}
