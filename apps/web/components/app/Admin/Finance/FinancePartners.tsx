'use client';

import React from 'react';
import Link from 'next/link';
import { useTranslation } from '@/hooks/useTranslation';
import { financeQuery, int, usd, type FinanceFilters } from '../financeFormat';
import adminStyles from '../Admin.module.css';
import styles from './Finance.module.css';
import FinanceHelp from './FinanceHelp';
import FinanceState from './FinanceState';
import { useFinance } from './useFinance';
import type { PartnerFinance } from './financeTypes';

const COLS = ['referred', 'mrr', 'revenue', 'pending', 'approved', 'paid', 'net'] as const;

/** Pestaña Socios: referidos, MRR referido, comisiones por estado e ingreso neto después de comisión. */
export default function FinancePartners({ filters }: { filters: FinanceFilters }) {
  const { t, language } = useTranslation();
  const { result, retry } = useFinance<{ partners: PartnerFinance[] }>(`/api/admin/finance/partners?${financeQuery(filters)}`);
  return (
    <section className={adminStyles.card} aria-labelledby="fin-partners">
      <div>
        <h2 id="fin-partners" className={adminStyles.cardTitle}>{t('admin.finance.partners.title')}</h2>
        <p className={adminStyles.cardHelp}>{t('admin.finance.partners.help')}</p>
      </div>
      <FinanceState result={result} retry={retry}>
        {(d) =>
          d.partners.length === 0 ? (
            <p className={adminStyles.muted}>{t('admin.finance.partners.empty')}</p>
          ) : (
            <div className={adminStyles.tableWrap}>
              <table className={adminStyles.table}>
                <thead>
                  <tr>
                    <th scope="col">{t('admin.finance.partners.col.partner')}</th>
                    {COLS.map((c) => (
                      <th key={c} scope="col" className={adminStyles.num}>
                        {t(`admin.finance.partners.col.${c}`)}{' '}
                        <FinanceHelp label={t('admin.finance.helpFor', { name: t(`admin.finance.partners.col.${c}`) })} text={t(`admin.finance.help.partner_${c}`)} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {d.partners.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <Link href={`/admin/partners/${p.id}`} className={adminStyles.rowLink}>{p.name}</Link>
                        <span className={adminStyles.sub}>{p.code} · {t(`admin.partners.statuses.${p.status}`)}</span>
                      </td>
                      <td className={adminStyles.num}>
                        {int(p.referredPaying, language)}
                        <span className={adminStyles.sub}>{t('admin.finance.partners.ofReferred', { count: int(p.referredCustomers, language) })}</span>
                      </td>
                      <td className={adminStyles.num}>{usd(p.referredMrrUsd, language)}</td>
                      <td className={adminStyles.num}>{usd(p.referredRevenueUsd, language)}</td>
                      <td className={adminStyles.num}>{usd(p.commissions.pending, language)}</td>
                      <td className={adminStyles.num}>{usd(p.commissions.approved, language)}</td>
                      <td className={adminStyles.num}>{usd(p.commissions.paid, language)}</td>
                      <td className={`${adminStyles.num} ${p.netAfterCommissionUsd < 0 ? styles.neg : ''}`}>
                        <b>{usd(p.netAfterCommissionUsd, language)}</b>
                      </td>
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
