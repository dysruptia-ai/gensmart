'use client';

import React, { useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { useApiData } from '../useApiData';
import periodStyles from '../Reports/PeriodSwitch.module.css';
import TodayCard from './TodayCard';
import { chartPoints, shortDay } from './todayFormat';
import { LEADS_PERIODS, type LeadsChartData, type LeadsPeriod } from './types';
import styles from './LeadsChart.module.css';

const W = 580;
const H = 140;

/** Leads nuevos de 7, 30 y 90 días (por semana en 90), como producción (`/api/dashboard/leads-chart`). */
export default function LeadsChart() {
  const { t, language } = useTranslation();
  const [period, setPeriod] = useState<LeadsPeriod>('7d');
  const { data, loading, error, reload } = useApiData<LeadsChartData>(`/api/dashboard/leads-chart?period=${period}`);
  const [hover, setHover] = useState<number | null>(null);

  const switcher = (
    <div className={periodStyles.switch} role="group" aria-label={t('today.chart.period')}>
      {LEADS_PERIODS.map((p) => (
        <button key={p} type="button" aria-pressed={period === p} onClick={() => setPeriod(p)}>
          {t(`today.chart.periods.${p}`)}
        </button>
      ))}
    </div>
  );

  const shown = data && data.period === period ? data.data : null;
  const weekly = period === '90d';
  const total = shown?.reduce((s, d) => s + d.count, 0) ?? 0;

  let body: React.ReactNode = null;
  if (shown) {
    if (total === 0) {
      body = <p className={styles.empty}>{t('today.chart.empty')}</p>;
    } else {
      const { points, max } = chartPoints(shown, W, H);
      const line = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
      const area = `0,${H} ${line} ${W},${H}`;
      const first = shown[0]!.date;
      const last = shown[shown.length - 1]!.date;
      const alt = t(weekly ? 'today.chart.altWeekly' : 'today.chart.altDaily', {
        from: shortDay(first, language),
        to: shortDay(last, language),
        total,
        max,
      });
      const hp = hover !== null ? points[hover] : null;
      body = (
        <div className={styles.wrap}>
          <div className={styles.plot} onMouseLeave={() => setHover(null)}>
            <svg className={styles.svg} viewBox={`0 -6 ${W} ${H + 12}`} preserveAspectRatio="none" role="img" aria-label={alt}>
              <line x1={0} y1={H} x2={W} y2={H} className={styles.axis} />
              <line x1={0} y1={H / 2} x2={W} y2={H / 2} className={styles.grid} />
              <line x1={0} y1={0} x2={W} y2={0} className={styles.grid} />
              <polygon points={area} className={styles.area} />
              <polyline points={line} className={styles.line} vectorEffect="non-scaling-stroke" />
              {points.map((p, i) => (
                <rect
                  key={p.date}
                  x={p.x - W / Math.max(points.length, 2) / 2}
                  y={-6}
                  width={W / Math.max(points.length, 2)}
                  height={H + 12}
                  className={styles.hit}
                  onMouseEnter={() => setHover(i)}
                />
              ))}
            </svg>
            {hp && (
              <>
                <span className={styles.dot} style={{ left: `${(hp.x / W) * 100}%`, top: `${((hp.y + 6) / (H + 12)) * 100}%` }} aria-hidden="true" />
                <span
                  className={styles.tooltip}
                  style={{ left: `${(hp.x / W) * 100}%` }}
                  data-edge={hover! < 2 ? 'start' : hover! > points.length - 3 ? 'end' : undefined}
                  aria-hidden="true"
                >
                  {t(weekly ? 'today.chart.tooltipWeek' : 'today.chart.tooltip', { date: shortDay(hp.date, language), count: hp.count })}
                </span>
              </>
            )}
          </div>
          <div className={styles.labels} aria-hidden="true">
            <span>{shortDay(first, language)}</span>
            <span>{t('today.chart.max', { max })}</span>
            <span>{shortDay(last, language)}</span>
          </div>
          <div className="gsSr">
            <table>
              <caption>{alt}</caption>
              <thead>
                <tr>
                  <th scope="col">{t(weekly ? 'today.chart.weekOf' : 'today.chart.day')}</th>
                  <th scope="col">{t('today.chart.leads')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((d) => (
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
  }

  return (
    <TodayCard
      title={t('today.chart.title')}
      extra={switcher}
      loading={loading || !shown}
      error={error}
      onRetry={reload}
      skeletonHeight={170}
    >
      {body}
    </TodayCard>
  );
}
