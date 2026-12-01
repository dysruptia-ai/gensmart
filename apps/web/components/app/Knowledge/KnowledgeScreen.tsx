'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { BookOpen, Globe, RotateCcw, Search, UploadCloud } from 'lucide-react';
import { PLAN_LIMITS } from '@gensmart/shared';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { getNavItem } from '@/lib/app-nav';
import { useTranslation } from '@/hooks/useTranslation';
import PageHeader from '../PageHeader/PageHeader';
import InboxButton from '../Inbox/InboxButton';
import InboxDialog from '../Inbox/InboxDialog';
import InboxToast, { type ToastData } from '../Inbox/InboxToast';
import { useNow } from '../Inbox/useInboxEnv';
import ChipSelect from '../ChipSelect/ChipSelect';
import { useOrgInfo } from '../useOrgInfo';
import { planQuota } from '../Agents/agentsFormat';
import AddPageDialog from './AddPageDialog';
import KnowledgeTable from './KnowledgeTable';
import {
  KNOWLEDGE_STATUSES,
  KNOWLEDGE_TYPES,
  UPLOAD_ACCEPT,
  UPLOAD_MAX_BYTES,
  anyProcessing,
  hasKnowledgeFilters,
  knowledgeApiQuery,
  knowledgeFiltersQuery,
  readKnowledgeFilters,
  type KnowledgeFilters,
  type KnowledgeList,
  type KnowledgeSource,
  type KnowledgeStatus,
  type KnowledgeType,
} from './knowledgeFormat';
import styles from './KnowledgeScreen.module.css';

type PlanKey = keyof typeof PLAN_LIMITS;
/** Mientras haya fuentes procesando, la lista se vuelve a pedir cada tanto (no hay evento de socket). */
const POLL_MS = 4000;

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
  const [data, setData] = useState<KnowledgeList | null>(null);
  const [error, setError] = useState(false);
  const [pickedAgent, setPickedAgent] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [pageOpen, setPageOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<KnowledgeSource | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [toast, setToast] = useState<ToastData | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const apiQuery = knowledgeApiQuery(filters);

  const setFilters = useCallback(
    (patch: Partial<KnowledgeFilters>) => {
      const s = knowledgeFiltersQuery({ ...filters, ...patch });
      router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
    },
    [filters, pathname, router]
  );

  const loadSources = useCallback(async () => {
    try {
      const list = await api.get<KnowledgeList>(`/api/knowledge${apiQuery}`);
      setData(list);
      setError(false);
    } catch {
      setError(true);
    }
  }, [apiQuery]);

  const loadAll = useCallback(async () => {
    setError(false);
    try {
      const res = await api.get<{ agents: AgentOption[] }>('/api/agents?limit=100');
      setAgents(res.agents.map((a) => ({ id: a.id, name: a.name })));
    } catch {
      setError(true);
      return;
    }
    await loadSources();
  }, [loadSources]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Refresco mientras haya fuentes en "procesando"; para cuando no queda ninguna
  const processing = data ? anyProcessing(data.sources) : false;
  useEffect(() => {
    if (!processing) return;
    const id = setInterval(() => void loadSources(), POLL_MS);
    return () => clearInterval(id);
  }, [processing, loadSources]);

  // El agente de la subida: el elegido, si no el del filtro, si no el primero
  const targetAgent =
    agents?.find((a) => a.id === pickedAgent) ?? agents?.find((a) => a.id === filters.agentId) ?? agents?.[0] ?? null;

  const planKey: PlanKey = org && org.plan in PLAN_LIMITS ? (org.plan as PlanKey) : 'solo';
  const quota = planQuota(data?.usage.files ?? 0, org ? PLAN_LIMITS[planKey].knowledgeFiles : null);
  const noAgents = agents !== null && agents.length === 0;
  const uploadDisabled = !canEdit || noAgents || quota.full || !targetAgent || uploading;

  const notify = (text: string) => setToast({ id: Date.now(), text });

  async function uploadFiles(files: File[]) {
    if (!targetAgent || files.length === 0) return;
    setUploading(true);
    let added = 0;
    try {
      for (const file of files) {
        const ext = `.${file.name.split('.').pop()?.toLowerCase() ?? ''}`;
        if (!UPLOAD_ACCEPT.split(',').includes(ext)) {
          notify(t('knowledge.upload.badType', { name: file.name }));
          continue;
        }
        if (file.size > UPLOAD_MAX_BYTES) {
          notify(t('knowledge.upload.tooBig', { name: file.name }));
          continue;
        }
        const form = new FormData();
        form.append('file', file);
        try {
          await api.upload(`/api/agents/${targetAgent.id}/knowledge`, form);
          added += 1;
        } catch (err) {
          const code = err instanceof ApiError ? err.code : undefined;
          notify(code === 'PLAN_LIMIT_REACHED' ? t('knowledge.limitReached') : t('knowledge.upload.error', { name: file.name }));
          if (code === 'PLAN_LIMIT_REACHED') break;
        }
      }
      if (added > 0) notify(t('knowledge.upload.done', { count: added }));
      await loadSources();
    } finally {
      setUploading(false);
    }
  }

  async function reprocess(source: KnowledgeSource) {
    try {
      await api.post(`/api/agents/${source.agentId}/knowledge/${source.id}/reprocess`, {});
      notify(t('knowledge.reprocessing'));
      await loadSources();
    } catch {
      notify(t('knowledge.actionError'));
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/api/agents/${deleteTarget.agentId}/knowledge/${deleteTarget.id}`);
      notify(t('knowledge.deleted'));
      setDeleteTarget(null);
      await loadSources();
    } catch {
      notify(t('knowledge.actionError'));
    } finally {
      setDeleting(false);
    }
  }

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
    <section className={styles.uploadRow} aria-label={t('knowledge.upload.region')}>
      <div
        className={`${styles.drop} ${dragOver ? styles.dropOver : ''} ${uploadDisabled && !uploading ? styles.dropOff : ''}`}
        onDragOver={(e) => {
          if (uploadDisabled) return;
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (!uploadDisabled) void uploadFiles(Array.from(e.dataTransfer.files));
        }}
      >
        <span className={styles.dropIcon} aria-hidden="true">
          <UploadCloud size={20} />
        </span>
        <span className={styles.dropText}>
          <b>
            {t('knowledge.upload.drag')}{' '}
            <button
              type="button"
              className={styles.inlineButton}
              disabled={uploadDisabled}
              aria-busy={uploading || undefined}
              onClick={() => fileRef.current?.click()}
            >
              {uploading ? t('knowledge.upload.uploading') : t('knowledge.upload.choose')}
            </button>
          </b>
          <span>{disabledReason ?? t('knowledge.upload.formats')}</span>
          {quota.full && canEdit && !noAgents && (
            <Link className={styles.link} href="/dashboard/billing">
              {t('knowledge.upgrade')}
            </Link>
          )}
          {noAgents && (
            <Link className={styles.link} href="/dashboard/agents/new">
              {t('knowledge.createAgent')}
            </Link>
          )}
        </span>
        <input
          ref={fileRef}
          type="file"
          multiple
          accept={UPLOAD_ACCEPT}
          className={styles.srOnly}
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            // Copiar antes de limpiar el input (limpiarlo vacía su FileList)
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            void uploadFiles(files);
          }}
        />
      </div>
      <div className={styles.side}>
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
      </div>
    </section>
  );

  let body: React.ReactNode;
  if (error) {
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

  const filteredAgent = agents?.find((a) => a.id === filters.agentId) ?? null;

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

        <p className={styles.footnote}>
          {t('knowledge.footnote.before')}{' '}
          {filteredAgent ? (
            <Link className={styles.link} href={`/dashboard/agents/${filteredAgent.id}?tab=tools`}>
              {t('knowledge.footnote.link')}
            </Link>
          ) : (
            t('knowledge.footnote.link')
          )}
          {t('knowledge.footnote.after')}
        </p>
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
        <InboxDialog
          title={t('knowledge.deleteDialog.title')}
          role="alertdialog"
          describedBy="knowledge-delete-text"
          onClose={() => !deleting && setDeleteTarget(null)}
          footer={
            <>
              <InboxButton onClick={() => setDeleteTarget(null)} disabled={deleting} data-autofocus>
                {t('knowledge.deleteDialog.cancel')}
              </InboxButton>
              <InboxButton variant="danger" loading={deleting} onClick={() => void confirmDelete()}>
                {t('knowledge.deleteDialog.confirm')}
              </InboxButton>
            </>
          }
        >
          <p id="knowledge-delete-text">{t('knowledge.deleteDialog.text', { name: deleteTarget.name, agent: deleteTarget.agentName })}</p>
        </InboxDialog>
      )}
      <InboxToast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
