'use client';

import React from 'react';
import Link from 'next/link';
import { Bot, Inbox, Plus } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslation } from '@/hooks/useTranslation';
import { getNavItem } from '@/lib/app-nav';
import PageHeader from '../PageHeader/PageHeader';
import { appButtonClass } from '../AppButton/AppButton';
import { useOrgInfo } from '../useOrgInfo';
import { useApiData } from '../useApiData';
import ForToday from './ForToday';
import SummaryTiles from './SummaryTiles';
import LeadsChart from './LeadsChart';
import FunnelCard from './FunnelCard';
import AgentsCard from './AgentsCard';
import RecentLeadsCard from './RecentLeadsCard';
import ProactiveCard from './ProactiveCard';
import type { TodayProactive } from '@/lib/proactive-results';
import { dayPart, isNewAccount } from './todayFormat';
import type { FunnelOverview, InboxCounts, RecentLead, TodayStats, TopAgent } from './types';
import styles from './TodayScreen.module.css';

/**
 * Hoy (web-55): lo de producción (leads, conversaciones abiertas, puntaje, mensajes del plan, gráfico,
 * embudo, agentes y leads recientes) más "Para hoy" y el día en que se reinician los mensajes. Cada bloque carga solo.
 */
export default function TodayScreen() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const org = useOrgInfo();
  const nav = getNavItem('today');
  const canCreate = user?.role === 'owner' || user?.role === 'admin';

  const stats = useApiData<TodayStats>('/api/dashboard/stats');
  const counts = useApiData<InboxCounts>('/api/conversations/counts');
  const funnel = useApiData<FunnelOverview>('/api/dashboard/funnel-overview');
  const agents = useApiData<{ agents: TopAgent[] }>('/api/dashboard/top-agents');
  const leads = useApiData<{ leads: RecentLead[] }>('/api/dashboard/recent-leads');

  const proactive = useApiData<TodayProactive>('/api/dashboard/proactive');

  const timeZone = stats.data?.forToday.timeZone ?? org?.timeZone;
  const firstName = user?.name?.trim().split(/\s+/)[0] ?? '';
  const subtitle = firstName
    ? t(`today.greeting.${dayPart(new Date(), timeZone)}`, { name: firstName })
    : t(nav.subtitleKey);

  const reloadForToday = () => {
    stats.reload();
    counts.reload();
  };

  const isNew = isNewAccount(stats.data, funnel.data, agents.data?.agents ?? null);

  return (
    <>
      <PageHeader
        title={t(nav.labelKey)}
        subtitle={subtitle}
        actions={
          canCreate ? (
            <Link href="/dashboard/agents/new" className={appButtonClass({ variant: 'primary', size: 'sm' })}>
              <Plus size={16} aria-hidden="true" />
              {t('shell.createAgent')}
            </Link>
          ) : undefined
        }
      />
      <div className={styles.body}>
        {isNew && (
          <section className={styles.welcome} aria-labelledby="today-new-title">
            <h2 id="today-new-title" className={styles.welcomeTitle}>
              {t('today.newAccount.title')}
            </h2>
            <p className={styles.welcomeText}>{t('today.newAccount.text')}</p>
            <div className={styles.welcomeActions}>
              {canCreate && (
                <Link href="/dashboard/agents/new" className={appButtonClass({ variant: 'primary', size: 'sm' })}>
                  <Bot size={16} aria-hidden="true" />
                  {t('shell.createAgent')}
                </Link>
              )}
              <Link href="/dashboard/conversations" className={appButtonClass({ variant: 'secondary', size: 'sm' })}>
                <Inbox size={16} aria-hidden="true" />
                {t('today.newAccount.inbox')}
              </Link>
            </div>
          </section>
        )}

        <ForToday
          stats={stats.data}
          counts={counts.data}
          loading={stats.loading || counts.loading}
          error={stats.error || counts.error}
          onRetry={reloadForToday}
        />
        {user && <ProactiveCard key={user.orgId} data={proactive.data} orgId={user.orgId} canManage={canCreate} />}
        <SummaryTiles
          stats={stats.data}
          loading={stats.loading}
          error={stats.error}
          onRetry={stats.reload}
        />
        <div className={styles.chartRow}>
          <LeadsChart />
          <FunnelCard funnel={funnel.data} loading={funnel.loading} error={funnel.error} onRetry={funnel.reload} />
        </div>
        <div className={styles.tableRow}>
          <AgentsCard agents={agents.data?.agents ?? null} loading={agents.loading} error={agents.error} onRetry={agents.reload} canCreate={canCreate} />
          <RecentLeadsCard leads={leads.data?.leads ?? null} loading={leads.loading} error={leads.error} onRetry={leads.reload} />
        </div>
      </div>
    </>
  );
}
