'use client';

import React from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { financeQuery, heatLevel, int, monthLabel, pct, type FinanceFilters } from '../financeFormat';
import adminStyles from '../Admin.module.css';
import styles from './Finance.module.css';
import FinanceHelp from './FinanceHelp';
import FinanceState from './FinanceState';
import { useFinance } from './useFinance';
import type { Cohorts } from './financeTypes';

/** Pestaña Cohortes: % de cada mes de registro que paga al final del mes 0, 1, 2… (tabla de calor). */
export default function FinanceCohorts({ filters }: { filters: FinanceFilters }) {
  const { t, language } = useTranslation();
  // Las cohortes no usan el rango de fechas: siempre los últimos 12 meses
  const { result, retry } = useFinance<Cohorts>(`/api/admin/finance/cohorts?${financeQuery({ ...filters, from: '', to: '' })}`);
  return (
    <section className={adminStyles.card} aria-labelledby="fin-cohorts">
      <div>
        <h2 id="fin-cohorts" className={adminStyles.cardTitle}>
          {t('admin.finance.cohorts.title')}{' '}
          <FinanceHelp label={t('admin.finance.helpFor', { name: t('admin.finance.cohorts.title') })} text={t('admin.finance.help.cohorts')} />
        </h2>
        <p className={adminStyles.cardHelp}>{t('admin.finance.cohorts.help')}</p>
      </div>
      <FinanceState result={result} retry={retry}>
        {(c) =>
          c.cohorts.length === 0 ? (
            <p className={adminStyles.muted}>{t('admin.finance.empty')}</p>
          ) : (
            <div className={adminStyles.tableWrap}>
              <table className={`${adminStyles.table} ${styles.heat}`}>
                <thead>
                  <tr>
                    <th scope="col">{t('admin.finance.cohorts.cohort')}</th>
                    <th scope="col" className={adminStyles.num}>{t('admin.finance.cohorts.size')}</th>
                    {Array.from({ length: c.months }, (_, k) => (
                      <th key={k} scope="col" className={adminStyles.num}>{t('admin.finance.cohorts.month', { k })}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {c.cohorts.map((row) => (
                    <tr key={row.cohort}>
                      <th scope="row">{monthLabel(row.cohort, language)}</th>
                      <td className={adminStyles.num}>{int(row.size, language)}</td>
                      {row.retention.map((r, k) => {
                        const level = heatLevel(r);
                        return (
                          <td
                            key={k}
                            className={`${adminStyles.num} ${level >= 0 ? styles[`heat${level}`] : styles.heatNone}`}
                            title={r === null ? undefined : `${int(row.paying[k] ?? 0, language)} / ${int(row.size, language)}`}
                          >
                            {r === null ? '' : pct(r, language)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
      </FinanceState>
    </section>
  );
}
