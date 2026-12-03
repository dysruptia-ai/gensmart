'use client';

import React from 'react';
import type { PartnerPeriodStats } from '@gensmart/shared';
import { useTranslation } from '@/hooks/useTranslation';
import { formatCount } from '../Billing/billingFormat';
import styles from './PartnerStats.module.css';

const METRICS = [
  { key: 'clicks', label: 'partners.stats.clicks' },
  { key: 'signups', label: 'partners.stats.signups' },
  { key: 'payingCustomers', label: 'partners.stats.paying' },
] as const;

/** Clics, registros y clientes que pagan: este mes y desde el inicio. */
export default function PartnerStats({ month, total }: { month: PartnerPeriodStats; total: PartnerPeriodStats }) {
  const { t, language } = useTranslation();
  return (
    <section className={styles.card} aria-labelledby="partners-stats-title">
      <h2 id="partners-stats-title" className={styles.title}>{t('partners.stats.title')}</h2>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col"><span className={styles.sr}>{t('partners.stats.title')}</span></th>
            <th scope="col" className={styles.num}>{t('partners.stats.month')}</th>
            <th scope="col" className={styles.num}>{t('partners.stats.total')}</th>
          </tr>
        </thead>
        <tbody>
          {METRICS.map((m) => (
            <tr key={m.key}>
              <th scope="row">{t(m.label)}</th>
              <td className={styles.num}>{formatCount(month[m.key], language)}</td>
              <td className={styles.num}>{formatCount(total[m.key], language)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
