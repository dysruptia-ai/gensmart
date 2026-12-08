'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Filter, RotateCcw } from 'lucide-react';
import { api } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import { getNavItem } from '@/lib/app-nav';
import PageHeader from '../PageHeader/PageHeader';
import ChipSelect from '../ChipSelect/ChipSelect';
import Notice from '../Notice/Notice';
import InboxButton from '../Inbox/InboxButton';
import InboxToast, { type ToastData } from '../Inbox/InboxToast';
import type { FunnelStage } from '../Contacts/types';
import PipelineCard from './PipelineCard';
import {
  appendPage,
  cardName,
  moveContact,
  pipelinePath,
  remaining,
  totalOf,
  type FunnelStatsData,
  type PipelineContact,
  type PipelineResponse,
  type PipelineStage,
} from './funnelFormat';
import styles from './FunnelScreen.module.css';

interface Board {
  key: string;
  stages: PipelineStage[] | null;
  error: boolean;
}

/**
 * Embudo (web-56): lo de producción (tres columnas con arrastrar y soltar, filtro por agente, cifras de
 * conversión y la tarjeta) + "Mover a" en cada tarjeta, "Ver N más" por columna (la API pagina) y el
 * agente en la URL. Las cifras de conversión son de toda la organización, como en producción.
 */
export default function FunnelScreen() {
  const { t, language } = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const nav = getNavItem('pipeline');
  const agentId = searchParams.get('agent');
  const [agents, setAgents] = useState<Array<{ id: string; name: string }>>([]);
  const [attempt, setAttempt] = useState(0);
  const [board, setBoard] = useState<Board>({ key: '', stages: null, error: false });
  const [stats, setStats] = useState<FunnelStatsData | null>(null);
  const [loadingMore, setLoadingMore] = useState<FunnelStage | null>(null);
  const [drag, setDrag] = useState<{ id: string; from: FunnelStage } | null>(null);
  const [dropOn, setDropOn] = useState<FunnelStage | null>(null);
  const [toast, setToast] = useState<ToastData | null>(null);
  const num = (n: number) => n.toLocaleString(language === 'es' ? 'es' : 'en-US');

  const key = `${agentId ?? ''}#${attempt}`;
  useEffect(() => {
    let alive = true;
    api
      .get<PipelineResponse>(pipelinePath(agentId))
      .then((d) => alive && setBoard({ key, stages: d.stages, error: false }))
      .catch(() => alive && setBoard((b) => ({ key, stages: b.stages, error: true })));
    return () => {
      alive = false;
    };
  }, [agentId, key]);
  const loading = board.key !== key;
  const stages = board.stages;

  const loadStats = useCallback(() => {
    api
      .get<FunnelStatsData>('/api/funnel/stats')
      .then(setStats)
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    loadStats();
  }, [loadStats, attempt]);

  useEffect(() => {
    api
      .get<{ agents: Array<{ id: string; name: string }> }>('/api/agents?limit=100')
      .then((d) => setAgents(d.agents ?? []))
      .catch(() => setAgents([]));
  }, []);

  const setAgent = (id: string | null) => {
    const q = new URLSearchParams(searchParams.toString());
    if (id) q.set('agent', id);
    else q.delete('agent');
    const s = q.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  };

  const stageName = (s: FunnelStage) => t(`contacts.stages.${s}`);

  async function move(contact: PipelineContact, from: FunnelStage, to: FunnelStage) {
    if (from === to) return;
    const name = cardName(contact, t('pipeline.card.noName'));
    // Como producción: se mueve ya y, si la API falla, se vuelve a cargar el tablero
    setBoard((b) => (b.stages ? { ...b, stages: moveContact(b.stages, contact.id, from, to) } : b));
    try {
      await api.put('/api/funnel/move', { contactId: contact.id, fromStage: from, toStage: to });
      setToast({ id: Date.now(), text: t('pipeline.moved', { name, stage: stageName(to) }) });
      loadStats();
    } catch {
      setToast({ id: Date.now(), text: t('pipeline.moveFailed', { name }) });
      setAttempt((n) => n + 1);
    }
  }

  async function loadMore(stage: PipelineStage) {
    if (!stage.nextCursor) return;
    setLoadingMore(stage.id);
    try {
      const d = await api.get<PipelineResponse>(pipelinePath(agentId, stage.id, stage.nextCursor));
      const page = d.stages[0];
      if (page) setBoard((b) => (b.stages ? { ...b, stages: appendPage(b.stages, page) } : b));
    } catch {
      setToast({ id: Date.now(), text: t('pipeline.column.moreError') });
    } finally {
      setLoadingMore(null);
    }
  }

  function onDrop(to: FunnelStage) {
    setDropOn(null);
    if (!drag || !stages) return;
    const contact = stages.find((s) => s.id === drag.from)?.contacts.find((c) => c.id === drag.id);
    setDrag(null);
    if (contact) void move(contact, drag.from, to);
  }

  const total = stages ? totalOf(stages) : 0;
  const subtitle = stages && !loading ? t('pipeline.summary', { count: total }) : t(nav.subtitleKey);

  let body: React.ReactNode;
  if (board.error && !stages) {
    body = (
      <div className={styles.state} role="alert">
        <p>{t('pipeline.loadError')}</p>
        <InboxButton icon={RotateCcw} onClick={() => setAttempt((n) => n + 1)}>
          {t('today.retry')}
        </InboxButton>
      </div>
    );
  } else if (!stages) {
    body = (
      <div className={styles.board} aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className={`${styles.column} ${styles.skColumn}`} />
        ))}
      </div>
    );
  } else if (total === 0 && !loading) {
    body = (
      <div className={styles.state}>
        <Filter size={28} aria-hidden="true" />
        <h2 className={styles.stateTitle}>{agentId ? t('pipeline.emptyAgent') : t('pipeline.empty.title')}</h2>
        {!agentId && <p>{t('pipeline.empty.text')}</p>}
      </div>
    );
  } else {
    body = (
      <div className={`${styles.board} ${loading ? styles.stale : ''}`} aria-busy={loading || undefined}>
        {stages.map((stage) => {
          const headingId = `pipeline-${stage.id}`;
          const isTarget = !!drag && drag.from !== stage.id;
          const more = remaining(stage);
          return (
            <section
              key={stage.id}
              aria-labelledby={headingId}
              className={`${styles.column} ${isTarget && dropOn === stage.id ? styles.dropOn : ''}`}
              onDragOver={(e) => {
                if (!isTarget) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dropOn !== stage.id) setDropOn(stage.id);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropOn((d) => (d === stage.id ? null : d));
              }}
              onDrop={(e) => {
                e.preventDefault();
                onDrop(stage.id);
              }}
            >
              <div className={styles.columnHead}>
                <span className={`${styles.dot} ${styles[stage.id]}`} aria-hidden="true" />
                <h2 id={headingId} className={styles.columnTitle}>
                  {stageName(stage.id)}
                </h2>
                <span className={styles.columnCount}>{num(stage.count)}</span>
              </div>
              <div className={styles.columnBody}>
                {stage.contacts.length > 0 ? (
                  <ul className={styles.cards}>
                    {stage.contacts.map((c) => (
                      <PipelineCard
                        key={c.id}
                        contact={c}
                        stage={stage.id}
                        dragging={drag?.id === c.id}
                        onDragStart={(id, from) => setDrag({ id, from })}
                        onDragEnd={() => {
                          setDrag(null);
                          setDropOn(null);
                        }}
                        onMove={(contact, from, to) => void move(contact, from, to)}
                      />
                    ))}
                  </ul>
                ) : (
                  !isTarget && <p className={styles.columnEmpty}>{t('pipeline.column.empty')}</p>
                )}
                {isTarget && (
                  <p className={`${styles.dropHint} ${dropOn === stage.id ? styles.dropHintOn : ''}`} aria-hidden="true">
                    {t('pipeline.column.dropHere', { stage: stageName(stage.id) })}
                  </p>
                )}
                {more > 0 && stage.nextCursor && (
                  <InboxButton className={styles.more} loading={loadingMore === stage.id} onClick={() => void loadMore(stage)}>
                    {t('pipeline.column.more', { count: num(more) })}
                  </InboxButton>
                )}
              </div>
            </section>
          );
        })}
      </div>
    );
  }

  return (
    <div className={styles.screen}>
      <PageHeader
        title={t(nav.labelKey)}
        subtitle={subtitle}
        actions={
          agents.length > 0 ? (
            <ChipSelect
              label={t('pipeline.filters.agent')}
              allLabel={t('pipeline.filters.allAgents')}
              value={agentId}
              options={agents.map((a) => ({ value: a.id, label: a.name }))}
              onChange={setAgent}
            />
          ) : undefined
        }
      />
      <div className={styles.content}>
        {stats && (
          <section className={styles.strip} aria-label={t('pipeline.conversion.label')}>
            <dl className={styles.figures}>
              <div className={styles.figure}>
                <dt>{t('pipeline.conversion.leads')}</dt>
                <dd>{num(stats.totalLeads)}</dd>
              </div>
              <div className={styles.rate}>
                <dt>{t('pipeline.conversion.leadToOpp')}</dt>
                <dd>{num(stats.conversionLeadToOpp)} %</dd>
              </div>
              <div className={styles.figure}>
                <dt>{t('pipeline.conversion.opportunities')}</dt>
                <dd>{num(stats.totalOpportunities)}</dd>
              </div>
              <div className={styles.rate}>
                <dt>{t('pipeline.conversion.oppToCustomer')}</dt>
                <dd>{num(stats.conversionOppToCustomer)} %</dd>
              </div>
              <div className={styles.figure}>
                <dt>{t('pipeline.conversion.customers')}</dt>
                <dd>{num(stats.totalCustomers)}</dd>
              </div>
              <div className={`${styles.figure} ${styles.figureSep}`}>
                <dt>{t('pipeline.conversion.avgScore')}</dt>
                <dd>{stats.avgScore.toLocaleString(language === 'es' ? 'es' : 'en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</dd>
              </div>
            </dl>
            <p className={styles.stripHint}>
              {t('pipeline.conversion.hint')}
              {agentId && <> {t('pipeline.conversion.allAgents')}</>}
            </p>
          </section>
        )}
        {board.error && stages && (
          <Notice kind="error" action={<InboxButton icon={RotateCcw} onClick={() => setAttempt((n) => n + 1)}>{t('today.retry')}</InboxButton>}>
            {t('pipeline.loadError')}
          </Notice>
        )}
        {body}
      </div>
      <InboxToast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
