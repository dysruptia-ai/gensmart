'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Download } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { dayLabel, financeQuery, int, nestAiCosts, perResponse, usd, type FinanceFilters } from '../financeFormat';
import adminStyles from '../Admin.module.css';
import styles from './Finance.module.css';
import FinanceHelp from './FinanceHelp';
import FinanceState from './FinanceState';
import NotMeasured from './NotMeasured';
import { downloadCsv } from './FinanceOrgs';
import { useFinance } from './useFinance';
import type { AiCosts } from './financeTypes';

const COLS = ['responses', 'input', 'cacheRead', 'cacheWrite', 'output', 'cost', 'perResponse'] as const;

/** Pestaña Costos de IA: organización › agente › modelo, con tokens, y la serie diaria. */
export default function FinanceAiCosts({ filters }: { filters: FinanceFilters }) {
  const { t, language } = useTranslation();
  const { result, retry } = useFinance<AiCosts>(`/api/admin/finance/ai-costs?${financeQuery(filters)}`);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);

  const exportCsv = async () => {
    setExporting(true);
    setExportError(false);
    try {
      await downloadCsv(`/api/admin/finance/ai-costs.csv?${financeQuery(filters)}`, 'gensmart-finance-ai-costs.csv');
    } catch {
      setExportError(true);
    } finally {
      setExporting(false);
    }
  };

  const n = (v: number) => int(v, language);

  return (
    <FinanceState result={result} retry={retry}>
      {(d) => {
        const orgs = nestAiCosts(d.rows);
        const max = Math.max(...d.daily.map((x) => x.aiCostUsd), 0.0001);
        return (
          <div className={styles.stack}>
            <section className={adminStyles.card} aria-labelledby="fin-ai-daily">
              <div>
                <h2 id="fin-ai-daily" className={adminStyles.cardTitle}>{t('admin.finance.ai.dailyTitle')}</h2>
                <p className={adminStyles.cardHelp}>{t('admin.finance.ai.dailyHelp')}</p>
              </div>
              {d.daily.every((x) => x.aiCostUsd === 0) ? (
                <p className={adminStyles.muted}>{t('admin.finance.empty')}</p>
              ) : (
                <>
                  <div className={styles.chart} aria-hidden="true">
                    {d.daily.map((x) => (
                      <div key={x.day} className={styles.chartCol} title={`${dayLabel(x.day, language)}: ${usd(x.aiCostUsd, language)}`}>
                        <span className={`${styles.chartBar} ${styles.chartCost}`} style={{ height: `${(x.aiCostUsd / max) * 100}%` }} />
                      </div>
                    ))}
                  </div>
                  <div className={adminStyles.barAxis} aria-hidden="true">
                    <span>{dayLabel(d.daily[0]!.day, language)}</span>
                    <span>{dayLabel(d.daily[d.daily.length - 1]!.day, language)}</span>
                  </div>
                  <div className="gsSr">
                    <table>
                      <caption>{t('admin.finance.ai.dailyTitle')}</caption>
                      <tbody>
                        {d.daily.map((x) => (
                          <tr key={x.day}>
                            <td>{dayLabel(x.day, language)}</td>
                            <td>{usd(x.aiCostUsd, language)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
              <p className={adminStyles.muted}>
                {t('admin.finance.line.internalCost')}: <NotMeasured reason={d.internalTasks.reason} />
              </p>
            </section>

            <section className={adminStyles.card} aria-labelledby="fin-ai">
              <div className={adminStyles.cardHead}>
                <h2 id="fin-ai" className={adminStyles.cardTitle}>{t('admin.finance.ai.title')}</h2>
                <button type="button" className={styles.ghostBtn} onClick={() => void exportCsv()} disabled={exporting}>
                  <Download size={15} aria-hidden="true" /> {t('admin.finance.exportCsv')}
                </button>
              </div>
              {exportError && <p className={styles.errText} role="alert">{t('admin.finance.exportError')}</p>}
              {orgs.length === 0 ? (
                <p className={adminStyles.muted}>{t('admin.finance.empty')}</p>
              ) : (
                <div className={adminStyles.tableWrap}>
                  <table className={`${adminStyles.table} ${styles.compact}`}>
                    <thead>
                      <tr>
                        <th scope="col">{t('admin.finance.ai.col.who')}</th>
                        {COLS.map((c) => (
                          <th key={c} scope="col" className={adminStyles.num}>
                            {t(`admin.finance.ai.col.${c}`)}{' '}
                            <FinanceHelp label={t('admin.finance.helpFor', { name: t(`admin.finance.ai.col.${c}`) })} text={t(`admin.finance.help.ai_${c}`)} />
                          </th>
                        ))}
                      </tr>
                    </thead>
                    {orgs.map((o) => (
                      <tbody key={o.organizationId} className={styles.group}>
                        <tr className={styles.groupHead}>
                          <th scope="rowgroup">
                            <Link href={`/admin/organizations/${o.organizationId}`} className={adminStyles.rowLink}>{o.organizationName}</Link>
                            {o.byo && <span className={adminStyles.sub}>{t('admin.finance.orgs.byo')}</span>}
                          </th>
                          <td className={adminStyles.num}>{n(o.responses)}</td>
                          <td className={adminStyles.num}>{n(o.inputTokens)}</td>
                          <td className={adminStyles.num}>{n(o.cacheReadTokens)}</td>
                          <td className={adminStyles.num}>{n(o.cacheWriteTokens)}</td>
                          <td className={adminStyles.num}>{n(o.outputTokens)}</td>
                          <td className={adminStyles.num}><b>{usd(o.costUsd, language)}</b></td>
                          <td className={adminStyles.num}>{perResponse(o) === null ? '—' : usd(perResponse(o)!, language)}</td>
                        </tr>
                        {o.agents.map((a) =>
                          a.models.map((m, i) => (
                            <tr key={`${a.agentId ?? 'none'}-${m.model}`}>
                              <td className={styles.indent}>
                                {i === 0 ? (a.agentName ?? t('admin.finance.ai.deletedAgent')) : ''}
                                <span className={adminStyles.sub}>{m.model}</span>
                              </td>
                              <td className={adminStyles.num}>{n(m.responses)}</td>
                              <td className={adminStyles.num}>{n(m.inputTokens)}</td>
                              <td className={adminStyles.num}>{n(m.cacheReadTokens)}</td>
                              <td className={adminStyles.num}>{n(m.cacheWriteTokens)}</td>
                              <td className={adminStyles.num}>{n(m.outputTokens)}</td>
                              <td className={adminStyles.num}>{usd(m.costUsd, language)}</td>
                              <td className={adminStyles.num}>{m.costPerResponseUsd === null ? '—' : usd(m.costPerResponseUsd, language)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    ))}
                  </table>
                </div>
              )}
            </section>
          </div>
        );
      }}
    </FinanceState>
  );
}
