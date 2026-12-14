'use client';

import React from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { int, marginTone, pct, usd } from '../financeFormat';
import adminStyles from '../Admin.module.css';
import styles from './Finance.module.css';
import FinanceHelp from './FinanceHelp';
import type { LoadState } from './useFinance';
import type { Summary } from './financeTypes';

interface Kpi {
  id: string;
  value: string;
  sub?: string;
  tone?: 'ok' | 'warn' | 'err' | 'none';
}

/** Las tarjetas de KPI de arriba, con su ayuda (cómo se calcula). */
export default function FinanceKpis({ result, retry }: { result: LoadState<Summary>; retry: () => void }) {
  const { t, language } = useTranslation();
  const ids = ['mrr', 'arr', 'netRevenue', 'aiCost', 'margin', 'paying', 'trial', 'trialConversion', 'churn'];

  if (result.state !== 'ready') {
    return (
      <div className={styles.kpis} aria-busy={result.state === 'loading'}>
        {result.state === 'error' ? (
          <div className={adminStyles.card} role="alert">
            <p className={adminStyles.muted}>{t('admin.common.loadError')}</p>
            <button type="button" className={adminStyles.link} onClick={retry}>
              {t('admin.common.retry')}
            </button>
          </div>
        ) : (
          ids.map((id) => (
            <div key={id} className={adminStyles.kpi}>
              <span className={styles.skel} />
              <span className={`${styles.skel} ${styles.skelLg}`} />
            </div>
          ))
        )}
      </div>
    );
  }

  const s = result.data;
  const mv = s.mrr.movements;
  const kpis: Kpi[] = [
    { id: 'mrr', value: usd(s.mrr.mrrUsd, language), sub: t('admin.finance.kpi.mrrSub', { arpa: s.mrr.arpaUsd === null ? '—' : usd(s.mrr.arpaUsd, language) }) },
    { id: 'arr', value: usd(s.mrr.arrUsd, language, true) },
    {
      id: 'netRevenue',
      value: usd(s.revenue.netRevenueUsd, language),
      sub: t(s.revenue.netSource === 'stripe' ? 'admin.finance.kpi.netFromStripe' : 'admin.finance.kpi.netFromDb'),
    },
    {
      id: 'aiCost',
      value: usd(s.aiCost.totalUsd, language),
      sub: s.aiCost.responsesWithoutCost > 0
        ? t('admin.finance.kpi.aiCostMissing', { count: int(s.aiCost.responsesWithoutCost, language), total: int(s.aiCost.responses, language) })
        : t('admin.finance.kpi.aiCostSub', { count: int(s.aiCost.responses, language) }),
    },
    {
      id: 'margin',
      value: s.margin.percent === null ? '—' : pct(s.margin.percent, language),
      sub: t('admin.finance.kpi.marginSub', { usd: usd(s.margin.usd, language), target: s.margin.targetPercent }),
      tone: marginTone(s.margin.percent),
    },
    { id: 'paying', value: int(s.customers.payingTotal, language) },
    {
      id: 'trial',
      value: int(s.customers.trial, language),
      sub: s.customers.trialWithCard > 0 ? t('admin.finance.kpi.trialSub', { count: int(s.customers.trialWithCard, language) }) : undefined,
    },
    {
      id: 'trialConversion',
      value: pct(s.customers.trialConversion.percent, language),
      sub: t('admin.finance.kpi.trialConversionSub', {
        converted: int(s.customers.trialConversion.converted, language),
        total: int(s.customers.trialConversion.converted + s.customers.trialConversion.expiredUnpaid, language),
      }),
    },
    {
      id: 'churn',
      value: pct(mv?.customerChurnPercent ?? null, language),
      sub: t('admin.finance.kpi.churnSub', { mrr: pct(mv?.mrrChurnPercent ?? null, language), count: int(mv?.churnedCustomers ?? 0, language) }),
    },
  ];

  return (
    <div className={styles.kpis}>
      {kpis.map((k) => (
        <div key={k.id} className={`${adminStyles.kpi} ${k.tone && k.tone !== 'none' ? styles[`kpi_${k.tone}`] : ''}`}>
          <span className={adminStyles.kpiLabel}>
            {t(`admin.finance.kpi.${k.id}`)}
            <FinanceHelp label={t('admin.finance.helpFor', { name: t(`admin.finance.kpi.${k.id}`) })} text={t(`admin.finance.help.${k.id}`)} />
          </span>
          <b className={`${adminStyles.kpiValue} ${k.tone && k.tone !== 'none' ? styles[`tone_${k.tone}`] : ''}`}>{k.value}</b>
          {k.sub && <span className={adminStyles.kpiSub}>{k.sub}</span>}
        </div>
      ))}
    </div>
  );
}
