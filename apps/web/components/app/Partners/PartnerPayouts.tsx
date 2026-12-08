'use client';

import React from 'react';
import type { PartnerPayoutView } from '@gensmart/shared';
import { useTranslation } from '@/hooks/useTranslation';
import { formatPartnerUsd } from './partnersFormat';
import styles from './PartnerCommissions.module.css';

/** web-65: los pagos que registró Admin (transferencias), con su referencia. */
export default function PartnerPayouts({ payouts, formatDay }: { payouts: PartnerPayoutView[]; formatDay: (isoDate: string) => string }) {
  const { t, language } = useTranslation();
  return (
    <section className={styles.card} aria-labelledby="partners-payouts-title">
      <h2 id="partners-payouts-title" className={styles.title}>{t('partners.payouts.title')}</h2>
      {payouts.length === 0 ? (
        <p className={styles.empty}>{t('partners.payouts.empty')}</p>
      ) : (
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t('partners.payouts.date')}</th>
                <th scope="col">{t('partners.payouts.reference')}</th>
                <th scope="col" className={styles.num}>{t('partners.payouts.amount')}</th>
              </tr>
            </thead>
            <tbody>
              {payouts.map((p) => (
                <tr key={p.id}>
                  <td>{formatDay(p.paidAt)}</td>
                  <td className={styles.customer}>{p.reference}</td>
                  <td className={styles.num}>{formatPartnerUsd(p.amountUsd, language)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
