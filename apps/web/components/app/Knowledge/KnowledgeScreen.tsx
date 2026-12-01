'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { BookOpen, Globe, RotateCcw, Search } from 'lucide-react';
import { PLAN_LIMITS } from '@gensmart/shared';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { getNavItem } from '@/lib/app-nav';
import { useTranslation } from '@/hooks/useTranslation';
import PageHeader from '../PageHeader/PageHeader';
import InboxButton from '../Inbox/InboxButton';
import InboxToast, { type ToastData } from '../Inbox/InboxToast';
import { useNow } from '../Inbox/useInboxEnv';
import ChipSelect from '../ChipSelect/ChipSelect';
import { useOrgInfo } from '../useOrgInfo';
import { planQuota } from '../Agents/agentsFormat';
import AddPageDialog from './AddPageDialog';
import KnowledgeDeleteDialog from './KnowledgeDeleteDialog';
import KnowledgeUploadZone from './KnowledgeUploadZone';
import { useKnowledgeSources } from './useKnowledgeSources';
import KnowledgeTable from './KnowledgeTable';
import {
  KNOWLEDGE_STATUSES,
  KNOWLEDGE_TYPES,
  hasKnowledgeFilters,
  knowledgeApiQuery,
  knowledgeFiltersQuery,
  readKnowledgeFilters,
  type KnowledgeFilters,
  type KnowledgeStatus,
  type KnowledgeType,
} from './knowledgeFormat';
import styles from './KnowledgeScreen.module.css';

type PlanKey = keyof typeof PLAN_LIMITS;

interface AgentOption {
  id: string;
  name: string;
}

/** Conocimiento (web-49): las fuentes de todos los agentes, subir archivos y agregar páginas. */
export default function KnowledgeScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { isSuspended, user } = useAuth();
  const org = useOrgInfo();
  const now = useNow(60000);
  const nav = getNavItem('knowledge');
  // web-50: subir, volver a procesar y borrar quedan para owner y admin (igual que la API).
  const canEdit = !isSuspended && (user?.role === 'owner' || user?.role === 'admin');

  const filters = useMemo(() => readKnowledgeFilters(new URLSearchParams(searchParams.toString())), [searchParams]);
  const [agents, setAgents] = useState<AgentOption[] | null>(null);
  const [pickedAgent, setPickedAgent] = useState<string | null>(null);
  const [pageOpen, setPageOpen] = useState(false);
  const [toast, setToast] = useState<ToastData | null>(null);
  const apiQuery = knowledgeApiQuery(filters);
  const notify = (text: string) => setToast({ id: Date.now(), text });
  const { data, error, load: loadSources, uploading, uploadFiles, reprocess, deleteTarget, setDeleteTarget, deleting, confirmDelete } =
    useKnowledgeSources(apiQuery, notify, false);

  const setFilters = useCallback(
    (patch: Partial<KnowledgeFilters>) => {
      const s = knowledgeFiltersQuery({ ...filters, ...patch });
      router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
    },
    [filters, pathname, router]
  );

  const [agentsError, setAgentsError] = useState(false);
  const loadAll = useCallback(async () => {
    try {
      const res = await api.get<{ agents: AgentOption[] }>('/api/agents?limit=100');
      setAgentsError(false);
      setAgents(res.agents.map((a) => ({ id: a.id, name: a.name })));
    } catch {
      setAgentsError(true);
      return;
    }
    await loadSources();
  }, [loadSources]);

  useEffect(() => {
    let alive = true;
    api
      .get<{ agents: AgentOption[] }>('/api/agents?limit=100')
      .then((res) => {
        if (!alive) return;
        setAgents(res.agents.map((a) => ({ id: a.id, name: a.name })));
        void loadSources();
      })
      .catch(() => {
        if (alive) setAgentsError(true);
      });
    return () => {
      alive = false;
    };
  }, [loadSources]);

  // El agente de la subida: el elegido, si no el del filtro, si no el primero
  const targetAgent =
    agents?.find((a) => a.id === pickedAgent) ?? agents?.find((a) => a.id === filters.agentId) ?? agents?.[0] ?? null;

  const planKey: PlanKey = org && org.plan in PLAN_LIMITS ? (org.plan as PlanKey) : 'solo';
  const quota = planQuota(data?.usage.files ?? 0, org ? PLAN_LIMITS[planKey].knowledgeFiles : null);
  const noAgents = agents !== null && agents.length === 0;
  const uploadDisabled = !canEdit || noAgents || quota.full || !targetAgent || uploading;

  const disabledReason = isSuspended
    ? t('knowledge.upload.suspended')
    : !canEdit
      ? t('knowledge.upload.adminOnly')
    : noAgents
      ? t('knowledge.upload.noAgents')
      : quota.full
        ? t('knowledge.limitReached')
        : null;

  const uploadZone = (
    <KnowledgeUploadZone
      disabled={uploadDisabled}
      uploading={uploading}
      reason={disabledReason}
      showUpgrade={quota.full && canEdit && !noAgents}
      showCreateAgent={noAgents}
      onFiles={(files) => {
        if (targetAgent) void uploadFiles(targetAgent.id, files);
      }}
      side={
        <>
          <label className={styles.fieldLabel} htmlFor="knowledge-agent">
            {t('knowledge.upload.forAgent')}
          </label>
          <select
            id="knowledge-agent"
            className={styles.field}
            value={targetAgent?.id ?? ''}
            disabled={!agents || noAgents}
            onChange={(e) => setPickedAgent(e.target.value)}
          >
            {(agents ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          {data && org && (
            <span className={styles.quota}>
              {quota.limit === null
                ? t('knowledge.quota.unlimited', { count: quota.used })
                : t('knowledge.quota.used', { used: quota.used, limit: quota.limit })}
            </span>
          )}
          <InboxButton icon={Globe} disabled={uploadDisabled} onClick={() => setPageOpen(true)}>
            {t('knowledge.page.open')}
          </InboxButton>
        </>
      }
    />
  );

  let body: React.ReactNode;
  if (error || agentsError) {
    body = (
      <div className={styles.stateBox} role="alert">
        <p>{t('knowledge.error')}</p>
        <InboxButton icon={RotateCcw} onClick={() => void loadAll()}>
          {t('knowledge.retry')}
        </InboxButton>
      </div>
    );
  } else if (!data || !agents) {
    body = (
      <div className={styles.skeleton} aria-busy="true" aria-label={t('knowledge.loading')}>
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={styles.skRow} />
        ))}
      </div>
    );
  } else if (noAgents) {
    body = (
      <div className={styles.stateBox}>
        <BookOpen size={22} aria-hidden="true" />
        <p>{t('knowledge.noAgents')}</p>
        <Link className={styles.link} href="/dashboard/agents/new">
          {t('knowledge.createAgent')}
        </Link>
      </div>
    );
  } else if (data.sources.length === 0 && hasKnowledgeFilters(filters)) {
    body = (
      <div className={styles.stateBox}>
        <Search size={22} aria-hidden="true" />
        <p>{t('knowledge.noResults')}</p>
        <InboxButton onClick={() => setFilters({ agentId: null, status: null, type: null })}>{t('knowledge.clearFilters')}</InboxButton>
      </div>
    );
  } else if (data.sources.length === 0) {
    body = (
      <div className={styles.stateBox}>
        <BookOpen size={22} aria-hidden="true" />
        <p>{t('knowledge.empty')}</p>
      </div>
    );
  } else {
    body = (
      <KnowledgeTable
        sources={data.sources}
        canEdit={canEdit}
        timeZone={org?.timeZone}
        now={now}
        onReprocess={(s) => void reprocess(s)}
        onDelete={setDeleteTarget}
      />
    );
  }


  return (
    <div className={styles.screen}>
      <PageHeader title={t(nav.labelKey)} subtitle={t(nav.subtitleKey)} />
      <div className={styles.content}>
        {uploadZone}

        {agents && !noAgents && (
          <div className={styles.toolbar}>
            <div className={styles.chips}>
              <ChipSelect
                label={t('knowledge.filters.agent')}
                allLabel={t('knowledge.filters.all')}
                value={filters.agentId}
                options={agents.map((a) => ({ value: a.id, label: a.name }))}
                onChange={(v) => setFilters({ agentId: v })}
              />
              <ChipSelect
                label={t('knowledge.filters.status')}
                allLabel={t('knowledge.filters.all')}
                value={filters.status}
                options={KNOWLEDGE_STATUSES.map((s) => ({ value: s, label: t(`knowledge.status.${s}`) }))}
                onChange={(v) => setFilters({ status: v as KnowledgeStatus | null })}
              />
              <ChipSelect
                label={t('knowledge.filters.type')}
                allLabel={t('knowledge.filters.all')}
                value={filters.type}
                options={KNOWLEDGE_TYPES.map((ty) => ({ value: ty, label: t(`knowledge.types.${ty}`) }))}
                onChange={(v) => setFilters({ type: v as KnowledgeType | null })}
              />
            </div>
            {data && (
              <span className={styles.totals} aria-live="polite">
                {t('knowledge.totals', {
                  sources: t('knowledge.sourcesCount', { count: data.totals.sources }),
                  chunks: t('knowledge.chunksCount', { count: data.totals.readyChunks }),
                })}
              </span>
            )}
          </div>
        )}

        {body}

        <p className={styles.footnote}>{t('knowledge.footnote')}</p>
      </div>

      {pageOpen && targetAgent && (
        <AddPageDialog
          agentId={targetAgent.id}
          agentName={targetAgent.name}
          onClose={() => setPageOpen(false)}
          onAdded={() => {
            setPageOpen(false);
            notify(t('knowledge.page.added'));
            void loadSources();
          }}
        />
      )}

      {deleteTarget && (
        <KnowledgeDeleteDialog source={deleteTarget} deleting={deleting} onCancel={() => setDeleteTarget(null)} onConfirm={() => void confirmDelete()} />
      )}
      <InboxToast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
