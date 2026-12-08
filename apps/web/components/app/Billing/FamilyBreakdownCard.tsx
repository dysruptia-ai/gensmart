'use client';

import React from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { formatCount, type BreakdownRow } from './billingFormat';
import styles from './FamilyBreakdownCard.module.css';

interface Props {
  rows: BreakdownRow[];
}

/** web-60: en una madre con subcuentas, lo que gastó cada cuenta este mes (la madre primero). */
export default function FamilyBreakdownCard({ rows }: Props) {
  const { t, language } = useTranslation();
  const n = (v: number) => formatCount(v, language);
  return (
    <section className={styles.card} aria-labelledby="billing-breakdown-title">
      <div>
        <h2 id="billing-breakdown-title" className={styles.title}>
          {t('billing.breakdown.title')}
        </h2>
        <p className={styles.lead}>{t('billing.breakdown.lead')}</p>
      </div>
      <div className={styles.scroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">{t('billing.breakdown.account')}</th>
              <th scope="col" className={styles.num}>{t('billing.usage.messages')}</th>
              <th scope="col" className={styles.num}>{t('billing.usage.agents')}</th>
              <th scope="col" className={styles.num}>{t('billing.usage.contacts')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.orgId}>
                <th scope="row" className={styles.account}>
                  {r.name}
                  {i === 0 && <span className={styles.tag}>{t('billing.breakdown.main')}</span>}
                </th>
                <td className={styles.num}>{n(r.messages)}</td>
                <td className={styles.num}>{n(r.agents)}</td>
                <td className={styles.num}>{n(r.contacts)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
