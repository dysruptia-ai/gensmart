'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AlertCircle, BookOpen, Pencil, Play, Plug, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { TOOL_ICONS } from './toolIcons';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import ActionMenu, { type ActionMenuItem } from '../../ActionMenu/ActionMenu';
import InboxButton from '../../Inbox/InboxButton';
import InboxDialog from '../../Inbox/InboxDialog';
import InboxSwitch from '../../Inbox/InboxSwitch';
import { PLAN_LIMITS } from '@gensmart/shared';
import type { PlanKey } from '../editorFormat';
import ToolForm from './ToolForm';
import type { McpProvider } from './McpFields';
import {
  calendarIdsOf,
  endpointSummary,
  knowledgeSummary,
  readToolParam,
  typeLimit,
  usageCount,
  visibleTools,
  type AgentTool,
  type KnowledgeSourceLite,
} from './toolFormat';
import styles from './Tools.module.css';


interface CalendarLite {
  id: string;
  name: string;
}

export interface ToolsTabProps {
  agentId: string;
  agentName: string;
  plan: PlanKey;
  readOnly: boolean;
  /** Sube cuando el OAuth de un MCP terminó (?mcp_oauth=): se vuelve a cargar la lista. */
  refreshKey: number;
  notify: (text: string) => void;
  /** El formulario de una herramienta tiene cambios sin guardar. */
  onDirtyChange: (dirty: boolean) => void;
}

type LoadState = 'loading' | 'error' | 'ready';

/** Pestaña Herramientas (web-51): la lista, la fila fija de Conocimiento, el plan y el formulario en `?tool=`. */
export default function ToolsTab({ agentId, agentName, plan, readOnly, refreshKey, notify, onDirtyChange }: ToolsTabProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const rawTool = readToolParam(searchParams.get('tool'));
  // Los miembros solo abren el gestor de fuentes (en solo lectura)
  const toolParam = readOnly && rawTool !== 'knowledge' ? null : rawTool;
  const focusTest = searchParams.get('test') === '1';

  const [state, setState] = useState<LoadState>('loading');
  const [tools, setTools] = useState<AgentTool[]>([]);
  const [sources, setSources] = useState<KnowledgeSourceLite[] | null>(null);
  const [orgFiles, setOrgFiles] = useState<number | null>(null);
  const [calendars, setCalendars] = useState<CalendarLite[]>([]);
  const [providers, setProviders] = useState<McpProvider[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<AgentTool | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState((s) => (s === 'ready' ? s : 'loading'));
    try {
      const data = await api.get<{ tools: AgentTool[] }>(`/api/agents/${agentId}/tools`);
      setTools(data.tools);
      setState('ready');
    } catch {
      setState('error');
    }
    api
      .get<{ sources: KnowledgeSourceLite[]; usage: { files: number } }>(`/api/knowledge?agentId=${agentId}`)
      .then((d) => {
        setSources(d.sources);
        setOrgFiles(d.usage.files);
      })
      .catch(() => setSources(null));
    api
      .get<{ calendars: CalendarLite[] }>('/api/calendars')
      .then((d) => setCalendars(d.calendars ?? []))
      .catch(() => undefined);
    api
      .get<{ providers: McpProvider[] }>(`/api/agents/${agentId}/tools/mcp/providers`)
      .then((d) => setProviders(d.providers ?? []))
      .catch(() => undefined);
  }, [agentId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  // ── URL: ?tool=new | ?tool=<id> ──────────────────────────────────────────
  const openForm = useCallback(
    (value: string, test = false) => {
      const q = new URLSearchParams(searchParams.toString());
      q.set('tab', 'tools');
      q.set('tool', value);
      if (test) q.set('test', '1');
      else q.delete('test');
      // push: el botón Atrás vuelve a la lista
      router.push(`${pathname}?${q.toString()}`, { scroll: false });
    },
    [pathname, router, searchParams]
  );
  const closeForm = useCallback(
    (replaceWith?: string) => {
      const q = new URLSearchParams(searchParams.toString());
      q.delete('test');
      if (replaceWith) q.set('tool', replaceWith);
      else q.delete('tool');
      onDirtyChange(false);
      router.replace(`${pathname}?${q.toString()}`, { scroll: false });
    },
    [onDirtyChange, pathname, router, searchParams]
  );

  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  const shown = useMemo(() => visibleTools(tools), [tools]);
  const editing = toolParam && toolParam !== 'new' && toolParam !== 'knowledge' ? (tools.find((x) => x.id === toolParam) ?? null) : null;

  async function toggle(tool: AgentTool, next: boolean) {
    setTools((prev) => prev.map((x) => (x.id === tool.id ? { ...x, isEnabled: next } : x)));
    try {
      await api.put(`/api/agents/${agentId}/tools/${tool.id}`, { isEnabled: next });
      notify(t(next ? 'agentEditor.tools.toasts.enabled' : 'agentEditor.tools.toasts.disabled', { name: tool.name }));
    } catch (err) {
      setTools((prev) => prev.map((x) => (x.id === tool.id ? { ...x, isEnabled: !next } : x)));
      notify(err instanceof ApiError && err.code === 'PLAN_LIMIT_REACHED' ? t('agentEditor.tools.toasts.planBlocked') : t('agentEditor.tools.toasts.toggleFailed'));
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/api/agents/${agentId}/tools/${deleteTarget.id}`);
      setTools((prev) => prev.filter((x) => x.id !== deleteTarget.id));
      notify(t('agentEditor.tools.toasts.deleted', { name: deleteTarget.name }));
      setDeleteTarget(null);
    } catch {
      notify(t('agentEditor.tools.toasts.deleteFailed'));
    } finally {
      setDeleting(false);
    }
  }

  async function sendTestEmail(tool: AgentTool) {
    setBusyId(tool.id);
    try {
      const data = await api.post<{ success: boolean; message?: string }>(`/api/agents/${agentId}/tools/${tool.id}/test-email-notification`, {});
      notify(data.success ? t('agentEditor.tools.email.testSent') : t('agentEditor.tools.email.testFailed'));
    } catch (err) {
      notify(err instanceof ApiError && err.status !== 0 ? err.message : t('agentEditor.tools.email.testFailed'));
    } finally {
      setBusyId(null);
    }
  }

  async function reconnect(tool: AgentTool) {
    const providerId = typeof tool.config['providerId'] === 'string' ? tool.config['providerId'] : '';
    const provider = providers.find((p) => p.id === providerId);
    if (!provider?.requires_oauth_connect) {
      openForm(tool.id);
      return;
    }
    setBusyId(tool.id);
    try {
      const path = provider.uses_mcp_oauth
        ? `/api/agents/${agentId}/tools/mcp/${encodeURIComponent(provider.id)}/oauth/start`
        : `/api/agents/${agentId}/tools/mcp/tiendanube/connect-session`;
      const data = await api.post<{ authorizeUrl: string }>(path, {});
      window.location.href = data.authorizeUrl;
    } catch (err) {
      setBusyId(null);
      notify(err instanceof ApiError && err.status !== 0 ? err.message : t('agentEditor.tools.mcp.oauthFailed'));
    }
  }

  // ── Formulario ─────────────────────────────────────────────────────────────
  if (toolParam && state === 'ready' && (toolParam === 'new' || toolParam === 'knowledge' || editing)) {
    return (
      <ToolForm
        key={toolParam}
        agentId={agentId}
        plan={plan}
        tools={tools}
        editing={editing}
        knowledgeOnly={toolParam === 'knowledge'}
        agentName={agentName}
        readOnly={readOnly}
        orgFiles={orgFiles}
        providers={providers}
        focusTest={focusTest}
        notify={notify}
        onDirtyChange={onDirtyChange}
        onCancel={() => {
          closeForm();
          // Las fuentes pudieron cambiar en el gestor: se vuelve a leer el resumen
          void load();
        }}
        onSaved={(tool, { stayOpen }) => {
          setTools((prev) => (prev.some((x) => x.id === tool.id) ? prev.map((x) => (x.id === tool.id ? tool : x)) : [...prev, tool]));
          closeForm(stayOpen ? tool.id : undefined);
        }}
      />
    );
  }

  // ── Lista ──────────────────────────────────────────────────────────────────
  const summaryOf = (tool: AgentTool): string => {
    const cfg = tool.config ?? {};
    switch (tool.type) {
      case 'scheduling': {
        const names = calendarIdsOf(cfg)
          .map((id) => calendars.find((c) => c.id === id)?.name)
          .filter((n): n is string => !!n);
        return names.length > 0
          ? t('agentEditor.tools.summary.scheduling', { count: names.length, calendars: listFormat(names, t('agentEditor.tools.and')) })
          : t('agentEditor.tools.summary.schedulingNone');
      }
      case 'custom_function':
        return endpointSummary(String(cfg['httpMethod'] ?? 'POST'), String(cfg['endpointUrl'] ?? ''));
      case 'mcp': {
        const provider = providers.find((p) => p.id === cfg['providerId']);
        if (provider?.description) return provider.description;
        const url = String(cfg['server_url'] ?? '');
        try {
          return new URL(url).host;
        } catch {
          return url || t('agentEditor.tools.types.mcp');
        }
      }
      case 'email_notification':
        return t('agentEditor.tools.summary.email', { to: String(cfg['recipientEmail'] ?? '') || '—' });
      case 'link_button': {
        // web-78: «"Compra aquí" · baulito.co/productos/, otra.com»
        const links = Array.isArray(cfg['allowedLinks']) ? (cfg['allowedLinks'] as unknown[]).filter((x): x is string => typeof x === 'string') : [];
        const shownLinks = links.map((l) => l.replace(/^https:\/\//i, ''));
        return t('agentEditor.tools.summary.link', { text: String(cfg['defaultButtonText'] ?? ''), links: shownLinks.join(', ') || '—' });
      }
      case 'web_scraping': {
        const domains = Array.isArray(cfg['allowedDomains']) ? (cfg['allowedDomains'] as string[]) : [];
        return domains.length > 0 ? t('agentEditor.tools.summary.scraping', { domains: domains.join(', ') }) : t('agentEditor.tools.summary.scrapingNone');
      }
      default:
        return tool.description ?? '';
    }
  };

  const k = sources ? knowledgeSummary(sources) : null;
  const knowledgeText = !k
    ? t('agentEditor.tools.knowledge.unknown')
    : k.files + k.pages === 0
      ? t('agentEditor.tools.knowledge.none')
      : [
          k.pages > 0
            ? t('agentEditor.tools.knowledge.filesAndPages', {
                files: t('agentEditor.tools.knowledge.files', { count: k.files }),
                pages: t('agentEditor.tools.knowledge.pages', { count: k.pages }),
              })
            : t('agentEditor.tools.knowledge.files', { count: k.files }),
          k.processing > 0
            ? t('agentEditor.tools.knowledge.processing', { count: k.processing })
            : k.errors > 0
              ? t('agentEditor.tools.knowledge.errors', { count: k.errors })
              : t('agentEditor.tools.knowledge.ready'),
        ].join(' · ');

  const limits = PLAN_LIMITS[plan];
  const usageItems: { key: string; label: string; used: number | null; limit: number }[] = [
    { key: 'cf', label: t('agentEditor.tools.plan.customFunctions'), used: usageCount('custom_function', tools), limit: typeLimit(plan, 'custom_function') ?? 0 },
    { key: 'mcp', label: t('agentEditor.tools.plan.mcp'), used: usageCount('mcp', tools), limit: typeLimit(plan, 'mcp') ?? 0 },
    { key: 'email', label: t('agentEditor.tools.plan.email'), used: usageCount('email_notification', tools), limit: typeLimit(plan, 'email_notification') ?? 0 },
    { key: 'kn', label: t('agentEditor.tools.plan.knowledge'), used: orgFiles, limit: limits.knowledgeFiles },
  ];

  return (
    <div className={styles.wrap}>
      <div className={styles.head}>
        <div className={styles.headText}>
          <h2 className={styles.title}>{t('agentEditor.tools.title')}</h2>
          <p className={styles.desc}>{t('agentEditor.tools.description')}</p>
        </div>
        {!readOnly && (
          <InboxButton variant="primary" icon={Plus} onClick={() => openForm('new')} disabled={state !== 'ready'}>
            {t('agentEditor.tools.add')}
          </InboxButton>
        )}
      </div>

      {state === 'loading' && (
        <div className={styles.empty} role="status">
          {t('agentEditor.tools.loading')}
        </div>
      )}
      {state === 'error' && (
        <div className={styles.empty} role="alert">
          <p>
            <AlertCircle size={16} aria-hidden="true" /> {t('agentEditor.tools.loadFailed')}
          </p>
          <InboxButton onClick={() => void load()}>{t('agentEditor.errors.retry')}</InboxButton>
        </div>
      )}

      {state === 'ready' && (
        <>
          <ul className={styles.list} aria-label={t('agentEditor.tools.listLabel')}>
            <li className={`${styles.row} ${styles.rowFixed}`}>
              <span className={styles.icon} aria-hidden="true">
                <BookOpen size={18} />
              </span>
              <span className={styles.rowText}>
                <span className={styles.rowTitle}>
                  <button type="button" className={styles.nameButton} onClick={() => openForm('knowledge')}>
                    {t('agentEditor.tools.knowledge.title')}
                  </button>
                </span>
                <span className={styles.summary}>{knowledgeText}</span>
              </span>
              <span className={styles.rowActions}>
                <button type="button" className={styles.warnLink + ' ' + styles.manageLink} onClick={() => openForm('knowledge')}>
                  {readOnly ? t('agentEditor.tools.knowledge.view') : t('agentEditor.tools.knowledge.manage')}
                </button>
                <Link className={styles.link} href="/dashboard/knowledge">
                  {t('agentEditor.tools.knowledge.openAll')}
                </Link>
              </span>
            </li>
            {shown.map((tool) => {
              const Icon = TOOL_ICONS[tool.type] ?? Plug;
              const needsReconnect = tool.type === 'mcp' && tool.config['oauth_status'] === 'needs_reconnect';
              const items: ActionMenuItem[] = [
                { key: 'edit', label: t('agentEditor.tools.menu.edit'), icon: Pencil, onSelect: () => openForm(tool.id) },
              ];
              if (tool.type === 'custom_function') {
                items.push({ key: 'test', label: t('agentEditor.tools.menu.test'), icon: Play, onSelect: () => openForm(tool.id, true) });
              }
              if (tool.type === 'email_notification') {
                items.push({
                  key: 'test',
                  label: t('agentEditor.tools.menu.testEmail'),
                  icon: Play,
                  disabled: busyId === tool.id,
                  onSelect: () => void sendTestEmail(tool),
                });
              }
              items.push({ key: 'delete', label: t('agentEditor.tools.menu.delete'), icon: Trash2, danger: true, dividerBefore: true, onSelect: () => setDeleteTarget(tool) });
              return (
                <li key={tool.id} className={styles.row}>
                  <span className={styles.icon} aria-hidden="true">
                    <Icon size={18} />
                  </span>
                  <span className={styles.rowText}>
                    <span className={styles.rowTitle}>
                      <span className={styles.name}>{tool.name}</span>
                      <span className={styles.typeChip}>{t(`agentEditor.tools.types.${tool.type}`)}</span>
                    </span>
                    <span className={styles.summary}>{summaryOf(tool)}</span>
                  </span>
                  <span className={styles.rowActions}>
                    {needsReconnect && (
                      <>
                        <span className={styles.warn}>
                          <TriangleAlert size={13} aria-hidden="true" />
                          {t('agentEditor.tools.mcp.expired')}
                        </span>
                        {!readOnly && (
                          <button type="button" className={styles.warnLink} onClick={() => void reconnect(tool)} disabled={busyId === tool.id}>
                            {t('agentEditor.tools.mcp.reconnect')}
                          </button>
                        )}
                      </>
                    )}
                    <InboxSwitch
                      checked={tool.isEnabled}
                      label={t('agentEditor.tools.toggle', { name: tool.name })}
                      disabled={readOnly}
                      onChange={(next) => void toggle(tool, next)}
                    />
                    {readOnly ? (
                      <span className={styles.menuSpacer} aria-hidden="true" />
                    ) : (
                      <ActionMenu items={items} label={t('agentEditor.tools.menu.label', { name: tool.name })} triggerClassName={styles.menuTrigger} />
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
          {shown.length === 0 && <p className={styles.empty}>{readOnly ? t('agentEditor.tools.emptyMember') : t('agentEditor.tools.empty')}</p>}

          <section className={styles.plan} aria-labelledby="tools-plan-title">
            <h3 id="tools-plan-title" className={styles.planTitle}>
              {t('agentEditor.tools.plan.title', { plan: t(`agentEditor.plans.${plan}`) })}
            </h3>
            <dl className={styles.planList}>
              {usageItems.map((u) => (
                <div key={u.key} className={styles.planItem}>
                  <dt>{u.label}</dt>
                  <dd>
                    {u.limit === 0
                      ? t('agentEditor.tools.plan.notIncluded')
                      : u.limit === Infinity
                        ? u.used === null
                          ? t('agentEditor.tools.plan.unlimited')
                          : t('agentEditor.tools.plan.usedUnlimited', { used: u.used })
                        : t('agentEditor.tools.plan.used', { used: u.used ?? '—', limit: u.limit })}
                  </dd>
                </div>
              ))}
            </dl>
            <span className={styles.planSpacer} />
            <Link className={styles.link} href="/dashboard/billing">
              {t('agentEditor.tools.plan.viewPlans')}
            </Link>
          </section>
        </>
      )}

      {toolParam && state === 'ready' && toolParam !== 'new' && toolParam !== 'knowledge' && !editing && (
        <p className={styles.empty} role="alert">
          {t('agentEditor.tools.notFound')}
        </p>
      )}

      {deleteTarget && (
        <InboxDialog
          title={t('agentEditor.tools.deleteDialog.title', { name: deleteTarget.name })}
          onClose={() => setDeleteTarget(null)}
          role="alertdialog"
          describedBy="tool-delete-body"
          footer={
            <>
              <InboxButton onClick={() => setDeleteTarget(null)} data-autofocus>
                {t('common.cancel')}
              </InboxButton>
              <InboxButton variant="danger" icon={Trash2} loading={deleting} onClick={() => void confirmDelete()}>
                {t('agentEditor.tools.deleteDialog.confirm')}
              </InboxButton>
            </>
          }
        >
          <p id="tool-delete-body">{t('agentEditor.tools.deleteDialog.body')}</p>
        </InboxDialog>
      )}
    </div>
  );
}

function listFormat(items: string[], and: string): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} ${and} ${items[items.length - 1]}`;
}
