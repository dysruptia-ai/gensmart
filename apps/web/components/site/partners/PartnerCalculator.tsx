'use client';

import { useId, useState } from 'react';
import { PRICING, partnerEarningsEstimate, type PartnerInterval } from '@gensmart/shared';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import { isSiteLanguage } from '@/lib/site-routes';
import { PLAN_NAMES } from '../pricing/pricingData';
import { P } from './partnersData';
import styles from './PartnerCalculator.module.css';

const PLANS = Object.keys(PRICING) as Array<keyof typeof PRICING>;
const INTERVALS: PartnerInterval[] = ['monthly', 'quarterly', 'yearly'];

/** web-85: "Cuánto puedes ganar" en /partners (la misma cuenta que el panel: `partnerEarningsEstimate`). */
export default function PartnerCalculator() {
  const { t, language } = useSiteTranslation();
  const lang = isSiteLanguage(language) ? language : 'en';
  const id = useId();
  const [plan, setPlan] = useState<string>('pro');
  const [interval, setInterval] = useState<PartnerInterval>('monthly');
  const [clients, setClients] = useState(2);
  const est = partnerEarningsEstimate({ plan, interval, newClientsPerMonth: clients });
  const usd = (n: number) =>
    new Intl.NumberFormat(lang === 'es' ? 'es-CO' : 'en-US', { style: 'currency', currency: 'USD', currencyDisplay: 'symbol', maximumFractionDigits: 0 }).format(n);
  const max = Math.max(1, ...est.months.map((m) => m.totalUsd));

  return (
    <div className={styles.calc}>
      <div className={styles.inputs}>
        <label className={styles.field} htmlFor={`${id}-plan`}>
          {t(`${P}.calc.plan`)}
          <select id={`${id}-plan`} className={styles.control} value={plan} onChange={(e) => setPlan(e.target.value)}>
            {PLANS.map((p) => (
              <option key={p} value={p}>{PLAN_NAMES[p]}</option>
            ))}
          </select>
        </label>
        <label className={styles.field} htmlFor={`${id}-interval`}>
          {t(`${P}.calc.interval`)}
          <select id={`${id}-interval`} className={styles.control} value={interval} onChange={(e) => setInterval(e.target.value as PartnerInterval)}>
            {INTERVALS.map((i) => (
              <option key={i} value={i}>{t(`${P}.calc.intervals.${i}`)}</option>
            ))}
          </select>
        </label>
        <label className={styles.field} htmlFor={`${id}-clients`}>
          {t(`${P}.calc.clients`)}
          <input
            id={`${id}-clients`}
            className={styles.control}
            type="number"
            inputMode="numeric"
            min={0}
            max={500}
            value={clients}
            onChange={(e) => setClients(Math.min(500, Math.max(0, Math.floor(Number(e.target.value) || 0))))}
          />
        </label>
      </div>
      <div className={styles.result}>
        <dl className={styles.totals} aria-live="polite">
          <div>
            <dt>{t(`${P}.calc.total`)}</dt>
            <dd className={styles.big}>{usd(est.totalUsd)}</dd>
          </div>
          <div>
            <dt>{t(`${P}.calc.commission`)}</dt>
            <dd>{usd(est.commissionUsd)}</dd>
          </div>
          <div>
            <dt>{t(`${P}.calc.bonus`)}</dt>
            <dd>{usd(est.bonusUsd)}</dd>
          </div>
        </dl>
        <div className={styles.bars} aria-hidden="true">
          {est.months.map((m) => (
            <div key={m.month} className={styles.bar} title={`${t(`${P}.calc.monthN`, { n: m.month })}: ${usd(m.totalUsd)}`}>
              <div className={styles.fill} style={{ height: `${(m.totalUsd / max) * 100}%` }} />
              <span className={styles.barLabel}>{m.month}</span>
            </div>
          ))}
        </div>
        <table className={styles.sr}>
          <caption>{t(`${P}.calc.title`)}</caption>
          <thead>
            <tr>
              <th scope="col">{t(`${P}.calc.month`)}</th>
              <th scope="col">{t(`${P}.calc.amount`)}</th>
            </tr>
          </thead>
          <tbody>
            {est.months.map((m) => (
              <tr key={m.month}>
                <th scope="row">{t(`${P}.calc.monthN`, { n: m.month })}</th>
                <td>{usd(m.totalUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className={styles.note}>{t(`${P}.calc.note`)}</p>
      </div>
    </div>
  );
}
