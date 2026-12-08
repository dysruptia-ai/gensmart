'use client';

import React from 'react';
import Link from 'next/link';
import { useTranslation } from '@/hooks/useTranslation';
import { initialsOf } from '../Inbox/inboxFormat';
import TodayCard from './TodayCard';
import { formatAverage, scoreTone } from './todayFormat';
import type { TopAgent } from './types';
import styles from './TodayTable.module.css';

export interface AgentsCardProps {
  agents: TopAgent[] | null;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  canCreate: boolean;
}

/** Tus agentes (los 5 con más conversaciones): conversaciones, contactos y puntaje, con enlace al agente. */
export default function AgentsCard({ agents, loading, error, onRetry, canCreate }: AgentsCardProps) {
  const { t, language } = useTranslation();
  return (
    <TodayCard title={t('today.agents.title')} loading={loading || !agents} error={error} onRetry={onRetry}>
      {agents && agents.length === 0 && (
        <p className={styles.empty}>
          {t('today.agents.empty')}
          {canCreate && <Link href="/dashboard/agents/new">{t('shell.createAgent')}</Link>}
        </p>
      )}
      {agents && agents.length > 0 && (
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t('today.agents.agent')}</th>
                <th scope="col" className={styles.num}>
                  {t('today.agents.conversations')}
                </th>
                <th scope="col" className={styles.num}>
                  {t('today.agents.contacts')}
                </th>
                <th scope="col" className={styles.num}>
                  {t('today.agents.score')}
                </th>
              </tr>
            </thead>
            <tbody>
              {agents.map((a) => (
                <tr key={a.id}>
                  <td>
                    <span className={styles.who}>
                      {a.avatarUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element -- avatar subido por el usuario, del API
                        <img src={a.avatarUrl} alt="" className={styles.avatar} />
                      ) : (
                        <span className={styles.avatar} aria-hidden="true">
                          {a.avatarInitials || initialsOf(a.name) || a.name.slice(0, 1)}
                        </span>
                      )}
                      <Link href={`/dashboard/agents/${a.id}`} className={styles.name}>
                        {a.name}
                      </Link>
                      {a.status !== 'active' && <span className={styles.tag}>{t(`today.agents.status.${a.status === 'draft' ? 'draft' : 'paused'}`)}</span>}
                    </span>
                  </td>
                  <td className={styles.num}>{a.conversationCount}</td>
                  <td className={styles.num}>{a.contactCount}</td>
                  <td className={styles.num}>
                    {a.avgScore === null ? (
                      <span className={styles.none}>—</span>
                    ) : (
                      <span className={styles[scoreTone(a.avgScore)]}>{formatAverage(a.avgScore, language)}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </TodayCard>
  );
}
