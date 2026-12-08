'use client';

import React from 'react';
import { RotateCcw } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import styles from './TodayCard.module.css';

export interface TodayCardProps {
  title: string;
  /** A la derecha del título (el selector de período). */
  extra?: React.ReactNode;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  /** Alto del esqueleto mientras carga. */
  skeletonHeight?: number;
  children?: React.ReactNode;
  className?: string;
}

/** Tarjeta de Hoy (web-55): cada una carga sola, con su esqueleto y su error con Reintentar. */
export default function TodayCard({ title, extra, loading, error, onRetry, skeletonHeight = 160, children, className }: TodayCardProps) {
  const { t } = useTranslation();
  let body: React.ReactNode;
  if (error) {
    body = (
      <div className={styles.error} role="alert">
        <p>{t('today.error')}</p>
        <InboxButton icon={RotateCcw} onClick={onRetry}>
          {t('today.retry')}
        </InboxButton>
      </div>
    );
  } else if (loading) {
    body = <div className={styles.skeleton} style={{ height: skeletonHeight }} aria-hidden="true" />;
  } else {
    body = children;
  }
  return (
    <section className={`${styles.card} ${className ?? ''}`} aria-busy={loading || undefined}>
      <div className={styles.head}>
        <h2 className={styles.title}>{title}</h2>
        {extra}
      </div>
      {body}
    </section>
  );
}
