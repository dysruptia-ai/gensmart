'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Bot, Eye, Plus, RotateCcw, Search } from 'lucide-react';
import { planLimitsOf } from '@gensmart/shared';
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
import AgentTile from './AgentTile';
import {
  AGENT_CHANNELS,
  AGENT_STATES,
  agentFiltersQuery,
  deleteImpactLines,
  filterAgents,
  planQuota,
  readAgentFilters,
  type AgentChannel,
  type AgentDeleteImpact,
  type AgentDayStats,
  type AgentFilters,
  type AgentListItem,
  type AgentState,
} from './agentsFormat';
import styles from './AgentsScreen.module.css';

const NEW_AGENT = '/dashboard/agents/new';
const BILLING = '/dashboard/billing';

/** Mis agentes (web-49): tarjetas con canales, números del día y estado; filtros en la URL. */
export default function AgentsScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { user, isSuspended } = useAuth();
  const org = useOrgInfo();
  const now = useNow(60000);
  const nav = getNavItem('agents');
  const canManage = user?.role === 'owner' || user?.role === 'admin';

  const filters = useMemo(() => readAgentFilters(new URLSearchParams(searchParams.toString())), [searchParams]);
  const [search, setSearch] = useState(filters.q);
  const [agents, setAgents] = useState<AgentListItem[] | null>(null);
  const [stats, setStats] = useState<Record<string, AgentDayStats> | null>(null);
  const [error, setError] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AgentListItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  // web-59: lo que pasa al borrar (calendarios, citas, conversaciones), pedido al abrir el diálogo.
  const [deleteImpact, setDeleteImpact] = useState<{ id: string; impact: AgentDeleteImpact } | null>(null);
  const [toast, setToast] = useState<ToastData | null>(null);

  const setFilters = useCallback(
    (patch: Partial<AgentFilters>) => {
      const s = agentFiltersQuery({ ...filters, ...patch });
      router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
    },
    [filters, pathname, router]
  );

  // El buscador escribe en la URL con una pausa corta
  useEffect(() => {
    if (search === filters.q) return;
    const id = setTimeout(() => setFilters({ q: search }), 250);
    return () => clearTimeout(id);
  }, [search, filters.q, setFilters]);

  const load = useCallback(async () => {
    setError(false);
    try {
      // Todos los agentes de la organización (el máximo de la API es 100); los filtros se aplican aquí
      const data = await api.get<{ agents: AgentListItem[] }>('/api/agents?limit=100');
      setAgents(data.agents);
    } catch {
      setError(true);
    }
    api
      .get<{ stats: Record<string, AgentDayStats> }>('/api/conversations/agent-stats')
      .then((d) => setStats(d.stats))
      .catch(() => setStats({})); // no crítico: las tarjetas muestran "—"
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // web-65: el agente de demo del socio no cuenta en el límite del plan
  const ownAgents = agents ? agents.filter((a) => !a.partnerDemoOf).length : 0;
  const quota = planQuota(ownAgents, org ? planLimitsOf(org.plan).agents : null);
  const createBlocked = isSuspended || quota.full;
  const createReason = isSuspended ? t('myAgents.suspended') : quota.full ? t('myAgents.quota.full', { limit: quota.limit ?? 0 }) : undefined;

  const shown = useMemo(() => (agents ? filterAgents(agents, filters) : []), [agents, filters]);

  async function duplicate(agent: AgentListItem) {
    try {
      const data = await api.post<{ agent: AgentListItem }>(`/api/agents/${agent.id}/duplicate`, {});
      setToast({ id: Date.now(), text: t('myAgents.duplicated', { name: data.agent.name }) });
      await load();
    } catch (err) {
      const code = err instanceof ApiError ? err.code : undefined;
      setToast({ id: Date.now(), text: code === 'AGENT_LIMIT_REACHED' || code === 'PLAN_LIMIT_REACHED' ? t('myAgents.quota.full', { limit: quota.limit ?? 0 }) : t('myAgents.actionError') });
    }
  }

  useEffect(() => {
    if (!deleteTarget) return;
    let alive = true;
    const id = deleteTarget.id;
    api
      .get<{ impact: AgentDeleteImpact }>(`/api/agents/${id}/delete-impact`)
      .then((d) => alive && setDeleteImpact({ id, impact: d.impact }))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [deleteTarget]);
  const impactLines =
    deleteTarget && deleteImpact?.id === deleteTarget.id ? deleteImpactLines(deleteImpact.impact, t) : [];

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/api/agents/${deleteTarget.id}`);
      setToast({ id: Date.now(), text: t('myAgents.deleted', { name: deleteTarget.name }) });
      setDeleteTarget(null);
      await load();
    } catch (err) {
      const code = err instanceof ApiError ? err.code : undefined;
      setToast({ id: Date.now(), text: code === 'AGENT_HAS_ACTIVE_CONVERSATIONS' ? t('myAgents.hasActive') : t('myAgents.actionError') });
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  const createButton = canManage ? (
    <span title={createReason}>
      <InboxButton variant="primary" icon={Plus} disabled={createBlocked} onClick={() => router.push(NEW_AGENT)}>
        {t('myAgents.create')}
      </InboxButton>
    </span>
  ) : undefined;

  const usage =
    agents && org ? (
      <span className={styles.usage}>
        {quota.limit === null
          ? t('myAgents.quota.unlimited', { count: quota.used })
          : t('myAgents.quota.used', { used: quota.used, limit: quota.limit })}
        {quota.limit !== null && (
          <span
            className={styles.bar}
            role="progressbar"
            aria-label={t('myAgents.quota.bar')}
            aria-valuemin={0}
            aria-valuemax={quota.limit}
            aria-valuenow={quota.used}
          >
            <span className={`${styles.barFill} ${quota.full ? styles.barFull : ''}`} style={{ width: `${quota.percent}%` }} />
          </span>
        )}
      </span>
    ) : null;

  let body: React.ReactNode;
  if (error) {
    body = (
      <div className={styles.stateBox} role="alert">
        <p>{t('myAgents.error')}</p>
        <InboxButton icon={RotateCcw} onClick={() => void load()}>
          {t('myAgents.retry')}
        </InboxButton>
      </div>
    );
  } else if (!agents) {
    body = (
      <div className={styles.grid} aria-busy="true" aria-label={t('myAgents.loading')}>
        {[0, 1, 2].map((i) => (
          <div key={i} className={`${styles.card} ${styles.skeleton}`} aria-hidden="true">
            <span className={styles.skLine} />
            <span className={styles.skLineShort} />
            <span className={styles.skBlock} />
          </div>
        ))}
      </div>
    );
  } else if (agents.length === 0) {
    body = (
      <div className={styles.empty}>
        <svg className={styles.emptyArt} viewBox="0 0 120 90" aria-hidden="true">
          <rect x="22" y="26" width="76" height="52" rx="14" className={styles.artBody} />
          <path d="M60 10v16" className={styles.artLine} />
          <circle cx="60" cy="9" r="5" className={styles.artDot} />
          <circle cx="46" cy="50" r="5" className={styles.artEye} />
          <circle cx="74" cy="50" r="5" className={styles.artEye} />
          <path d="M50 64c6 4 14 4 20 0" className={styles.artLine} />
        </svg>
        <h2 className={styles.emptyTitle}>{t('myAgents.empty.title')}</h2>
        <p className={styles.emptyText}>{t('myAgents.empty.text')}</p>
        {createButton}
      </div>
    );
  } else if (shown.length === 0) {
    body = (
      <div className={styles.stateBox}>
        <Search size={22} aria-hidden="true" />
        <p>{t('myAgents.noResults')}</p>
        <InboxButton
          onClick={() => {
            setSearch('');
            setFilters({ q: '', status: null, channel: null });
          }}
        >
          {t('myAgents.clearFilters')}
        </InboxButton>
      </div>
    );
  } else {
    body = (
      <div className={styles.grid}>
        {shown.map((a) => (
          <AgentTile
            key={a.id}
            agent={a}
            stats={stats ? (stats[a.id] ?? { today: 0, solvedAlone: 0, askedHelp: 0 }) : undefined}
            canManage={canManage}
            canDuplicate={!createBlocked}
            timeZone={org?.timeZone}
            now={now}
            onDuplicate={(x) => void duplicate(x)}
            onDelete={setDeleteTarget}
          />
        ))}
        {canManage &&
          (quota.full ? (
            <div className={styles.createCard}>
              <span className={styles.createIcon} aria-hidden="true">
                <Bot size={18} />
              </span>
              <b>{t('myAgents.quota.full', { limit: quota.limit ?? 0 })}</b>
              <Link href={BILLING} className={styles.link}>
                {t('myAgents.quota.upgrade')}
              </Link>
            </div>
          ) : isSuspended ? null : (
            <Link href={NEW_AGENT} className={`${styles.createCard} ${styles.createLink}`}>
              <span className={styles.createIcon} aria-hidden="true">
                <Plus size={18} />
              </span>
              <b>{t('myAgents.create')}</b>
              {quota.limit !== null && <span>{t('myAgents.quota.left', { left: quota.left ?? 0, limit: quota.limit })}</span>}
            </Link>
          ))}
      </div>
    );
  }

  return (
    <div className={styles.screen}>
      <PageHeader title={t(nav.labelKey)} subtitle={t(nav.subtitleKey)} actions={createButton} />
      <div className={styles.content}>
        {user && !canManage && (
          <p className={styles.readOnly} role="note">
            <Eye size={15} aria-hidden="true" />
            {t('myAgents.readOnly')}
          </p>
        )}
        {agents && agents.length > 0 && (
          <div className={styles.toolbar}>
            <label className={styles.search}>
              <Search size={15} aria-hidden="true" />
              <span className={styles.srOnly}>{t('myAgents.search')}</span>
              <input type="search" value={search} placeholder={t('myAgents.search')} onChange={(e) => setSearch(e.target.value)} />
            </label>
            <div className={styles.chips}>
              <ChipSelect
                label={t('myAgents.filters.status')}
                allLabel={t('myAgents.filters.all')}
                value={filters.status}
                options={AGENT_STATES.map((s) => ({ value: s, label: t(`myAgents.state.${s}`) }))}
                onChange={(v) => setFilters({ status: v as AgentState | null })}
              />
              <ChipSelect
                label={t('myAgents.filters.channel')}
                allLabel={t('myAgents.filters.allChannels')}
                value={filters.channel}
                options={AGENT_CHANNELS.map((c) => ({ value: c, label: t(`myAgents.channels.${c}`) }))}
                onChange={(v) => setFilters({ channel: v as AgentChannel | null })}
              />
            </div>
            {usage}
          </div>
        )}
        {body}
      </div>

      {deleteTarget && (
        <InboxDialog
          title={t('myAgents.deleteDialog.title', { name: deleteTarget.name })}
          role="alertdialog"
          describedBy="agent-delete-text"
          onClose={() => !deleting && setDeleteTarget(null)}
          footer={
            <>
              <InboxButton onClick={() => setDeleteTarget(null)} disabled={deleting} data-autofocus>
                {t('myAgents.deleteDialog.cancel')}
              </InboxButton>
              <InboxButton variant="danger" loading={deleting} onClick={() => void confirmDelete()}>
                {t('myAgents.deleteDialog.confirm')}
              </InboxButton>
            </>
          }
        >
          <div id="agent-delete-text" className={styles.deleteText}>
            <p>{t('myAgents.deleteDialog.text')}</p>
            {impactLines.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        </InboxDialog>
      )}
      <InboxToast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
