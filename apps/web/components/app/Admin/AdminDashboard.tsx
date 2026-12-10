'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Bot, Building2, MessageSquare, Users } from 'lucide-react';
import { api } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import Spinner from '@/components/ui/Spinner';
import PageHeader from '@/components/app/PageHeader/PageHeader';
import AppButton from '@/components/app/AppButton/AppButton';
import StatusPill from './StatusPill';
import { ADMIN_PLANS, formatNumber, planLabel, shortDate, signupDate, type OrgStatus } from './adminFormat';
import styles from './Admin.module.css';

interface DashboardStats {
  totalOrganizations: number;
  totalAgents: number;
  activeAgents: number;
  totalUsers: number;
  messagesToday: number;
  messagesThisMonth: number;
  /** web-61b: suma de los contadores del plan (Redis) de todas las organizaciones. */
  messagesCountedThisMonth: number;
  conversationsToday: number;
  planBreakdown: Array<{ plan: string; count: number }>;
  statusCounts: Record<OrgStatus, number>;
  usersWithAccess: number;
  organizationsThisWeek: number;
}

interface UsagePoint {
  date: string;
  messages: number;
}

interface RecentSignup {
  id: string;
  name: string;
  plan: string;
  created_at: string;
  status: OrgStatus;
  trial_ends_at: string | null;
  /** web-77: cancelación programada en Stripe. */
  cancel_at?: string | null;
}

/** Los 30 días completos (los días sin mensajes también cuentan, en 0). */
function fillDays(points: UsagePoint[], days = 30): UsagePoint[] {
  const byDay = new Map(points.map((p) => [p.date.slice(0, 10), p.messages]));
  const out: UsagePoint[] = [];
  const today = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    out.push({ date: key, messages: byDay.get(key) ?? 0 });
  }
  return out;
}

export default function AdminDashboard() {
  const { t, language } = useTranslation();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [chart, setChart] = useState<UsagePoint[]>([]);
  const [signups, setSignups] = useState<RecentSignup[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');

  const load = useCallback(() => {
    Promise.all([
      api.get<DashboardStats>('/api/admin/dashboard/stats'),
      api.get<UsagePoint[]>('/api/admin/dashboard/usage-chart?days=30'),
      api.get<RecentSignup[]>('/api/admin/dashboard/recent-signups'),
    ])
      .then(([s, c, r]) => {
        setStats(s);
        setChart(fillDays(c));
        setSignups(r.slice(0, 6));
        setState('ready');
      })
      .catch(() => setState('error'));
  }, []);

  useEffect(load, [load]);
  const retry = () => {
    setState('loading');
    load();
  };

  const n = (v: number) => formatNumber(v, language);
  const header = <PageHeader title={t('admin.dashboard.title')} subtitle={t('admin.dashboard.subtitle')} />;

  if (state !== 'ready' || !stats) {
    return (
      <>
        {header}
        <div className={styles.body}>
          {state === 'loading' ? (
            <div className={styles.center}>
              <Spinner size="lg" />
            </div>
          ) : (
            <div className={styles.card} role="alert">
              <p className={styles.muted}>{t('admin.common.loadError')}</p>
              <AppButton size="sm" variant="secondary" onClick={retry}>
                {t('admin.common.retry')}
              </AppButton>
            </div>
          )}
        </div>
      </>
    );
  }

  const planCount = (p: string) => stats.planBreakdown.find((b) => b.plan === p)?.count ?? 0;
  const maxMsg = Math.max(...chart.map((c) => c.messages), 1);
  const todayCount = chart[chart.length - 1]?.messages ?? stats.messagesToday;

  return (
    <>
      {header}
      <div className={styles.body}>
        <div className={styles.kpis}>
          <div className={styles.kpi}>
            <span className={styles.kpiLabel}>
              <Building2 size={15} aria-hidden="true" />
              {t('admin.dashboard.orgs')}
            </span>
            <b className={styles.kpiValue}>{n(stats.totalOrganizations)}</b>
            <span className={styles.kpiSub}>{t('admin.dashboard.orgsSub', { count: n(stats.organizationsThisWeek) })}</span>
          </div>
          <div className={styles.kpi}>
            <span className={styles.kpiLabel}>
              <Bot size={15} aria-hidden="true" />
              {t('admin.dashboard.agents')}
            </span>
            <b className={styles.kpiValue}>{n(stats.activeAgents)}</b>
            <span className={styles.kpiSub}>{t('admin.dashboard.agentsSub', { count: n(stats.totalAgents) })}</span>
          </div>
          <div className={styles.kpi}>
            <span className={styles.kpiLabel}>
              <MessageSquare size={15} aria-hidden="true" />
              {t('admin.dashboard.messagesToday')}
            </span>
            <b className={styles.kpiValue}>{n(stats.messagesToday)}</b>
            <span className={styles.kpiSub}>{t('admin.dashboard.messagesSub', { count: n(stats.messagesThisMonth) })}</span>
            <span className={styles.kpiSub}>
              {t('admin.dashboard.messagesCounted', { count: n(stats.messagesCountedThisMonth) })}
            </span>
          </div>
          <div className={styles.kpi}>
            <span className={styles.kpiLabel}>
              <Users size={15} aria-hidden="true" />
              {t('admin.dashboard.people')}
            </span>
            <b className={styles.kpiValue}>{n(stats.usersWithAccess)}</b>
            <span className={styles.kpiSub}>{t('admin.dashboard.peopleSub')}</span>
          </div>
        </div>

        <div className={styles.twoCol}>
          <div className={styles.stack}>
            <section className={styles.card} aria-labelledby="adm-by-plan">
              <div>
                <h2 id="adm-by-plan" className={styles.cardTitle}>
                  {t('admin.dashboard.byPlan')}
                </h2>
                <p className={styles.cardHelp}>{t('admin.dashboard.byPlanHelp')}</p>
              </div>
              <div className={styles.tiles}>
                {ADMIN_PLANS.map((p) => (
                  <div key={p} className={styles.tile}>
                    <span className={styles.tileLabel}>{planLabel(p, t)}</span>
                    <b className={styles.tileValue}>{n(planCount(p))}</b>
                  </div>
                ))}
                <Link href="/admin/organizations?status=trial" className={`${styles.tile} ${styles.rowLink}`}>
                  <span className={styles.tileLabel}>{t('admin.dashboard.inTrial')}</span>
                  <b className={styles.tileValue}>{n(stats.statusCounts.trial)}</b>
                </Link>
                <Link href="/admin/organizations?status=suspended" className={`${styles.tile} ${styles.rowLink}`}>
                  <span className={styles.tileLabel}>{t('admin.dashboard.suspended')}</span>
                  <b className={styles.tileValue}>{n(stats.statusCounts.suspended)}</b>
                </Link>
              </div>
            </section>

            <section className={styles.card} aria-labelledby="adm-chart">
              <div className={styles.cardHead}>
                <h2 id="adm-chart" className={styles.cardTitle}>
                  {t('admin.dashboard.chart')}
                </h2>
                <span className={styles.muted}>{t('admin.dashboard.chartToday', { count: n(todayCount) })}</span>
              </div>
              {chart.every((c) => c.messages === 0) ? (
                <p className={styles.muted}>{t('admin.dashboard.chartEmpty')}</p>
              ) : (
                <>
                  <div className={styles.bars} aria-hidden="true">
                    {chart.map((p, i) => (
                      <span
                        key={p.date}
                        className={`${styles.bar} ${i === chart.length - 1 ? styles.barHi : ''}`}
                        style={{ height: `${(p.messages / maxMsg) * 100}%` }}
                        title={`${shortDate(`${p.date}T12:00:00`, language)}: ${n(p.messages)}`}
                      />
                    ))}
                  </div>
                  <div className={styles.barAxis} aria-hidden="true">
                    <span>{shortDate(`${chart[0]!.date}T12:00:00`, language)}</span>
                    <span>{shortDate(`${chart[chart.length - 1]!.date}T12:00:00`, language)}</span>
                  </div>
                  {/* Lo mismo en texto para lectores de pantalla */}
                  <div className="gsSr">
                    <table>
                      <caption>{t('admin.dashboard.chartAlt')}</caption>
                      <thead>
                        <tr>
                          <th scope="col">{t('admin.dashboard.chartDay')}</th>
                          <th scope="col">{t('admin.dashboard.chartMessages')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {chart.map((p) => (
                          <tr key={p.date}>
                            <td>{shortDate(`${p.date}T12:00:00`, language)}</td>
                            <td>{n(p.messages)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </section>
          </div>

          <section className={styles.card} aria-labelledby="adm-recent">
            <div className={styles.cardHead}>
              <h2 id="adm-recent" className={styles.cardTitle}>
                {t('admin.dashboard.recent')}
              </h2>
              <Link href="/admin/organizations" className={styles.link}>
                {t('admin.dashboard.seeAll')}
              </Link>
            </div>
            {signups.length === 0 ? (
              <p className={styles.muted}>{t('admin.dashboard.recentEmpty')}</p>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th scope="col">{t('admin.dashboard.colOrg')}</th>
                      <th scope="col">{t('admin.dashboard.colPlan')}</th>
                      <th scope="col">{t('admin.dashboard.colStatus')}</th>
                      <th scope="col">{t('admin.dashboard.colSignedUp')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {signups.map((s) => {
                      const when = signupDate(s.created_at, language);
                      return (
                        <tr key={s.id}>
                          <td>
                            <Link href={`/admin/organizations/${s.id}`} className={styles.rowLink}>
                              {s.name}
                            </Link>
                          </td>
                          <td>
                            <span className={styles.pill}>{planLabel(s.plan, t)}</span>
                          </td>
                          <td>
                            <StatusPill org={{ status: s.status, trialEndsAt: s.trial_ends_at, cancelAt: s.status === 'paying' ? s.cancel_at : null }} />
                          </td>
                          <td className={styles.muted}>{when.key ? t(`admin.common.${when.key}`) : when.text}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
