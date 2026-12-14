'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, Download } from 'lucide-react';
import { api } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import StatusPill from '../StatusPill';
import { ORG_STATUSES, pageRange, planLabel, shortDate, statusShortKey } from '../adminFormat';
import { financeQuery, int, marginTone, pct, usd, type FinanceFilters } from '../financeFormat';
import adminStyles from '../Admin.module.css';
import styles from './Finance.module.css';
import FinanceHelp from './FinanceHelp';
import FinanceState from './FinanceState';
import { useFinance } from './useFinance';
import type { OrgFinanceList, OrgFinanceRow } from './financeTypes';

type Sort = 'name' | 'mrr' | 'netRevenue' | 'aiCost' | 'margin' | 'marginPercent' | 'conversations' | 'lastUse';

/** Descarga un CSV de la API con los filtros actuales. */
export async function downloadCsv(path: string, fallback: string): Promise<void> {
  const { blob, filename } = await api.download(path);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename ?? fallback;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function Row({ r }: { r: OrgFinanceRow }) {
  const { t, language } = useTranslation();
  const tone = marginTone(r.marginPercent);
  return (
    <tr>
      <td>
        <Link href={`/admin/organizations/${r.id}`} className={adminStyles.rowLink}>{r.name}</Link>
        <span className={adminStyles.sub}>
          {planLabel(r.plan, t)}
          {r.interval && ` · ${t(`admin.finance.interval.${r.interval}`)}${r.intervalKnown ? '' : '*'}`}
          {r.partner && ` · ${r.partner.name}`}
        </span>
      </td>
      <td><StatusPill org={{ status: r.status }} /></td>
      <td className={adminStyles.num}>{r.mrrUsd ? usd(r.mrrUsd, language) : '—'}</td>
      <td className={adminStyles.num}>{usd(r.netRevenueUsd, language)}</td>
      <td className={adminStyles.num}>
        {usd(r.aiCostUsd, language)}
        {r.byo && <span className={adminStyles.sub}>{t('admin.finance.orgs.byo')}</span>}
        {r.aiCostPercentOfPlan !== null && !r.byo && <span className={adminStyles.sub}>{pct(r.aiCostPercentOfPlan, language)}</span>}
      </td>
      <td className={adminStyles.num}>{r.commissionUsd ? usd(r.commissionUsd, language) : '—'}</td>
      <td className={adminStyles.num}>
        <b className={tone !== 'none' ? styles[`tone_${tone}`] : undefined}>{usd(r.marginUsd, language)}</b>
        <span className={adminStyles.sub}>{pct(r.marginPercent, language)}</span>
      </td>
      <td className={adminStyles.num}>
        {int(r.messagesUsed, language)}
        <span className={adminStyles.sub}>{r.messagesLimit ? pct(r.messagesPercent, language) : t('admin.finance.orgs.familyQuota')}</span>
      </td>
      <td className={adminStyles.num}>{int(r.conversations, language)}</td>
      <td className={adminStyles.muted}>{r.lastUseAt ? shortDate(r.lastUseAt, language) : '—'}</td>
    </tr>
  );
}

/** Pestaña Clientes: tabla por organización (paginada, ordenable, filtros) y las 10 más costosas. */
export default function FinanceOrgs({ filters }: { filters: FinanceFilters }) {
  const { t, language } = useTranslation();
  const [status, setStatus] = useState('');
  const [lowMargin, setLowMargin] = useState(false);
  const [sort, setSort] = useState<Sort>('aiCost');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [paging, setPaging] = useState({ page: 1, of: '' });
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);
  const limit = 25;

  const extra = { status, lowMargin: lowMargin ? '1' : undefined, sort, dir };
  // Otros filtros → primera página (la página guardada vale solo para la misma combinación)
  const signature = financeQuery(filters, extra);
  const page = paging.of === signature ? paging.page : 1;
  const setPage = (p: number) => setPaging({ page: p, of: signature });
  const { result, retry } = useFinance<OrgFinanceList>(`/api/admin/finance/organizations?${financeQuery(filters, { ...extra, page, limit })}`);

  const toggleSort = (s: Sort) => {
    if (s === sort) setDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSort(s);
      setDir(s === 'name' ? 'asc' : 'desc');
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    setExportError(false);
    try {
      await downloadCsv(`/api/admin/finance/organizations.csv?${financeQuery(filters, extra)}`, 'gensmart-finance-organizations.csv');
    } catch {
      setExportError(true);
    } finally {
      setExporting(false);
    }
  };

  const th = (s: Sort | null, key: string, num = true) => {
    const label = t(`admin.finance.orgs.col.${key}`);
    const help = <FinanceHelp label={t('admin.finance.helpFor', { name: label })} text={t(`admin.finance.help.col_${key}`)} />;
    if (!s) {
      return (
        <th scope="col" className={num ? adminStyles.num : undefined}>
          {label} {help}
        </th>
      );
    }
    const activeSort = sort === s;
    return (
      <th scope="col" className={num ? adminStyles.num : undefined} aria-sort={activeSort ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button type="button" className={styles.sortBtn} onClick={() => toggleSort(s)}>
          {label}
          {activeSort && (dir === 'asc' ? <ArrowUp size={12} aria-hidden="true" /> : <ArrowDown size={12} aria-hidden="true" />)}
        </button>
        {help}
      </th>
    );
  };

  return (
    <div className={styles.stack}>
      <section className={adminStyles.card} aria-labelledby="fin-orgs">
        <div className={adminStyles.cardHead}>
          <h2 id="fin-orgs" className={adminStyles.cardTitle}>{t('admin.finance.orgs.title')}</h2>
          <button type="button" className={styles.ghostBtn} onClick={() => void exportCsv()} disabled={exporting}>
            <Download size={15} aria-hidden="true" /> {t('admin.finance.exportCsv')}
          </button>
        </div>
        {exportError && <p className={styles.errText} role="alert">{t('admin.finance.exportError')}</p>}
        <div className={adminStyles.toolbar}>
          <label className={adminStyles.filter}>
            {t('admin.finance.orgs.status')}
            <select className={adminStyles.select} value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">{t('admin.finance.orgs.allStatuses')}</option>
              {ORG_STATUSES.map((s) => (
                <option key={s} value={s}>{t(statusShortKey(s))}</option>
              ))}
            </select>
          </label>
          <label className={styles.check}>
            <input type="checkbox" checked={lowMargin} onChange={(e) => setLowMargin(e.target.checked)} />
            {t('admin.finance.orgs.lowMargin')}
          </label>
        </div>
        <FinanceState result={result} retry={retry}>
          {(d) => {
            if (d.items.length === 0) return <p className={adminStyles.muted}>{t('admin.finance.empty')}</p>;
            const range = pageRange(d.page, d.limit, d.total);
            return (
              <>
                <div className={adminStyles.tableWrap}>
                  <table className={adminStyles.table}>
                    <thead>
                      <tr>
                        {th('name', 'org', false)}
                        {th(null, 'status', false)}
                        {th('mrr', 'mrr')}
                        {th('netRevenue', 'netRevenue')}
                        {th('aiCost', 'aiCost')}
                        {th(null, 'commission')}
                        {th('margin', 'margin')}
                        {th(null, 'messages')}
                        {th('conversations', 'conversations')}
                        {th('lastUse', 'lastUse', false)}
                      </tr>
                    </thead>
                    <tbody>
                      {d.items.map((r) => <Row key={r.id} r={r} />)}
                    </tbody>
                  </table>
                </div>
                <div className={styles.pager}>
                  <span className={adminStyles.muted}>
                    {t('admin.finance.orgs.range', { from: int(range.from, language), to: int(range.to, language), total: int(d.total, language) })}
                  </span>
                  <button type="button" className={styles.ghostBtn} disabled={d.page <= 1} onClick={() => setPage(d.page - 1)}>
                    {t('admin.finance.prev')}
                  </button>
                  <button type="button" className={styles.ghostBtn} disabled={d.page >= range.pages} onClick={() => setPage(d.page + 1)}>
                    {t('admin.finance.next')}
                  </button>
                </div>
                <p className={adminStyles.muted}>{t('admin.finance.orgs.notes', { month: d.messagesMonth })}</p>
              </>
            );
          }}
        </FinanceState>
      </section>

      <FinanceState result={result} retry={retry}>
        {(d) => (
          <section className={adminStyles.card} aria-labelledby="fin-top">
            <h2 id="fin-top" className={adminStyles.cardTitle}>{t('admin.finance.orgs.topTitle')}</h2>
            {d.topCost.length === 0 ? (
              <p className={adminStyles.muted}>{t('admin.finance.empty')}</p>
            ) : (
              <ol className={styles.rank}>
                {d.topCost.map((r) => (
                  <li key={r.id}>
                    <Link href={`/admin/organizations/${r.id}`} className={adminStyles.rowLink}>{r.name}</Link>
                    <span className={styles.rankValue}>
                      {usd(r.aiCostUsd, language)}
                      {r.aiCostPercentOfPlan !== null && !r.byo && ` · ${pct(r.aiCostPercentOfPlan, language)}`}
                      {r.byo && ` · ${t('admin.finance.orgs.byo')}`}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}
      </FinanceState>
    </div>
  );
}
