'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ArrowRight, RotateCcw, X } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { agentProactiveHref, dismissDiscover, isDiscoverDismissed, salesText, type TodayProactive } from '@/lib/proactive-results';
import styles from './ProactiveCard.module.css';

export interface ProactiveCardProps {
  data: TodayProactive | null;
  orgId: string | undefined;
  /** Owner o admin: la pestaña del agente es solo para ellos. */
  canManage: boolean;
}

/**
 * Seguimiento proactivo en Hoy (web-102): lo que retomó este mes o, si el plan lo incluye y nadie lo activó,
 * una invitación que se puede cerrar. Mientras carga o si falla no ocupa espacio: es un dato extra.
 */
export default function ProactiveCard({ data, orgId, canManage }: ProactiveCardProps) {
  const { t, language } = useTranslation();
  const [closed, setClosed] = useState(() => isDiscoverDismissed(orgId));

  if (!data || data.state === 'hidden') return null;
  if (data.state === 'discover') {
    if (closed || !canManage) return null;
    return (
      <section className={`${styles.card} ${styles.discover}`} aria-labelledby="today-proactive-title">
        <span className={styles.icon} aria-hidden="true">
          <RotateCcw size={18} />
        </span>
        <div className={styles.text}>
          <h2 id="today-proactive-title" className={styles.title}>
            {t('today.proactive.discoverTitle')}
          </h2>
          <p className={styles.detail}>{t('today.proactive.discoverText')}</p>
        </div>
        <Link href={agentProactiveHref(data.agentId)} className={styles.link}>
          {t('today.proactive.activate')}
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
        <button
          type="button"
          className={styles.close}
          aria-label={t('today.proactive.close')}
          onClick={() => {
            dismissDiscover(orgId);
            setClosed(true);
          }}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </section>
    );
  }

  const results = [
    data.appointments > 0 && t('today.proactive.appointments', { count: data.appointments }),
    data.orders > 0 && t('today.proactive.orders', { count: data.orders, total: salesText(data.sales, language) }),
  ].filter((x): x is string => !!x);
  return (
    <section className={styles.card} aria-labelledby="today-proactive-title">
      <span className={styles.icon} aria-hidden="true">
        <RotateCcw size={18} />
      </span>
      <div className={styles.text}>
        <h2 id="today-proactive-title" className={styles.title}>
          {t('today.proactive.title')}
        </h2>
        <p className={styles.main}>
          {data.recovered > 0 ? t('today.proactive.recovered', { count: data.recovered }) : t('today.proactive.none', { count: data.sent })}
        </p>
        {results.length > 0 && <p className={styles.detail}>{results.join(' · ')}</p>}
      </div>
      {canManage && (
        <Link href={agentProactiveHref(data.agentId)} className={styles.link}>
          {t('today.proactive.detail')}
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
      )}
    </section>
  );
}
