'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import PageHeader from '@/components/app/PageHeader/PageHeader';
import { planLabel } from '../adminFormat';
import {
  FINANCE_PLANS,
  FINANCE_TABS,
  RANGE_PRESETS,
  financeQuery,
  matchingPreset,
  presetRange,
  type FinanceFilters,
  type FinanceTab,
} from '../financeFormat';
import adminStyles from '../Admin.module.css';
import styles from './Finance.module.css';
import { useFinance } from './useFinance';
import type { Summary } from './financeTypes';
import FinanceKpis from './FinanceKpis';
import FinanceOverview from './FinanceOverview';
import FinanceOrgs from './FinanceOrgs';
import FinanceAiCosts from './FinanceAiCosts';
import FinancePartners from './FinancePartners';
import FinanceHealth from './FinanceHealth';
import FinanceCohorts from './FinanceCohorts';

/**
 * web-83: Admin › Finanzas (solo superadmin, solo lectura). Filtros arriba (rango con atajos, plan y
 * socio), tarjetas de KPI del resumen y seis pestañas; cada una pide su endpoint con los mismos filtros.
 */
export default function AdminFinance() {
  const { t } = useTranslation();
  const [filters, setFilters] = useState<FinanceFilters>(() => ({ ...presetRange('thisMonth'), plan: '', partnerId: '' }));
  const [tab, setTab] = useState<FinanceTab>('overview');
  const [partners, setPartners] = useState<Array<{ id: string; name: string }>>([]);

  useEffect(() => {
    api
      .get<Array<{ id: string; name: string }>>('/api/admin/finance/partner-options')
      .then(setPartners)
      .catch(() => setPartners([]));
  }, []);

  const query = useMemo(() => financeQuery(filters), [filters]);
  const summary = useFinance<Summary>(`/api/admin/finance/summary?${query}`);
  const active = matchingPreset(filters);
  const set = (patch: Partial<FinanceFilters>) => setFilters((f) => ({ ...f, ...patch }));

  return (
    <>
      <PageHeader title={t('admin.finance.title')} subtitle={t('admin.finance.subtitle')} />
      <div className={adminStyles.body}>
        <section className={styles.filters} aria-label={t('admin.finance.filters.label')}>
          <div className={styles.presets} role="group" aria-label={t('admin.finance.filters.presets')}>
            {RANGE_PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                className={styles.chip}
                aria-pressed={active === p}
                onClick={() => set(presetRange(p))}
              >
                {t(`admin.finance.filters.${p}`)}
              </button>
            ))}
          </div>
          <div className={styles.filterRow}>
            <label className={adminStyles.filter}>
              {t('admin.finance.filters.from')}
              <input
                type="date"
                className={adminStyles.input}
                value={filters.from}
                max={filters.to}
                onChange={(e) => e.target.value && set({ from: e.target.value })}
              />
            </label>
            <label className={adminStyles.filter}>
              {t('admin.finance.filters.to')}
              <input
                type="date"
                className={adminStyles.input}
                value={filters.to}
                min={filters.from}
                onChange={(e) => e.target.value && set({ to: e.target.value })}
              />
            </label>
            <label className={adminStyles.filter}>
              {t('admin.finance.filters.plan')}
              <select className={adminStyles.select} value={filters.plan} onChange={(e) => set({ plan: e.target.value })}>
                <option value="">{t('admin.finance.filters.allPlans')}</option>
                {FINANCE_PLANS.map((p) => (
                  <option key={p} value={p}>
                    {planLabel(p, t)}
                  </option>
                ))}
              </select>
            </label>
            <label className={adminStyles.filter}>
              {t('admin.finance.filters.partner')}
              <select className={adminStyles.select} value={filters.partnerId} onChange={(e) => set({ partnerId: e.target.value })}>
                <option value="">{t('admin.finance.filters.allPartners')}</option>
                {partners.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className={adminStyles.muted}>{t('admin.finance.filters.tz')}</p>
        </section>

        <FinanceKpis result={summary.result} retry={summary.retry} />

        <nav className={styles.tabs} aria-label={t('admin.finance.tabsLabel')}>
          {FINANCE_TABS.map((id) => (
            <button
              key={id}
              type="button"
              className={styles.tab}
              aria-current={tab === id ? 'page' : undefined}
              onClick={() => setTab(id)}
            >
              {t(`admin.finance.tabs.${id}`)}
            </button>
          ))}
        </nav>

        {tab === 'overview' && <FinanceOverview result={summary.result} retry={summary.retry} />}
        {tab === 'organizations' && <FinanceOrgs filters={filters} />}
        {tab === 'aiCosts' && <FinanceAiCosts filters={filters} />}
        {tab === 'partners' && <FinancePartners filters={filters} />}
        {tab === 'health' && <FinanceHealth filters={filters} />}
        {tab === 'cohorts' && <FinanceCohorts filters={filters} />}
      </div>
    </>
  );
}
