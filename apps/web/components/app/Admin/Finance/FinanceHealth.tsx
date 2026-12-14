'use client';

import React from 'react';
import Link from 'next/link';
import { useTranslation } from '@/hooks/useTranslation';
import { planLabel, shortDate } from '../adminFormat';
import { dayLabel, financeQuery, int, pct, type FinanceFilters } from '../financeFormat';
import adminStyles from '../Admin.module.css';
import styles from './Finance.module.css';
import FinanceHelp from './FinanceHelp';
import FinanceState from './FinanceState';
import { useFinance } from './useFinance';
import type { Health, OrgRef } from './financeTypes';

/** Una lista accionable: cada organización enlaza a su ficha en Admin. */
function OrgList<T extends OrgRef>({ id, items, detail }: { id: string; items: T[]; detail: (o: T) => string }) {
  const { t } = useTranslation();
  return (
    <section className={adminStyles.card} aria-labelledby={`fin-h-${id}`}>
      <div className={adminStyles.cardHead}>
        <h2 id={`fin-h-${id}`} className={adminStyles.cardTitle}>
          {t(`admin.finance.health.${id}`)}{' '}
          <FinanceHelp label={t('admin.finance.helpFor', { name: t(`admin.finance.health.${id}`) })} text={t(`admin.finance.help.health_${id}`)} />
        </h2>
        <span className={styles.count}>{items.length}</span>
      </div>
      {items.length === 0 ? (
        <p className={adminStyles.muted}>{t('admin.finance.health.none')}</p>
      ) : (
        <ul className={styles.list}>
          {items.map((o) => (
            <li key={o.id}>
              <Link href={`/admin/organizations/${o.id}`} className={adminStyles.rowLink}>{o.name}</Link>
              <span className={adminStyles.sub}>{planLabel(o.plan, t)} · {detail(o)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Pestaña Salud y riesgo: clientes por cuidar (baja) y por ofrecer (paquete o plan). */
export default function FinanceHealth({ filters }: { filters: FinanceFilters }) {
  const { t, language } = useTranslation();
  const { result, retry } = useFinance<Health>(`/api/admin/finance/health?${financeQuery(filters)}`);
  return (
    <FinanceState result={result} retry={retry}>
      {(h) => {
        const days = (o: { daysWithoutConversations: number | null; lastUseAt: string | null }) =>
          o.daysWithoutConversations === null
            ? t('admin.finance.health.never')
            : t('admin.finance.health.daysAgo', { count: o.daysWithoutConversations, date: o.lastUseAt ? shortDate(o.lastUseAt, language) : '' });
        const trialEnd = (o: { trialEndsAt: string | null }) =>
          o.trialEndsAt ? t('admin.finance.health.trialEnds', { date: shortDate(o.trialEndsAt, language) }) : '—';
        const maxDay = Math.max(...h.conversations.daily.map((d) => d.total), 1);
        return (
          <div className={styles.stack}>
            <div className={styles.kpis}>
              <div className={adminStyles.kpi}>
                <span className={adminStyles.kpiLabel}>
                  {t('admin.finance.health.agents')}
                  <FinanceHelp label={t('admin.finance.helpFor', { name: t('admin.finance.health.agents') })} text={t('admin.finance.help.health_agents')} />
                </span>
                <b className={adminStyles.kpiValue}>{int(h.agents.activeLast7Days, language)} / {int(h.agents.created, language)}</b>
                <span className={adminStyles.kpiSub}>{pct(h.agents.activePercent, language)}</span>
              </div>
              <div className={adminStyles.kpi}>
                <span className={adminStyles.kpiLabel}>
                  {t('admin.finance.health.conversations')}
                  <FinanceHelp label={t('admin.finance.helpFor', { name: t('admin.finance.health.conversations') })} text={t('admin.finance.help.health_conversations')} />
                </span>
                <b className={adminStyles.kpiValue}>{int(h.conversations.total, language)}</b>
              </div>
              <div className={adminStyles.kpi}>
                <span className={adminStyles.kpiLabel}>
                  {t('admin.finance.health.handoff')}
                  <FinanceHelp label={t('admin.finance.helpFor', { name: t('admin.finance.health.handoff') })} text={t('admin.finance.help.health_handoff')} />
                </span>
                <b className={adminStyles.kpiValue}>{pct(h.conversations.handoffPercent, language)}</b>
                <span className={adminStyles.kpiSub}>{int(h.conversations.handedOff, language)}</span>
              </div>
              <div className={adminStyles.kpi}>
                <span className={adminStyles.kpiLabel}>
                  {t('admin.finance.health.aiOnly')}
                  <FinanceHelp label={t('admin.finance.helpFor', { name: t('admin.finance.health.aiOnly') })} text={t('admin.finance.help.health_aiOnly')} />
                </span>
                <b className={adminStyles.kpiValue}>{pct(h.conversations.aiOnlyPercent, language)}</b>
                <span className={adminStyles.kpiSub}>{int(h.conversations.aiOnly, language)}</span>
              </div>
            </div>

            <section className={adminStyles.card} aria-labelledby="fin-h-daily">
              <h2 id="fin-h-daily" className={adminStyles.cardTitle}>{t('admin.finance.health.dailyTitle')}</h2>
              {h.conversations.daily.every((d) => d.total === 0) ? (
                <p className={adminStyles.muted}>{t('admin.finance.empty')}</p>
              ) : (
                <>
                  <div className={styles.chart} aria-hidden="true">
                    {h.conversations.daily.map((d) => (
                      <div key={d.day} className={styles.chartCol} title={`${dayLabel(d.day, language)}: ${d.total} · ${d.handedOff}`}>
                        <span className={styles.stackBar} style={{ height: `${(d.total / maxDay) * 100}%` }}>
                          <span className={styles.stackTop} style={{ height: `${d.total ? (d.handedOff / d.total) * 100 : 0}%` }} />
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className={styles.legend} aria-hidden="true">
                    <span><i className={styles.swRevenue} /> {t('admin.finance.health.aiOnly')}</span>
                    <span><i className={styles.swHandoff} /> {t('admin.finance.health.handoff')}</span>
                  </div>
                  <div className="gsSr">
                    <table>
                      <caption>{t('admin.finance.health.dailyTitle')}</caption>
                      <tbody>
                        {h.conversations.daily.map((d) => (
                          <tr key={d.day}>
                            <td>{dayLabel(d.day, language)}</td>
                            <td>{d.total}</td>
                            <td>{d.handedOff}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </section>

            <div className={styles.grid2}>
              <OrgList id="inactive14" items={h.inactive14} detail={days} />
              <OrgList id="inactive7" items={h.inactive7} detail={days} />
              <OrgList id="trialsWithoutAgent" items={h.trialsWithoutAgent} detail={trialEnd} />
              <OrgList id="trialsWithoutChannel" items={h.trialsWithoutChannel} detail={trialEnd} />
              <OrgList
                id="quota"
                items={h.quota.orgs}
                detail={(o) => t('admin.finance.health.quotaDetail', { used: int(o.used, language), limit: int(o.limit, language), percent: pct(o.percent, language) })}
              />
            </div>
          </div>
        );
      }}
    </FinanceState>
  );
}
