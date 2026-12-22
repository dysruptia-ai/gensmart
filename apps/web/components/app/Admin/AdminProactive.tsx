'use client';

import React from 'react';
import Link from 'next/link';
import { CalendarCheck, Coins, MessageSquareReply, RotateCcw } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { rateText, salesText, type MoneyAmount } from '@/lib/proactive-results';
import PageHeader from '@/components/app/PageHeader/PageHeader';
import { APPOINTMENT_COUNTERS, type AppointmentMetrics } from '../AgentEditor/proactiveFormat';
import FinanceState from './Finance/FinanceState';
import { useFinance, type LoadState } from './Finance/useFinance';
import { formatNumber, planLabel } from './adminFormat';
import styles from './Admin.module.css';

const T = 'admin.proactive';
const SKIP_GROUPS = ['ai', 'repetition', 'goal', 'opted_out', 'window', 'requested', 'template', 'other'] as const;

/** GET /api/admin/proactive (admin-proactive.service.ts). */
export interface AdminProactiveData {
  days: number;
  globalEnabled: boolean;
  active: { organizations: number; agents: number };
  sent: number;
  replied: number;
  appointments: number;
  orders: number;
  sales: MoneyAmount[];
  skipped: { total: number; byReason: Record<(typeof SKIP_GROUPS)[number], number> };
  failed: number;
  aiCost: { totalUsd: number; attempts: number; averageUsd: number | null };
  templatesSent: number;
  /** web-104: una API anterior no lo manda. */
  reminders?: AppointmentMetrics;
  organizations: Array<{
    id: string;
    name: string;
    plan: string;
    activeAgents: number;
    sent: number;
    replied: number;
    appointments: number;
    orders: number;
    aiCostUsd: number;
  }>;
}

/** Un intento cuesta milésimas de dólar: con 2 decimales se vería $0.00. */
function smallUsd(v: number, language: string): string {
  const digits = v !== 0 && v < 0.01 ? 4 : 2;
  return new Intl.NumberFormat(language === 'es' ? 'es-CO' : 'en-US', {
    style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits,
  }).format(v);
}

export interface AdminProactiveViewProps {
  result: LoadState<AdminProactiveData>;
  retry: () => void;
}

export function AdminProactiveView({ result, retry }: AdminProactiveViewProps) {
  const { t, language } = useTranslation();
  const n = (v: number) => formatNumber(v, language);
  const rate = (r: { sent: number; replied: number }) => (r.sent ? rateText(r, language) : '—');
  return (
    <>
      <PageHeader title={t(`${T}.title`)} subtitle={t(`${T}.subtitle`)} />
      <div className={styles.body}>
        <FinanceState result={result} retry={retry}>
          {(d) => (
            <>
              <section className={styles.card} aria-label={t(`${T}.switch`)}>
                <div className={styles.cardHead}>
                  <p className={styles.cardTitle}>
                    {t(`${T}.switch`)}{' '}
                    <span className={`${styles.pill} ${d.globalEnabled ? styles.tone_ok : styles.tone_neutral}`}>
                      {t(d.globalEnabled ? 'admin.settings.proactiveOn' : 'admin.settings.proactiveOff')}
                    </span>
                  </p>
                  <Link href="/admin/settings" className={styles.link}>
                    {t(`${T}.openSettings`)}
                  </Link>
                </div>
              </section>

              <div className={styles.kpis}>
                <div className={styles.kpi}>
                  <span className={styles.kpiLabel}>
                    <RotateCcw size={15} aria-hidden="true" />
                    {t(`${T}.sent`)}
                  </span>
                  <b className={styles.kpiValue}>{n(d.sent)}</b>
                  <span className={styles.kpiSub}>{t(`${T}.active`, { agents: n(d.active.agents), orgs: n(d.active.organizations) })}</span>
                  <span className={styles.kpiSub}>{t(`${T}.failed`, { count: n(d.failed) })}</span>
                </div>
                <div className={styles.kpi}>
                  <span className={styles.kpiLabel}>
                    <MessageSquareReply size={15} aria-hidden="true" />
                    {t(`${T}.replied`)}
                  </span>
                  <b className={styles.kpiValue}>{n(d.replied)}</b>
                  <span className={styles.kpiSub}>{t(`${T}.repliedSub`, { rate: rate(d) })}</span>
                </div>
                <div className={styles.kpi}>
                  <span className={styles.kpiLabel}>
                    <CalendarCheck size={15} aria-hidden="true" />
                    {t(`${T}.outcomes`)}
                  </span>
                  <b className={styles.kpiValue}>{n(d.appointments + d.orders)}</b>
                  <span className={styles.kpiSub}>{t(`${T}.outcomesSub`, { appointments: n(d.appointments), orders: n(d.orders) })}</span>
                  {d.sales.length > 0 && <span className={styles.kpiSub}>{t(`${T}.sales`, { value: salesText(d.sales, language) })}</span>}
                </div>
                <div className={styles.kpi}>
                  <span className={styles.kpiLabel}>
                    <Coins size={15} aria-hidden="true" />
                    {t(`${T}.aiCost`)}
                  </span>
                  <b className={styles.kpiValue}>{smallUsd(d.aiCost.totalUsd, language)}</b>
                  <span className={styles.kpiSub}>
                    {d.aiCost.averageUsd === null
                      ? t(`${T}.noAi`)
                      : t(`${T}.aiCostSub`, { average: smallUsd(d.aiCost.averageUsd, language), count: n(d.aiCost.attempts) })}
                  </span>
                </div>
              </div>

              <section className={styles.card} aria-labelledby="adm-pro-skipped">
                <div>
                  <h2 id="adm-pro-skipped" className={styles.cardTitle}>
                    {t(`${T}.skipped`, { count: n(d.skipped.total) })}
                  </h2>
                  <p className={styles.cardHelp}>{t(`${T}.skippedHelp`)}</p>
                </div>
                <div className={styles.tiles}>
                  {SKIP_GROUPS.map((g) => (
                    <div key={g} className={styles.tile}>
                      <span className={styles.tileLabel}>{t(`${T}.skip.${g}`)}</span>
                      <b className={styles.tileValue}>{n(d.skipped.byReason[g] ?? 0)}</b>
                    </div>
                  ))}
                </div>
                <p className={styles.muted}>{t(`${T}.templates`, { count: n(d.templatesSent) })}</p>
              </section>

              {d.reminders && (
                <section className={styles.card} aria-labelledby="adm-pro-reminders">
                  <div>
                    <h2 id="adm-pro-reminders" className={styles.cardTitle}>
                      {t(`${T}.reminders.title`)}
                    </h2>
                    <p className={styles.cardHelp}>{t(`${T}.reminders.help`)}</p>
                  </div>
                  <div className={styles.tiles}>
                    {APPOINTMENT_COUNTERS.map((k) => (
                      <div key={k} className={styles.tile}>
                        <span className={styles.tileLabel}>{t(`${T}.reminders.${k}`)}</span>
                        <b className={styles.tileValue}>{n(d.reminders![k])}</b>
                      </div>
                    ))}
                    <div className={styles.tile}>
                      <span className={styles.tileLabel}>{t(`${T}.reminders.skipped`)}</span>
                      <b className={styles.tileValue}>{n(d.reminders.skipped.total)}</b>
                    </div>
                  </div>
                </section>
              )}

              <section className={styles.card} aria-labelledby="adm-pro-orgs">
                <h2 id="adm-pro-orgs" className={styles.cardTitle}>
                  {t(`${T}.orgs`)}
                </h2>
                {d.organizations.length === 0 ? (
                  <p className={styles.muted}>{t(`${T}.orgsEmpty`)}</p>
                ) : (
                  <div className={styles.tableWrap}>
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th scope="col">{t(`${T}.col.org`)}</th>
                          <th scope="col">{t(`${T}.col.plan`)}</th>
                          {(['agents', 'sent', 'rate', 'outcomes', 'cost'] as const).map((c) => (
                            <th key={c} scope="col" className={styles.num}>
                              {t(`${T}.col.${c}`)}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {d.organizations.map((o) => (
                          <tr key={o.id}>
                            <td>
                              <Link href={`/admin/organizations/${o.id}`} className={styles.rowLink}>
                                {o.name}
                              </Link>
                            </td>
                            <td>
                              <span className={styles.pill}>{planLabel(o.plan, t)}</span>
                            </td>
                            <td className={styles.num}>{n(o.activeAgents)}</td>
                            <td className={styles.num}>{n(o.sent)}</td>
                            <td className={styles.num}>{rate(o)}</td>
                            <td className={styles.num}>
                              {n(o.appointments + o.orders)}
                              <span className={styles.sub}>{t(`${T}.outcomesSub`, { appointments: n(o.appointments), orders: n(o.orders) })}</span>
                            </td>
                            <td className={styles.num}>{smallUsd(o.aiCostUsd, language)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}
        </FinanceState>
      </div>
    </>
  );
}

/** web-103: uso y costo del seguimiento proactivo en toda la plataforma. Solo números, sin mensajes ni contactos. */
export default function AdminProactive() {
  const { result, retry } = useFinance<AdminProactiveData>('/api/admin/proactive');
  return <AdminProactiveView result={result} retry={retry} />;
}
