'use client';

import React from 'react';
import Link from 'next/link';
import { useTranslation } from '@/hooks/useTranslation';
import { formatPercent } from '../Reports/reportsFormat';
import TodayCard from './TodayCard';
import type { FunnelOverview } from './types';
import styles from './FunnelCard.module.css';

export interface FunnelCardProps {
  funnel: FunnelOverview | null;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
}

/** Resumen del embudo (Lead, Oportunidad, Cliente con % y total), como producción, con enlace al Embudo. */
export default function FunnelCard({ funnel, loading, error, onRetry }: FunnelCardProps) {
  const { t, language } = useTranslation();
  const num = (n: number) => n.toLocaleString(language === 'es' ? 'es' : 'en-US');
  return (
    <TodayCard title={t('today.funnel.title')} loading={loading || !funnel} error={error} onRetry={onRetry} skeletonHeight={170}>
      {funnel && (
        <>
          <ul className={styles.list}>
            {funnel.stages.map(({ stage, count, percent }) => (
              <li key={stage} className={styles.stage}>
                <span className={styles.row}>
                  <span className={`${styles.dot} ${styles[stage] ?? ''}`} aria-hidden="true" />
                  <span className={styles.name}>{t(`contacts.stages.${stage}`)}</span>
                  <b className={styles.count}>{num(count)}</b>
                  <span className={styles.pct}>{formatPercent(percent, language)}</span>
                </span>
                <span className={styles.track} aria-hidden="true">
                  <span className={`${styles.fill} ${styles[stage] ?? ''}`} style={{ width: `${percent}%` }} />
                </span>
              </li>
            ))}
          </ul>
          <div className={styles.total}>
            <span>{t('today.funnel.total')}</span>
            <b>{num(funnel.total)}</b>
          </div>
          <Link href="/dashboard/funnel" className={styles.link}>
            {t('today.funnel.open')}
          </Link>
        </>
      )}
    </TodayCard>
  );
}
