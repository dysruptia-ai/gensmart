'use client';

import React, { useCallback, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { RotateCcw } from 'lucide-react';
import { getNavItem } from '@/lib/app-nav';
import { useTranslation } from '@/hooks/useTranslation';
import { useAuth } from '@/contexts/AuthContext';
import PageHeader from '../PageHeader/PageHeader';
import InboxButton from '../Inbox/InboxButton';
import Notice from '../Notice/Notice';
import TrainingPeriodSwitch from './TrainingPeriodSwitch';
import HelpHero from './HelpHero';
import CauseList from './CauseList';
import CauseDetail from './CauseDetail';
import VersionEffects from './VersionEffects';
import { useTraining } from './useTraining';
import { localeOf } from './trainingFormat';
import { DEFAULT_TRAINING_PERIOD, parseTrainingPeriod, type TrainingOverview, type TrainingPeriodKey } from './types';
import styles from './TrainingScreen.module.css';

const WIDE_QUERY = '(min-width: 1000px)';

function subscribeWide(cb: () => void): () => void {
  const mq = window.matchMedia(WIDE_QUERY);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Entrenamiento (web-54): cuántas veces el agente necesitó a una persona, por qué (las causas que agrupa
 * el análisis diario) y la regla que falta, que se publica como versión nueva del agente.
 */
export default function TrainingScreen() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const canCreateAgent = user?.role === 'owner' || user?.role === 'admin';
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const rawAgent = searchParams.get('agentId');
  const agentParam = rawAgent && UUID_RE.test(rawAgent) ? rawAgent : null;
  const period = parseTrainingPeriod(searchParams.get('period'));
  const { data, loading, error, reload } = useTraining(agentParam, period);
  const nav = getNavItem('training');
  const wide = useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE_QUERY).matches, () => true);

  const setParams = useCallback(
    (next: { agentId?: string | null; period?: TrainingPeriodKey }) => {
      const q = new URLSearchParams(searchParams.toString());
      if (next.agentId !== undefined) {
        if (next.agentId) q.set('agentId', next.agentId);
        else q.delete('agentId');
      }
      if (next.period !== undefined) {
        if (next.period === DEFAULT_TRAINING_PERIOD) q.delete('period');
        else q.set('period', next.period);
      }
      const s = q.toString();
      router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams]
  );

  const stale = loading && !!data;
  const agents = data?.agents ?? [];

  const actions =
    agents.length > 0 ? (
      <div className={styles.actions}>
        <label className={styles.agentField}>
          <span className="gsSr">{t('training.agent')}</span>
          <select
            className={styles.select}
            value={data?.agentId ?? ''}
            onChange={(e) => setParams({ agentId: e.target.value })}
            disabled={!data}
          >
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <TrainingPeriodSwitch value={period} onChange={(p) => setParams({ period: p })} />
      </div>
    ) : null;

  let body: React.ReactNode;
  if (error && !loading) {
    body = (
      <div className={styles.state} role="alert">
        <p>{t('training.states.error')}</p>
        <InboxButton icon={RotateCcw} onClick={reload}>
          {t('training.states.retry')}
        </InboxButton>
      </div>
    );
  } else if (!data) {
    body = <Skeleton />;
  } else if (data.agents.length === 0 || !data.agentId) {
    body = (
      <div className={styles.state}>
        <p>{t('training.states.noAgents')}</p>
        {canCreateAgent && (
          <Link href="/dashboard/agents/new" className={styles.stateLink}>
            {t('training.states.createAgent')}
          </Link>
        )}
      </div>
    );
  } else {
    body = <TrainingBody key={`${data.agentId}:${period}`} data={data} period={period} wide={wide} onChanged={reload} />;
  }

  return (
    <>
      <PageHeader title={t(nav.labelKey)} subtitle={t(nav.subtitleKey)} actions={actions} />
      <div className={styles.body}>
        <div className={`${styles.content} ${stale ? styles.stale : ''}`} aria-busy={loading || undefined}>
          {body}
        </div>
      </div>
    </>
  );
}

interface TrainingBodyProps {
  data: TrainingOverview;
  period: TrainingPeriodKey;
  wide: boolean;
  onChanged: () => void;
}

function TrainingBody({ data, period, wide, onChanged }: TrainingBodyProps) {
  const { t, language } = useTranslation();
  const { user, isSuspended } = useAuth();
  const [picked, setPicked] = useState<string | null>(null);
  const metrics = data.metrics!;
  const causes = data.causes ?? [];
  const canEdit = data.canEdit && !isSuspended && (user?.role === 'owner' || user?.role === 'admin');
  const agentId = data.agentId!;

  // En escritorio la primera causa queda elegida; en el teléfono, la lista primero y el detalle como página.
  const selectedId = picked && causes.some((c) => c.id === picked) ? picked : wide ? (causes[0]?.id ?? null) : null;
  const showList = wide || !selectedId;

  let notice: React.ReactNode = null;
  if (!data.handoffEnabled && metrics.askedHelp === 0) {
    notice = (
      <Notice kind="info" action={<Link href={`/dashboard/agents/${agentId}?tab=settings`} className={styles.noticeLink}>{t('training.states.noHandoffLink')}</Link>}>
        {t('training.states.noHandoff')}
      </Notice>
    );
  } else if (!data.analysisAllowed) {
    notice = (
      <Notice kind="info" action={<Link href="/dashboard/billing" className={styles.noticeLink}>{t('training.states.upgrade')}</Link>}>
        {t('training.states.solo')}
      </Notice>
    );
  } else if (metrics.askedHelp === 0 && causes.every((c) => c.count === 0)) {
    notice = <Notice kind="success">{t('training.states.noRequests')}</Notice>;
  } else if (data.pendingAnalysis && !causes.some((c) => c.count > 0)) {
    notice = <Notice kind="info">{t('training.states.pending')}</Notice>;
  }

  const lastRun = data.lastRunAt
    ? new Intl.DateTimeFormat(localeOf(language), { day: 'numeric', month: 'short', timeZone: data.timeZone }).format(new Date(data.lastRunAt))
    : null;

  return (
    <>
      {(wide || !selectedId) && <HelpHero metrics={metrics} />}
      {notice}

      {data.analysisAllowed && (causes.length > 0 || selectedId) && (
        <section className={styles.work} aria-labelledby="training-causes-title">
          {showList && (
            <div className={styles.listCol}>
              <div className={styles.secHead}>
                <h2 id="training-causes-title" className={styles.secTitle}>
                  {t('training.causes.title')}
                </h2>
                <p className={styles.secLead}>{t('training.causes.lead')}</p>
              </div>
              {data.pendingAnalysis && causes.some((c) => c.count > 0) && (
                <p className={styles.pendingLine}>{t('training.states.pending')}</p>
              )}
              <CauseList causes={causes} selectedId={selectedId} onSelect={setPicked} />
              {lastRun && <p className={styles.lastRun}>{t('training.states.lastRun', { date: lastRun })}</p>}
            </div>
          )}
          {selectedId ? (
            <CauseDetail
              key={selectedId}
              causeId={selectedId}
              period={period}
              agentId={agentId}
              agentName={data.agentName ?? ''}
              nextVersion={data.nextVersion ?? 1}
              blockEdited={!!data.trainingBlockEdited}
              timeZone={data.timeZone}
              canEdit={canEdit}
              onBack={wide ? undefined : () => setPicked(null)}
              onChanged={onChanged}
            />
          ) : wide ? (
            <div className={styles.placeholder}>{t('training.states.selectCause')}</div>
          ) : null}
        </section>
      )}
      {data.analysisAllowed && causes.length === 0 && !notice && <p className={styles.muted}>{t('training.states.noCauses')}</p>}

      {data.analysisAllowed && showList && <VersionEffects versions={data.versions ?? []} timeZone={data.timeZone} />}
    </>
  );
}

function Skeleton() {
  return (
    <div className={styles.skeleton} aria-hidden="true">
      <div className={styles.skHero} />
      <div className={styles.skRow}>
        <div className={styles.skCard} />
        <div className={styles.skCard} />
      </div>
    </div>
  );
}
