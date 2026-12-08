'use client';

import React from 'react';
import Link from 'next/link';
import { useTranslation } from '@/hooks/useTranslation';
import { relativeTime } from '../Inbox/inboxFormat';
import TodayCard from './TodayCard';
import { scoreTone } from './todayFormat';
import type { RecentLead } from './types';
import styles from './TodayTable.module.css';

export interface RecentLeadsCardProps {
  leads: RecentLead[] | null;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
}

/** Leads recientes con puntaje alto (5 o más, como producción): nombre, servicio, puntaje, agente y fecha. */
export default function RecentLeadsCard({ leads, loading, error, onRetry }: RecentLeadsCardProps) {
  const { t, language } = useTranslation();
  return (
    <TodayCard title={t('today.leads.title')} loading={loading || !leads} error={error} onRetry={onRetry}>
      {leads && leads.length === 0 && <p className={styles.empty}>{t('today.leads.empty')}</p>}
      {leads && leads.length > 0 && (
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t('today.leads.name')}</th>
                <th scope="col" className={styles.num}>
                  {t('today.leads.score')}
                </th>
                <th scope="col">{t('today.leads.agent')}</th>
                <th scope="col" className={styles.num}>
                  {t('today.leads.date')}
                </th>
              </tr>
            </thead>
            <tbody>
              {leads.map((l) => (
                <tr key={l.id}>
                  <td>
                    <Link href={`/dashboard/contacts/${l.id}`} className={styles.name}>
                      {l.name || l.email || t('today.leads.noName')}
                    </Link>
                    <span className={styles.sub}>{l.service || '—'}</span>
                  </td>
                  <td className={styles.num}>
                    {l.score === null ? <span className={styles.none}>—</span> : <span className={styles[scoreTone(l.score)]}>{l.score}</span>}
                  </td>
                  <td>{l.agentName ?? <span className={styles.muted}>—</span>}</td>
                  <td className={`${styles.num} ${styles.muted}`}>{relativeTime(l.createdAt, language)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </TodayCard>
  );
}
