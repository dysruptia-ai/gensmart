'use client';

import React from 'react';
import { TrendingDown, TrendingUp, Minus } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { formatPercent } from '../Reports/reportsFormat';
import { helpDelta, localeOf, monthBars, monthLabel } from './trainingFormat';
import type { TrainingMetrics } from './types';
import styles from './HelpHero.module.css';

export interface HelpHeroProps {
  metrics: TrainingMetrics;
}

/** El número grande (pedidos de ayuda del período), su contexto y la línea de 6 meses. */
export default function HelpHero({ metrics: m }: HelpHeroProps) {
  const { t, language } = useTranslation();
  const locale = localeOf(language);
  const delta = helpDelta(m.askedHelp, m.prevAskedHelp);
  const when = t(`training.hero.when.${m.period.key}`);
  const bars = monthBars(m.months);
  const values = m.months.map((x) => `${monthLabel(x.year, x.month, locale, true)} ${x.count}`).join(', ');
  const fmt = new Intl.NumberFormat(locale);
  const DeltaIcon = !delta || delta.direction === 'same' ? Minus : delta.direction === 'down' ? TrendingDown : TrendingUp;

  return (
    <section className={styles.hero} aria-label={t('training.hero.requests')}>
      <div className={styles.text}>
        <p className={styles.big}>{fmt.format(m.askedHelp)}</p>
        <p className={styles.lede}>
          {t('training.hero.lede', { count: m.askedHelp, conversations: fmt.format(m.conversations) })}
          {m.resolvedAlonePct !== null && (
            <>
              {' '}
              {t('training.hero.resolved', { pct: formatPercent(m.resolvedAlonePct, language) })}
            </>
          )}
        </p>
        {(m.customerAsked ?? 0) > 0 && (
          <p className={styles.asked}>{t('training.hero.customerAsked', { count: fmt.format(m.customerAsked ?? 0) })}</p>
        )}
        {delta && (
          <span className={[styles.delta, delta.better === true ? styles.good : delta.better === false ? styles.bad : ''].join(' ')}>
            <DeltaIcon size={14} aria-hidden="true" />
            {delta.direction === 'same'
              ? t('training.hero.same', { when })
              : t(delta.direction === 'down' ? 'training.hero.less' : 'training.hero.more', { pct: formatPercent(delta.pct, language), when })}
          </span>
        )}
      </div>
      <figure className={styles.chart}>
        <div className={styles.bars} role="img" aria-label={t('training.hero.chartAlt', { values })}>
          {bars.map((b, i) => (
            <div key={b.key} className={styles.col} title={`${monthLabel(m.months[i]!.year, m.months[i]!.month, locale, true)}: ${b.count}`}>
              <i className={i === bars.length - 1 ? `${styles.bar} ${styles.current}` : styles.bar} style={{ height: `${b.height}%` }} />
            </div>
          ))}
        </div>
        <figcaption className={styles.axis} aria-hidden="true">
          {m.months.map((x) => (
            <span key={`${x.year}-${x.month}`}>{monthLabel(x.year, x.month, locale)}</span>
          ))}
        </figcaption>
      </figure>
    </section>
  );
}
