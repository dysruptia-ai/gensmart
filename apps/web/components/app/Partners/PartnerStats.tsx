'use client';

import React, { useState } from 'react';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import type { PartnerDailyClicks, PartnerPeriodStats } from '@gensmart/shared';
import { useTranslation } from '@/hooks/useTranslation';
import { formatCount } from '../Billing/billingFormat';
import { chartPoints, shortDay } from '../Today/todayFormat';
import chart from '../Today/LeadsChart.module.css';
import { periodChange } from './partnersFormat';
import styles from './PartnerStats.module.css';

const METRICS = [
  { key: 'clicks', label: 'partners.stats.clicks' },
  { key: 'signups', label: 'partners.stats.signups' },
  { key: 'payingCustomers', label: 'partners.stats.paying' },
] as const;

const W = 580;
const H = 120;

interface PartnerStatsProps {
  month: PartnerPeriodStats;
  prevMonth: PartnerPeriodStats;
  total: PartnerPeriodStats;
  clicksByDay: PartnerDailyClicks[];
}

/** Clics por día (30 días), en SVG como la gráfica de Hoy (el repo no usa una librería de gráficos). */
function ClicksChart({ data }: { data: PartnerDailyClicks[] }) {
  const { t, language } = useTranslation();
  const [hover, setHover] = useState<number | null>(null);
  const total = data.reduce((s, d) => s + d.count, 0);
  if (data.length === 0 || total === 0) return <p className={chart.empty}>{t('partners.stats.chartEmpty')}</p>;
  const { points, max } = chartPoints(data, W, H);
  const line = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const first = data[0]!.date;
  const last = data[data.length - 1]!.date;
  const alt = t('partners.stats.chartAlt', { from: shortDay(first, language), to: shortDay(last, language), total, max });
  const hp = hover !== null ? points[hover] : null;
  return (
    <div className={chart.wrap}>
      <div className={chart.plot} onMouseLeave={() => setHover(null)}>
        <svg className={`${chart.svg} ${styles.svg}`} viewBox={`0 -6 ${W} ${H + 12}`} preserveAspectRatio="none" role="img" aria-label={alt}>
          <line x1={0} y1={H} x2={W} y2={H} className={chart.axis} />
          <line x1={0} y1={H / 2} x2={W} y2={H / 2} className={chart.grid} />
          <polygon points={`0,${H} ${line} ${W},${H}`} className={chart.area} />
          <polyline points={line} className={chart.line} vectorEffect="non-scaling-stroke" />
          {points.map((p, i) => (
            <rect
              key={p.date}
              x={p.x - W / points.length / 2}
              y={-6}
              width={W / points.length}
              height={H + 12}
              className={chart.hit}
              onMouseEnter={() => setHover(i)}
            />
          ))}
        </svg>
        {hp && (
          <>
            <span className={chart.dot} style={{ left: `${(hp.x / W) * 100}%`, top: `${((hp.y + 6) / (H + 12)) * 100}%` }} aria-hidden="true" />
            <span
              className={chart.tooltip}
              style={{ left: `${(hp.x / W) * 100}%` }}
              data-edge={hover! < 3 ? 'start' : hover! > points.length - 4 ? 'end' : undefined}
              aria-hidden="true"
            >
              {t('partners.stats.tooltip', { date: shortDay(hp.date, language), count: hp.count })}
            </span>
          </>
        )}
      </div>
      <div className={chart.labels} aria-hidden="true">
        <span>{shortDay(first, language)}</span>
        <span>{t('partners.stats.max', { max })}</span>
        <span>{shortDay(last, language)}</span>
      </div>
      <div className="gsSr">
        <table>
          <caption>{alt}</caption>
          <thead>
            <tr>
              <th scope="col">{t('partners.stats.day')}</th>
              <th scope="col">{t('partners.stats.clicksCol')}</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.date}>
                <th scope="row">{shortDay(d.date, language)}</th>
                <td>{d.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Clics, registros y clientes que pagan: este mes (con la variación contra el anterior) y desde el inicio. */
export default function PartnerStats({ month, prevMonth, total, clicksByDay }: PartnerStatsProps) {
  const { t, language } = useTranslation();
  const changeLabel = (cur: number, prev: number) => {
    const c = periodChange(cur, prev);
    if (c.kind === 'same') return <span className={styles.same}>{t('partners.stats.changeSame')}</span>;
    if (c.kind === 'new') return <span className={styles.up}>{t('partners.stats.changeNew')}</span>;
    const Icon = c.kind === 'up' ? ArrowUpRight : ArrowDownRight;
    return (
      <span className={c.kind === 'up' ? styles.up : styles.down}>
        <Icon size={13} aria-hidden="true" />
        {t('partners.stats.change', { change: `${c.kind === 'up' ? '+' : '−'}${c.percent} %` })}
      </span>
    );
  };
  return (
    <section className={styles.card} aria-labelledby="partners-stats-title">
      <h2 id="partners-stats-title" className={styles.title}>{t('partners.stats.title')}</h2>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col"><span className={styles.sr}>{t('partners.stats.title')}</span></th>
            <th scope="col" className={styles.num}>{t('partners.stats.month')}</th>
            <th scope="col" className={styles.num}>{t('partners.stats.total')}</th>
          </tr>
        </thead>
        <tbody>
          {METRICS.map((m) => (
            <tr key={m.key}>
              <th scope="row">
                {t(m.label)}
                <span className={styles.change}>{changeLabel(month[m.key], prevMonth[m.key])}</span>
              </th>
              <td className={styles.num}>{formatCount(month[m.key], language)}</td>
              <td className={styles.num}>{formatCount(total[m.key], language)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3 className={styles.subtitle}>{t('partners.stats.chartTitle')}</h3>
      <ClicksChart data={clicksByDay} />
    </section>
  );
}
