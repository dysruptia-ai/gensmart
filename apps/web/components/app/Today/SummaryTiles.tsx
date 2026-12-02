'use client';

import React from 'react';
import { ArrowDown, ArrowUp, RotateCcw } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import { formatPercent } from '../Reports/reportsFormat';
import { formatAverage, resetDay } from './todayFormat';
import type { TodayStats } from './types';
import styles from './SummaryTiles.module.css';

export interface SummaryTilesProps {
  stats: TodayStats | null;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
}

/** Los cuatro números de Hoy (los mismos de producción) con el día en que se reinician los mensajes (web-55b). */
export default function SummaryTiles({ stats, loading, error, onRetry }: SummaryTilesProps) {
  const { t, language } = useTranslation();
  const label = t('today.summary.label');
  const num = (n: number) => n.toLocaleString(language === 'es' ? 'es' : 'en-US');

  if (error) {
    return (
      <section aria-label={label} className={styles.error} role="alert">
        <p>{t('today.error')}</p>
        <InboxButton icon={RotateCcw} onClick={onRetry}>
          {t('today.retry')}
        </InboxButton>
      </section>
    );
  }
  if (loading || !stats) {
    return (
      <section aria-label={label} aria-busy="true" className={styles.grid}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={styles.skeleton} />
        ))}
      </section>
    );
  }

  const { leads, messages } = stats;
  const change = leads.monthChange;
  const pct = Math.max(0, Math.min(100, messages.percent));

  return (
    <section aria-label={label} className={styles.grid}>
      <div className={styles.tile}>
        <span className={styles.label}>{t('today.summary.leadsMonth')}</span>
        <b className={styles.value}>{num(leads.month)}</b>
        {change === 0 ? (
          <span className={styles.muted}>{t('today.summary.sameAsLastMonth')}</span>
        ) : (
          <span className={change > 0 ? styles.up : styles.down}>
            {change > 0 ? <ArrowUp size={13} aria-hidden="true" /> : <ArrowDown size={13} aria-hidden="true" />}
            <span aria-hidden="true">{t('today.summary.vsLastMonth', { pct: formatPercent(Math.abs(change), language) })}</span>
            <span className="gsSr">
              {t(change > 0 ? 'today.summary.upSr' : 'today.summary.downSr', { pct: formatPercent(Math.abs(change), language) })}
            </span>
          </span>
        )}
        <span className={styles.muted}>{t('today.summary.todayWeek', { today: num(leads.today), week: num(leads.week) })}</span>
      </div>

      <div className={styles.tile}>
        <span className={styles.label}>{t('today.summary.open')}</span>
        <b className={styles.value}>{num(stats.activeConversations)}</b>
        <span className={styles.muted}>{t('today.summary.openSub')}</span>
      </div>

      <div className={styles.tile}>
        <span className={styles.label}>{t('today.summary.avg')}</span>
        <b className={styles.value}>
          {formatAverage(stats.avgLeadScore, language)}
          <span className={styles.outOf}> / 10</span>
        </b>
        <span className={styles.muted}>{t('today.summary.avgSub')}</span>
      </div>

      <div className={styles.tile}>
        <span className={styles.label}>{t('today.summary.messages')}</span>
        <b className={styles.value}>{formatPercent(pct, language)}</b>
        <span
          className={styles.meter}
          role="progressbar"
          aria-label={t('today.summary.messages')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
        >
          <span className={`${styles.fill} ${pct > 80 ? styles.fillDanger : pct > 60 ? styles.fillWarn : ''}`} style={{ width: `${pct}%` }} />
        </span>
        <span className={styles.muted}>
          {t('today.summary.messagesOf', { used: num(messages.used), limit: num(messages.limit) })}
          {messages.resetsOn && ` · ${t('today.summary.resets', { date: resetDay(messages.resetsOn, language) })}`}
        </span>
      </div>
    </section>
  );
}
