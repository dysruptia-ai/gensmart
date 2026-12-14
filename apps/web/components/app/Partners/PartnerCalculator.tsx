'use client';

import React, { useId, useState } from 'react';
import { PRICING, partnerEarningsEstimate, type PartnerInterval, type PartnerTerms } from '@gensmart/shared';
import { useTranslation } from '@/hooks/useTranslation';
import { planLabel } from '../Billing/billingFormat';
import { formatPartnerUsd } from './partnersFormat';
import table from './PartnerCommissions.module.css';
import styles from './PartnerPanel.module.css';

const PLANS = Object.keys(PRICING) as Array<keyof typeof PRICING>;
const INTERVALS: PartnerInterval[] = ['monthly', 'quarterly', 'yearly'];

/**
 * web-85: "Cuánto puedes ganar". Plan, intervalo y clientes nuevos al mes → comisión estimada mes a mes
 * en 12 meses más los bonos de activación (`partnerEarningsEstimate`, con las condiciones del socio).
 */
export default function PartnerCalculator({ terms }: { terms: PartnerTerms }) {
  const { t, language } = useTranslation();
  const id = useId();
  const [plan, setPlan] = useState<string>('pro');
  const [interval, setInterval] = useState<PartnerInterval>('monthly');
  const [clients, setClients] = useState(2);
  const est = partnerEarningsEstimate({ plan, interval, newClientsPerMonth: clients, terms });
  const usd = (n: number) => formatPartnerUsd(n, language);
  const max = Math.max(1, ...est.months.map((m) => m.totalUsd));

  return (
    <section className={styles.card} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className={styles.title}>{t('partners.calc.title')}</h2>
      <p className={styles.lead}>{t('partners.calc.lead')}</p>
      <div className={styles.filters}>
        <label className={styles.field}>
          {t('partners.calc.plan')}
          <select className={styles.select} value={plan} onChange={(e) => setPlan(e.target.value)}>
            {PLANS.map((p) => (
              <option key={p} value={p}>{planLabel(p)}</option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          {t('partners.calc.interval')}
          <select className={styles.select} value={interval} onChange={(e) => setInterval(e.target.value as PartnerInterval)}>
            {INTERVALS.map((i) => (
              <option key={i} value={i}>{t(`partners.calc.intervals.${i}`)}</option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          {t('partners.calc.clients')}
          <input
            className={styles.input}
            type="number"
            inputMode="numeric"
            min={0}
            max={500}
            value={clients}
            onChange={(e) => setClients(Math.min(500, Math.max(0, Math.floor(Number(e.target.value) || 0))))}
          />
        </label>
      </div>
      <dl className={styles.calcTotals} aria-live="polite">
        <div className={table.total}>
          <dt>{t('partners.calc.total')}</dt>
          <dd>{usd(est.totalUsd)}</dd>
        </div>
        <div className={table.total}>
          <dt>{t('partners.calc.commission')}</dt>
          <dd>{usd(est.commissionUsd)}</dd>
        </div>
        <div className={table.total}>
          <dt>{t('partners.calc.bonus')}</dt>
          <dd>{usd(est.bonusUsd)}</dd>
        </div>
      </dl>
      <div className={styles.bars} aria-hidden="true">
        {est.months.map((m) => (
          <div key={m.month} className={styles.bar} title={`${t('partners.calc.monthN', { n: m.month })}: ${usd(m.totalUsd)}`}>
            {m.bonusUsd > 0 && <div className={`${styles.barFill} ${styles.barBonus}`} style={{ height: `${(m.bonusUsd / max) * 100}%` }} />}
            <div className={styles.barFill} style={{ height: `${(m.commissionUsd / max) * 100}%` }} />
          </div>
        ))}
      </div>
      <div className={styles.barLabels} aria-hidden="true">
        {est.months.map((m) => (
          <span key={m.month}>{m.month}</span>
        ))}
      </div>
      <table className="gsSr">
        <caption>{t('partners.calc.title')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('partners.calc.month')}</th>
            <th scope="col">{t('partners.calc.amount')}</th>
          </tr>
        </thead>
        <tbody>
          {est.months.map((m) => (
            <tr key={m.month}>
              <th scope="row">{t('partners.calc.monthN', { n: m.month })}</th>
              <td>{usd(m.totalUsd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={styles.note}>{t('partners.calc.note')}</p>
    </section>
  );
}
