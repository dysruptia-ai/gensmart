'use client';

import React from 'react';
import { PARTNER_COMMISSION_STATUSES, type PartnerCommissionStatus, type PartnerCommissionView } from '@gensmart/shared';
import { useTranslation } from '@/hooks/useTranslation';
import { commissionStatusInfo, formatPartnerUsd } from './partnersFormat';
import styles from './PartnerCommissions.module.css';

interface PartnerCommissionsProps {
  totals: Record<PartnerCommissionStatus, number>;
  commissions: PartnerCommissionView[];
  formatDate: (iso: string) => string;
}

const TONE: Record<PartnerCommissionStatus, string> = {
  pending: styles.pending ?? '',
  approved: styles.approved ?? '',
  paid: styles.paid ?? '',
  voided: styles.voided ?? '',
};

/** Totales por estado y la lista de comisiones, bonos y ajustes (cliente = nombre de la organización). */
export default function PartnerCommissions({ totals, commissions, formatDate }: PartnerCommissionsProps) {
  const { t, language } = useTranslation();
  const usd = (n: number) => formatPartnerUsd(n, language);
  return (
    <section className={styles.card} aria-labelledby="partners-commissions-title">
      <h2 id="partners-commissions-title" className={styles.title}>{t('partners.commissions.title')}</h2>
      <dl className={styles.totals}>
        {PARTNER_COMMISSION_STATUSES.map((s) => (
          <div key={s} className={styles.total}>
            <dt>{t(`partners.commissions.totals.${s}`)}</dt>
            <dd>{usd(totals[s])}</dd>
          </div>
        ))}
      </dl>
      {commissions.length === 0 ? (
        <p className={styles.empty}>{t('partners.commissions.empty')}</p>
      ) : (
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t('partners.commissions.customer')}</th>
                <th scope="col">{t('partners.commissions.concept')}</th>
                <th scope="col" className={styles.num}>{t('partners.commissions.amount')}</th>
                <th scope="col">{t('partners.commissions.status')}</th>
              </tr>
            </thead>
            <tbody>
              {commissions.map((c) => {
                const info = commissionStatusInfo(c);
                return (
                  <tr key={c.id}>
                    <td className={styles.customer}>{c.customer || '—'}</td>
                    <td>
                      {c.invoiceNumber === null
                        ? t('partners.commissions.kinds.manual')
                        : t(`partners.commissions.kinds.${c.kind}`, { n: c.invoiceNumber })}
                      {c.note && <span className={styles.note}>{c.note}</span>}
                    </td>
                    <td className={`${styles.num} ${c.amountUsd < 0 ? styles.negative : ''}`}>{usd(c.amountUsd)}</td>
                    <td className={styles.status}>
                      <span className={`${styles.badge} ${TONE[c.status]}`}>
                        {t(`partners.commissions.states.${info.key}`, info.showHoldDate ? { date: formatDate(c.holdUntil) } : undefined)}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
