'use client';

import React from 'react';
import Link from 'next/link';
import { useTranslation } from '@/hooks/useTranslation';
import { planLabel, shortDate } from '../adminFormat';
import { dayLabel, int, monthLabel, usd } from '../financeFormat';
import adminStyles from '../Admin.module.css';
import styles from './Finance.module.css';
import FinanceHelp from './FinanceHelp';
import FinanceState from './FinanceState';
import NotMeasured from './NotMeasured';
import type { LoadState } from './useFinance';
import type { Summary } from './financeTypes';

/** Fila "nombre · valor" con su ayuda. */
function Line({ id, value, children }: { id: string; value?: string; children?: React.ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className={styles.line}>
      <span className={styles.lineLabel}>
        {t(`admin.finance.line.${id}`)}
        <FinanceHelp label={t('admin.finance.helpFor', { name: t(`admin.finance.line.${id}`) })} text={t(`admin.finance.help.${id}`)} />
      </span>
      <span className={styles.lineValue}>{children ?? value}</span>
    </div>
  );
}

function MrrChart({ s }: { s: Summary }) {
  const { t, language } = useTranslation();
  const series = s.mrr.series;
  const max = Math.max(...series.map((p) => p.mrrUsd), 1);
  if (series.every((p) => p.mrrUsd === 0 && p.newMrrUsd === 0 && p.churnedMrrUsd === 0)) {
    return <p className={adminStyles.muted}>{t('admin.finance.overview.mrrEmpty')}</p>;
  }
  return (
    <>
      <div className={styles.chart} aria-hidden="true">
        {series.map((p) => (
          <div key={p.month} className={styles.chartCol} title={`${monthLabel(p.month, language)}: ${usd(p.mrrUsd, language)}`}>
            <span className={styles.chartBar} style={{ height: `${(p.mrrUsd / max) * 100}%` }} />
            <span className={styles.chartTick}>{monthLabel(p.month, language).split(' ')[0]}</span>
          </div>
        ))}
      </div>
      <div className={adminStyles.tableWrap}>
        <table className={`${adminStyles.table} ${styles.compact}`}>
          <caption className="gsSr">{t('admin.finance.overview.mrrTitle')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('admin.finance.overview.month')}</th>
              <th scope="col" className={adminStyles.num}>MRR</th>
              <th scope="col" className={adminStyles.num}>{t('admin.finance.overview.new')}</th>
              <th scope="col" className={adminStyles.num}>{t('admin.finance.overview.expansion')}</th>
              <th scope="col" className={adminStyles.num}>{t('admin.finance.overview.contraction')}</th>
              <th scope="col" className={adminStyles.num}>{t('admin.finance.overview.churned')}</th>
              <th scope="col" className={adminStyles.num}>{t('admin.finance.overview.customers')}</th>
            </tr>
          </thead>
          <tbody>
            {series.slice().reverse().map((p) => (
              <tr key={p.month}>
                <td>{monthLabel(p.month, language)}</td>
                <td className={adminStyles.num}>{usd(p.mrrUsd, language)}</td>
                <td className={`${adminStyles.num} ${styles.pos}`}>{p.newMrrUsd ? `+${usd(p.newMrrUsd, language)}` : '—'}</td>
                <td className={`${adminStyles.num} ${styles.pos}`}>{p.expansionMrrUsd ? `+${usd(p.expansionMrrUsd, language)}` : '—'}</td>
                <td className={`${adminStyles.num} ${styles.neg}`}>{p.contractionMrrUsd ? `−${usd(p.contractionMrrUsd, language)}` : '—'}</td>
                <td className={`${adminStyles.num} ${styles.neg}`}>{p.churnedMrrUsd ? `−${usd(p.churnedMrrUsd, language)}` : '—'}</td>
                <td className={adminStyles.num}>{int(p.customers, language)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function DailyChart({ s }: { s: Summary }) {
  const { t, language } = useTranslation();
  const max = Math.max(...s.daily.flatMap((d) => [d.revenueUsd, d.aiCostUsd]), 0.01);
  if (s.daily.every((d) => d.revenueUsd === 0 && d.aiCostUsd === 0)) {
    return <p className={adminStyles.muted}>{t('admin.finance.overview.dailyEmpty')}</p>;
  }
  return (
    <>
      <div className={styles.legend} aria-hidden="true">
        <span><i className={styles.swRevenue} /> {t('admin.finance.overview.revenue')}</span>
        <span><i className={styles.swCost} /> {t('admin.finance.overview.aiCost')}</span>
      </div>
      <div className={styles.chart} aria-hidden="true">
        {s.daily.map((d) => (
          <div
            key={d.day}
            className={styles.chartPair}
            title={`${dayLabel(d.day, language)}: ${usd(d.revenueUsd, language)} / ${usd(d.aiCostUsd, language)}`}
          >
            <span className={styles.chartBar} style={{ height: `${(d.revenueUsd / max) * 100}%` }} />
            <span className={`${styles.chartBar} ${styles.chartCost}`} style={{ height: `${(d.aiCostUsd / max) * 100}%` }} />
          </div>
        ))}
      </div>
      <div className={adminStyles.barAxis} aria-hidden="true">
        <span>{dayLabel(s.daily[0]!.day, language)}</span>
        <span>{dayLabel(s.daily[s.daily.length - 1]!.day, language)}</span>
      </div>
      <div className="gsSr">
        <table>
          <caption>{t('admin.finance.overview.dailyTitle')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('admin.finance.overview.day')}</th>
              <th scope="col">{t('admin.finance.overview.revenue')}</th>
              <th scope="col">{t('admin.finance.overview.aiCost')}</th>
            </tr>
          </thead>
          <tbody>
            {s.daily.map((d) => (
              <tr key={d.day}>
                <td>{dayLabel(d.day, language)}</td>
                <td>{usd(d.revenueUsd, language)}</td>
                <td>{usd(d.aiCostUsd, language)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Pestaña Resumen: MRR por mes, movimientos, ingresos, costos, comisiones, bajas y lo no medido. */
export default function FinanceOverview({ result, retry }: { result: LoadState<Summary>; retry: () => void }) {
  const { t, language } = useTranslation();
  return (
    <FinanceState result={result} retry={retry}>
      {(s) => {
        const mv = s.mrr.movements;
        const st = s.revenue.stripe;
        return (
          <div className={styles.stack}>
            <section className={adminStyles.card} aria-labelledby="fin-mrr">
              <div>
                <h2 id="fin-mrr" className={adminStyles.cardTitle}>{t('admin.finance.overview.mrrTitle')}</h2>
                <p className={adminStyles.cardHelp}>{t('admin.finance.overview.mrrHelp')}</p>
              </div>
              <MrrChart s={s} />
            </section>

            <div className={styles.grid2}>
              <section className={adminStyles.card} aria-labelledby="fin-mv">
                <h2 id="fin-mv" className={adminStyles.cardTitle}>{t('admin.finance.overview.movementsTitle')}</h2>
                {mv ? (
                  <div>
                    <Line id="startMrr" value={usd(mv.startMrrUsd, language)} />
                    <Line id="newMrr" value={`+${usd(mv.newMrrUsd, language)} · ${int(mv.newCustomers, language)}`} />
                    <Line id="expansionMrr" value={`+${usd(mv.expansionMrrUsd, language)}`} />
                    <Line id="contractionMrr" value={`−${usd(mv.contractionMrrUsd, language)}`} />
                    <Line id="churnedMrr" value={`−${usd(mv.churnedMrrUsd, language)} · ${int(mv.churnedCustomers, language)}`} />
                    <Line id="endMrr" value={usd(mv.endMrrUsd, language)} />
                    <Line id="addons" value={usd(s.revenue.addonsUsd, language)} />
                  </div>
                ) : (
                  <p className={adminStyles.muted}>{t('admin.finance.empty')}</p>
                )}
              </section>

              <section className={adminStyles.card} aria-labelledby="fin-rev">
                <h2 id="fin-rev" className={adminStyles.cardTitle}>{t('admin.finance.overview.revenueTitle')}</h2>
                <div>
                  <Line id="grossStripe">{st.measured ? usd(st.grossUsd ?? 0, language) : <NotMeasured reason={`stripe_${st.reason}`} />}</Line>
                  <Line id="stripeFee">{st.measured ? `−${usd(st.feeUsd ?? 0, language)}` : <NotMeasured reason={`stripe_${st.reason}`} />}</Line>
                  <Line id="refundsStripe">{st.measured ? `−${usd(st.refundsUsd ?? 0, language)}` : <NotMeasured reason={`stripe_${st.reason}`} />}</Line>
                  <Line id="netStripe">{st.measured ? usd(st.netUsd ?? 0, language) : <NotMeasured reason={`stripe_${st.reason}`} />}</Line>
                  <Line id="grossDb" value={usd(s.revenue.db.grossUsd, language)} />
                  <Line id="refundsDb" value={`−${usd(s.revenue.db.refundsUsd, language)}`} />
                  <Line id="netDb" value={usd(s.revenue.db.netUsd, language)} />
                </div>
              </section>

              <section className={adminStyles.card} aria-labelledby="fin-cost">
                <h2 id="fin-cost" className={adminStyles.cardTitle}>{t('admin.finance.overview.costTitle')}</h2>
                <div>
                  <Line id="aiCostTotal" value={usd(s.aiCost.totalUsd, language)} />
                  {s.aiCost.byModel.map((m) => (
                    <div key={m.model} className={`${styles.line} ${styles.lineSub}`}>
                      <span className={styles.lineLabel}>{m.model}</span>
                      <span className={styles.lineValue}>{usd(m.costUsd, language)} · {int(m.responses, language)}</span>
                    </div>
                  ))}
                  <Line id="byoCost" value={usd(s.aiCost.byoUsd, language)} />
                  {/* web-88: cuentas internas de GenSmart (sin cobro): aparte, no restan margen */}
                  <Line id="internalAccountsCost" value={usd(s.aiCost.internalUsd ?? 0, language)} />
                  {(s.aiCost.internalOrgs ?? []).map((o) => (
                    <div key={o.id} className={`${styles.line} ${styles.lineSub}`}>
                      <span className={styles.lineLabel}>{o.name}</span>
                      <span className={styles.lineValue}>{usd(o.costUsd, language)}</span>
                    </div>
                  ))}
                  <Line id="internalCost"><NotMeasured reason={s.aiCost.internalTasks.reason} /></Line>
                  <Line id="commissions" value={usd(s.commissions.countedUsd, language)} />
                  {(['pending', 'approved', 'paid', 'voided'] as const).map((k) => (
                    <div key={k} className={`${styles.line} ${styles.lineSub}`}>
                      <span className={styles.lineLabel}>{t(`admin.finance.commission.${k}`)}</span>
                      <span className={styles.lineValue}>{usd(s.commissions.byStatus[k], language)}</span>
                    </div>
                  ))}
                  <Line id="margin">
                    <b className={styles[`tone_${s.margin.tone}`]}>
                      {usd(s.margin.usd, language)}
                      {s.margin.percent !== null && ` · ${s.margin.percent} %`}
                    </b>
                  </Line>
                </div>
                {s.aiCost.responsesWithoutCost > 0 && (
                  <p className={adminStyles.muted}>{t('admin.finance.overview.withoutCost', { count: int(s.aiCost.responsesWithoutCost, language) })}</p>
                )}
              </section>
            </div>

            <section className={adminStyles.card} aria-labelledby="fin-daily">
              <div>
                <h2 id="fin-daily" className={adminStyles.cardTitle}>{t('admin.finance.overview.dailyTitle')}</h2>
                <p className={adminStyles.cardHelp}>{t('admin.finance.overview.dailyHelp')}</p>
              </div>
              <DailyChart s={s} />
            </section>

            <div className={styles.grid2}>
              <section className={adminStyles.card} aria-labelledby="fin-churned">
                <h2 id="fin-churned" className={adminStyles.cardTitle}>{t('admin.finance.overview.churnedTitle')}</h2>
                {s.customers.churned.length === 0 ? (
                  <p className={adminStyles.muted}>{t('admin.finance.overview.churnedEmpty')}</p>
                ) : (
                  <ul className={styles.list}>
                    {s.customers.churned.map((c) => (
                      <li key={c.id}>
                        <Link href={`/admin/organizations/${c.id}`} className={adminStyles.rowLink}>{c.name}</Link>
                        <span className={adminStyles.sub}>
                          {planLabel(c.plan, t)} · {shortDate(c.at, language)} · {c.reason ?? t('admin.finance.overview.noReason')}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section className={adminStyles.card} aria-labelledby="fin-sched">
                <h2 id="fin-sched" className={adminStyles.cardTitle}>{t('admin.finance.overview.scheduledTitle')}</h2>
                {s.customers.scheduledCancellations.length === 0 ? (
                  <p className={adminStyles.muted}>{t('admin.finance.overview.scheduledEmpty')}</p>
                ) : (
                  <ul className={styles.list}>
                    {s.customers.scheduledCancellations.map((c) => (
                      <li key={c.id}>
                        <Link href={`/admin/organizations/${c.id}`} className={adminStyles.rowLink}>{c.name}</Link>
                        <span className={adminStyles.sub}>
                          {planLabel(c.plan, t)} · {t('admin.finance.overview.endsOn', { date: shortDate(c.cancelAt, language) })}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            <section className={adminStyles.card} aria-labelledby="fin-nm">
              <h2 id="fin-nm" className={adminStyles.cardTitle}>{t('admin.finance.overview.notMeasuredTitle')}</h2>
              <ul className={styles.list}>
                {s.notMeasured.map((n) => (
                  <li key={n.key}>
                    <b>{t(`admin.finance.notMeasuredKey.${n.key}`)}</b>
                    <span className={adminStyles.sub}>{t(`admin.finance.notMeasuredReason.${n.reason}`)}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        );
      }}
    </FinanceState>
  );
}
