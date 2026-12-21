'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AlertCircle, Eye, RotateCcw, Rocket } from 'lucide-react';
import { HANDOFF_BUTTON_TEXT_MAX, PARTNER_PROGRAM } from '@gensmart/shared';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useTabTitle } from '@/lib/tab-title';
import ConfigVariablesEditor from '@/components/agents/ConfigVariablesEditor';
import PricingConfigurator from '@/components/agents/PricingConfigurator';
import VariablesEditor from '@/components/agents/VariablesEditor';
import { PromptGenerator } from '@/components/agents/PromptGenerator';
import InboxButton from '../Inbox/InboxButton';
import InboxDialog from '../Inbox/InboxDialog';
import InboxToast, { type ToastData } from '../Inbox/InboxToast';
import { useNow } from '../Inbox/useInboxEnv';
import { useOrgInfo } from '../useOrgInfo';
import { activeChannels } from '../Agents/agentsFormat';
import EditorHeader from './EditorHeader';
import { Notice } from '..';
import DemoResetButton from '../Partners/DemoResetButton';
import { formatOrgDate } from '../Billing/billingFormat';
import ChannelsTab from './channels/ChannelsTab';
import ProactiveTab from './ProactiveTab';
import ToolsTab from './tools/ToolsTab';
import PromptTab from './PromptTab';
import SettingsTab from './SettingsTab';
import TestChat from './TestChat';
import { completeMcpOauth, isMcpOauthReturn, mcpOauthQuery, oauthBelongsToWizard, readMcpOauth } from './tools/mcpOauthReturn';
import VersionsTab, { type AgentVersion } from './VersionsTab';
import {
  agentPlan,
  formFromAgent,
  formSignature,
  handoffErrors as computeHandoffErrors,
  handoffPayload,
  hasHandoffErrors,
  isValidPrivacyUrl,
  mergeVariables,
  readTab,
  savePayload,
  savedIsPublished,
  statusInfo,
  visibleTabs,
  type AgentVariable,
  type EditorAgent,
  type EditorForm,
  type EditorTab,
  type WebConfig,
} from './editorFormat';
import styles from './AgentEditorScreen.module.css';

const TEST_OPEN_KEY = 'gs.agentEditor.testOpen';
const WIDE_QUERY = '(min-width: 1200px)';

function subscribeWide(cb: () => void): () => void {
  const mq = window.matchMedia(WIDE_QUERY);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
}

function readStoredOpen(): boolean {
  try {
    return window.localStorage.getItem(TEST_OPEN_KEY) !== '0';
  } catch {
    return true;
  }
}

function storeOpen(open: boolean): void {
  try {
    window.localStorage.setItem(TEST_OPEN_KEY, open ? '1' : '0');
  } catch {
    // modo privado o almacenamiento lleno: solo no se recuerda
  }
}

type LoadError = 'notFound' | 'network' | null;

/**
 * Editor del agente (web-50): cabecera con estado y versión, pestañas en `?tab=`, el chat de prueba
 * fijo a la derecha (panel en pantallas angostas) y solo lectura para los miembros.
 */
export default function AgentEditorScreen() {
  const agentId = String(useParams()['id'] ?? '');
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { t, language } = useTranslation();
  const { user, isSuspended } = useAuth();
  const org = useOrgInfo();
  const now = useNow(60000);
  const readOnly = !(user?.role === 'owner' || user?.role === 'admin');

  const [agent, setAgent] = useState<EditorAgent | null>(null);
  // web-65: el plan de ESTE agente (el de demo de un socio tiene las funciones de Pro)
  const plan = agentPlan(org?.plan, agent);
  const [loadError, setLoadError] = useState<LoadError>(null);
  const [form, setForm] = useState<EditorForm | null>(null);
  const [baseline, setBaseline] = useState<EditorForm | null>(null);
  const [channels, setChannels] = useState<string[]>([]);
  const [versions, setVersions] = useState<AgentVersion[]>([]);
  const [hasPricing, setHasPricing] = useState(false);
  const [missingConfig, setMissingConfig] = useState(0);
  const [toast, setToast] = useState<ToastData | null>(null);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [rolling, setRolling] = useState(false);
  const [dialog, setDialog] = useState<
    { kind: 'publish' } | { kind: 'blocked'; keys: string[] } | { kind: 'rollback'; version: AgentVersion } | { kind: 'leave'; href: string } | null
  >(null);
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [toolsRefreshKey, setToolsRefreshKey] = useState(0);

  // Título de la pestaña con el nombre guardado (cambia al guardar un nombre nuevo)
  useTabTitle(agent?.name);

  const notify = useCallback(
    (text: string, action?: ToastData['action']) => setToast({ id: Date.now(), text, ...(action ? { action } : {}) }),
    []
  );
  // web-51: el formulario de una herramienta tiene cambios sin guardar (aviso al salir o cambiar de pestaña)
  const [toolDirty, setToolDirty] = useState(false);

  // ── Pestaña en la URL ──────────────────────────────────────────────────────
  const requestedTab = readTab(searchParams.get('tab'));
  const tabs = visibleTabs({ hasPricing });
  const tab: EditorTab = tabs.includes(requestedTab) ? requestedTab : 'prompt';
  const setTab = useCallback(
    (next: EditorTab) => {
      const q = new URLSearchParams(searchParams.toString());
      if (next === 'prompt') q.delete('tab');
      else q.set('tab', next);
      // El formulario de herramienta vive en ?tool= dentro de Herramientas
      if (next !== 'tools') {
        q.delete('tool');
        q.delete('test');
      }
      const s = q.toString();
      const href = s ? `${pathname}?${s}` : pathname;
      if (toolDirty && next !== 'tools') {
        setDialog({ kind: 'leave', href });
        return;
      }
      router.replace(href, { scroll: false });
    },
    [pathname, router, searchParams, toolDirty]
  );

  // ── Chat de prueba: fijo en escritorio, panel en pantallas angostas ───────
  const wide = useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE_QUERY).matches, () => true);
  const [dockOpen, setDockOpen] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false);
  const testInputRef = useRef<HTMLInputElement>(null);
  const testButtonFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const forced = searchParams.get('test') === '1';
    setDockOpen(forced || readStoredOpen());
    if (forced && !window.matchMedia(WIDE_QUERY).matches) setSheetOpen(true);
    // solo al entrar
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const testOpen = wide ? dockOpen : sheetOpen;
  function toggleTest() {
    if (wide) {
      setDockOpen((o) => {
        storeOpen(!o);
        return !o;
      });
      return;
    }
    testButtonFocus.current = document.activeElement as HTMLElement | null;
    setSheetOpen((o) => !o);
  }
  function closeTest() {
    if (wide) {
      setDockOpen(false);
      storeOpen(false);
    } else {
      setSheetOpen(false);
      testButtonFocus.current?.focus();
    }
  }
  useEffect(() => {
    if (!wide && sheetOpen) testInputRef.current?.focus();
  }, [wide, sheetOpen]);

  // ── Carga ──────────────────────────────────────────────────────────────────
  const loadVersions = useCallback(async () => {
    try {
      const data = await api.get<{ versions: AgentVersion[] }>(`/api/agents/${agentId}/versions`);
      setVersions(data.versions);
    } catch {
      // no es crítico: el estado queda sin número de versión
    }
  }, [agentId]);

  const loadAgent = useCallback(async () => {
    setLoadError(null);
    try {
      const data = await api.get<{ agent: EditorAgent }>(`/api/agents/${agentId}`);
      setAgent(data.agent);
      setChannels(data.agent.channels ?? []);
    } catch (err) {
      setLoadError(err instanceof ApiError && (err.status === 404 || err.status === 400 || err.status === 403) ? 'notFound' : 'network');
    }
  }, [agentId]);

  useEffect(() => {
    void loadAgent();
    void loadVersions();
    api
      .get<{ tools: { type: string; name: string; isEnabled: boolean }[] }>(`/api/agents/${agentId}/tools`)
      .then((d) => setHasPricing(d.tools.some((x) => x.type === 'mcp' && x.isEnabled && x.name.toLowerCase().includes('mastershop'))))
      .catch(() => undefined);
    api
      .get<{ schema: { key: string; required: boolean }[]; values: Record<string, unknown> }>(`/api/agents/${agentId}/config-schema`)
      .then((d) => {
        setMissingConfig(d.schema.filter((s) => s.required && (d.values[s.key] === undefined || d.values[s.key] === null || d.values[s.key] === '')).length);
      })
      .catch(() => undefined);
  }, [agentId, loadAgent, loadVersions]);

  // El formulario sale del agente con los valores recortados al plan (cuando ya se sabe el plan)
  const formReadyFor = useRef<string | null>(null);
  useEffect(() => {
    if (!agent || !org) return;
    const key = `${agent.id}:${plan}`;
    if (formReadyFor.current === key) return;
    formReadyFor.current = key;
    const f = formFromAgent(agent, plan);
    setForm(f);
    setBaseline(f);
  }, [agent, org, plan]);

  // ── Resultado del OAuth del MCP (?mcp_oauth=) ─────────────────────────────
  const mcpOauth = readMcpOauth(searchParams);
  const mcpOauthHandledRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isMcpOauthReturn(mcpOauth)) return;
    const handledId = `${mcpOauth.result}:${mcpOauth.ticket ?? mcpOauth.reason ?? ''}`;
    if (mcpOauthHandledRef.current === handledId) return;
    mcpOauthHandledRef.current = handledId;
    // web-53: el OAuth empezó en el asistente «Crear agente» → vuelve a su paso «Conectar tu tienda»
    if (oauthBelongsToWizard(agentId)) {
      router.replace(`/dashboard/agents/new?step=store&agent=${encodeURIComponent(agentId)}&${mcpOauthQuery(mcpOauth)}`);
      return;
    }
    router.replace(`${pathname}?tab=tools`); // el ticket nunca queda en la URL
    void completeMcpOauth(agentId, mcpOauth, t).then(({ text, connected }) => {
      notify(text);
      if (connected) setToolsRefreshKey((k) => k + 1);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- una vez por resultado (el ref lo protege)
  }, [mcpOauth.result, mcpOauth.ticket]);

  // web-53: el asistente «Crear agente» activó el agente y trae aquí (`?published=<versión>`)
  const publishedParam = searchParams.get('published');
  useEffect(() => {
    if (!publishedParam) return;
    notify(t('agentWizard.test.publishedToast'));
    const q = new URLSearchParams(searchParams.toString());
    q.delete('published');
    const rest = q.toString();
    router.replace(rest ? `${pathname}?${rest}` : pathname, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al llegar
  }, [publishedParam]);

  // ── Cambios sin guardar ────────────────────────────────────────────────────
  const dirty = !!form && !!baseline && formSignature(form) !== formSignature(baseline);
  const handoffChanged =
    !!form && !!baseline && JSON.stringify(handoffPayload(form.handoff)) !== JSON.stringify(handoffPayload(baseline.handoff));
  const hErrors = useMemo(
    () => (form ? computeHandoffErrors(form.handoff, HANDOFF_BUTTON_TEXT_MAX) : { contacts: {} }),
    [form]
  );
  const patch = useCallback((p: Partial<EditorForm>) => setForm((f) => (f ? { ...f, ...p } : f)), []);
  // web-53b: los errores del traspaso se ven al salir de cada campo o, todos, después de intentar guardar
  const [handoffAttempted, setHandoffAttempted] = useState(false);

  // ── Guardar y publicar ─────────────────────────────────────────────────────
  const save = useCallback(async (): Promise<boolean> => {
    if (!form || readOnly || isSuspended) return false;
    if (handoffChanged && hasHandoffErrors(hErrors)) {
      notify(t('agentEditor.toasts.handoffInvalid'));
      setHandoffAttempted(true);
      setTab('settings');
      return false;
    }
    // web-70: el enlace a la política de privacidad del aviso de IA tiene que ser una URL válida
    if (!isValidPrivacyUrl(form.webConfig.privacy_url)) {
      notify(t('agentEditor.channels.web.privacyUrlInvalid'));
      setTab('channels');
      return false;
    }
    setSaving(true);
    try {
      const res = await api.put<{ agent: EditorAgent }>(`/api/agents/${agentId}`, savePayload(form, channels, plan, handoffChanged));
      const next = formFromAgent(res.agent, plan);
      setAgent(res.agent);
      setChannels(res.agent.channels ?? []);
      setForm(next);
      setBaseline(next);
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PLAN_LIMIT') notify(t('agents.editor.handoff.planLimit'));
      else notify(err instanceof ApiError && err.status !== 0 ? err.message : t('agentEditor.toasts.saveFailed'));
      return false;
    } finally {
      setSaving(false);
    }
  }, [agentId, channels, form, hErrors, handoffChanged, isSuspended, notify, plan, readOnly, setTab, t]);

  async function handleSave() {
    if (await save()) notify(t('agentEditor.toasts.saved'));
  }

  async function handlePublish() {
    setPublishing(true);
    try {
      if (dirty && !(await save())) return;
      const result = await api.post<{ agent: EditorAgent; version: number }>(`/api/agents/${agentId}/publish`, {});
      setAgent(result.agent);
      setChannels(result.agent.channels ?? []);
      setDialog(null);
      notify(t('agentEditor.toasts.published', { version: result.version }));
      void loadVersions();
    } catch (err) {
      const keys = err instanceof ApiError ? (err.details as { missing_keys?: unknown } | undefined)?.missing_keys : undefined;
      if (err instanceof ApiError && err.code === 'config_variables_required_missing' && Array.isArray(keys)) {
        setDialog({ kind: 'blocked', keys: keys.map(String) });
      } else {
        setDialog(null);
        notify(err instanceof ApiError && err.status !== 0 ? err.message : t('agentEditor.toasts.publishFailed'));
      }
    } finally {
      setPublishing(false);
    }
  }

  async function handleRollback(version: AgentVersion) {
    setRolling(true);
    try {
      // web-50b: volver a una versión publica una nueva (vN+1) con su contenido
      const data = await api.post<{ agent: EditorAgent; version: number }>(`/api/agents/${agentId}/rollback/${version.id}`, {});
      const next = formFromAgent(data.agent, plan);
      setAgent(data.agent);
      setChannels(data.agent.channels ?? []);
      setForm(next);
      setBaseline(next);
      setDialog(null);
      notify(t('agentEditor.toasts.rolledBack', { version: data.version, from: version.version }));
      void loadVersions();
    } catch (err) {
      const keys = err instanceof ApiError ? (err.details as { missing_keys?: unknown } | undefined)?.missing_keys : undefined;
      if (err instanceof ApiError && err.code === 'config_variables_required_missing' && Array.isArray(keys)) {
        setDialog({ kind: 'blocked', keys: keys.map(String) });
        return;
      }
      notify(err instanceof ApiError && err.status !== 0 ? err.message : t('agentEditor.toasts.rollbackFailed'));
    } finally {
      setRolling(false);
    }
  }

  async function toggleChannel(ch: string) {
    const prev = channels;
    const next = prev.includes(ch) ? prev.filter((c) => c !== ch) : [...prev, ch];
    setChannels(next);
    // Se guarda al momento, como antes, sin pasar por Guardar
    try {
      await api.put(`/api/agents/${agentId}`, { channels: next });
    } catch {
      setChannels(prev);
      notify(t('agents.editor.channelFailed'));
    }
  }

  async function handleAvatarFile(file: File) {
    if (file.size > 2 * 1024 * 1024) return notify(t('agents.editor.avatarSizeFailed'));
    if (!file.type.startsWith('image/')) return notify(t('agents.editor.avatarTypeFailed'));
    setUploadingAvatar(true);
    const fd = new FormData();
    fd.append('avatar', file);
    try {
      const data = await api.upload<{ avatarUrl: string }>(`/api/agents/${agentId}/avatar`, fd);
      setAgent((a) => (a ? { ...a, avatarUrl: data.avatarUrl } : a));
      notify(t('agents.editor.avatarUpdated'));
    } catch {
      notify(t('agents.editor.avatarFailed'));
    } finally {
      setUploadingAvatar(false);
    }
  }

  // ── Ctrl/Cmd+S y aviso al salir ────────────────────────────────────────────
  const saveRef = useRef(handleSave);
  saveRef.current = handleSave;
  const canSave = dirty && !readOnly && !isSuspended && !saving;
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (canSave) void saveRef.current();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canSave]);

  const anyDirty = dirty || toolDirty;
  useEffect(() => {
    if (!anyDirty) return;
    function onBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
    }
    function onClick(e: MouseEvent) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const anchor = (e.target as HTMLElement | null)?.closest('a');
      const href = anchor?.getAttribute('href');
      if (!anchor || !href || !href.startsWith('/') || anchor.target === '_blank') return;
      if (href.split('?')[0] === pathname && !toolDirty) return;
      e.preventDefault();
      e.stopPropagation();
      setDialog({ kind: 'leave', href });
    }
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [anyDirty, pathname, toolDirty]);

  // ── Pestañas con flechas ───────────────────────────────────────────────────
  const tabRefs = useRef<Partial<Record<EditorTab, HTMLButtonElement | null>>>({});
  function onTabKey(e: React.KeyboardEvent) {
    const i = tabs.indexOf(tab);
    let next: EditorTab | undefined;
    if (e.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
    else if (e.key === 'ArrowLeft') next = tabs[(i - 1 + tabs.length) % tabs.length];
    else if (e.key === 'Home') next = tabs[0];
    else if (e.key === 'End') next = tabs[tabs.length - 1];
    if (!next) return;
    e.preventDefault();
    setTab(next);
    tabRefs.current[next]?.focus();
  }

  // ── Estados de carga y error ───────────────────────────────────────────────
  if (loadError) {
    return (
      <div className={styles.stateBox} role="alert">
        <AlertCircle size={22} aria-hidden="true" />
        <p>{loadError === 'notFound' ? t('agentEditor.errors.notFound') : t('agentEditor.errors.network')}</p>
        <span className={styles.stateActions}>
          {loadError === 'network' && <InboxButton onClick={() => void loadAgent()}>{t('agentEditor.errors.retry')}</InboxButton>}
          <Link href="/dashboard/agents" className={styles.stateLink}>
            {t('agentEditor.errors.back')}
          </Link>
        </span>
      </div>
    );
  }

  if (!agent || !form || !baseline) {
    return (
      <div className={styles.screen} aria-busy="true">
        <span className="gsSr" role="status">
          {t('agentEditor.loading')}
        </span>
        <div className={styles.skHeader}>
          <span className={`${styles.sk} ${styles.skAvatar}`} />
          <span className={styles.skLines}>
            <span className={`${styles.sk} ${styles.skTitle}`} />
            <span className={`${styles.sk} ${styles.skLine}`} />
          </span>
        </div>
        <div className={styles.skTabs}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <span key={i} className={`${styles.sk} ${styles.skTab}`} />
          ))}
        </div>
        <div className={styles.skBody}>
          <span className={`${styles.sk} ${styles.skLine}`} />
          <span className={`${styles.sk} ${styles.skArea}`} />
        </div>
      </div>
    );
  }

  const status = statusInfo(agent, versions);
  const lastPublishedAt = versions.find((v) => v.version === status.version)?.published_at ?? agent.publishedAt ?? null;
  const panelId = `agent-tab-${tab}`;

  const tabLabel = (id: EditorTab) => t(`agentEditor.tabs.${id}`);
  return (
    <div className={styles.screen}>
      {readOnly && (
        <p className={styles.readOnly} role="note">
          <Eye size={15} aria-hidden="true" />
          {t('agentEditor.readOnly')}
        </p>
      )}

      <EditorHeader
        name={form.name}
        onNameChange={(name) => patch({ name })}
        avatarUrl={agent.avatarUrl ?? null}
        avatarInitials={agent.avatarInitials}
        uploadingAvatar={uploadingAvatar}
        onAvatarFile={(f) => void handleAvatarFile(f)}
        status={status}
        dirty={dirty}
        channels={channels}
        readOnly={readOnly}
        blocked={isSuspended}
        saving={saving}
        publishing={publishing && !dialog}
        testOpen={testOpen}
        onSave={() => void handleSave()}
        onToggleTest={toggleTest}
        onPublish={() => setDialog({ kind: 'publish' })}
        demo={!!agent.partnerDemoOf}
      />

      {/* web-65: el agente de demo del socio (funciones de Pro; "Limpiar datos de la demo" una vez al día) */}
      {agent.partnerDemoOf && (
        <Notice
          kind="info"
          className={styles.demoNotice}
          action={
            !readOnly ? (
              <DemoResetButton
                agentId={agent.id}
                agentName={agent.name}
                resetAt={agent.demoResetAt ?? null}
                formatDate={(iso) => formatOrgDate(iso, org?.timeZone, language)}
                onDone={() => {
                  notify(t('partners.demo.resetDone'));
                  void loadAgent();
                }}
              />
            ) : undefined
          }
        >
          {t('agentEditor.header.demoHint')}
        </Notice>
      )}

      <div className={styles.tabs} role="tablist" aria-label={t('agentEditor.tabs.label')} onKeyDown={onTabKey}>
        {tabs.map((id) => (
          <button
            key={id}
            ref={(el) => {
              tabRefs.current[id] = el;
            }}
            type="button"
            role="tab"
            id={`agent-tabbtn-${id}`}
            aria-selected={tab === id}
            aria-controls={`agent-tab-${id}`}
            tabIndex={tab === id ? 0 : -1}
            className={styles.tab}
            onClick={() => setTab(id)}
          >
            {tabLabel(id)}
            {id === 'configuration' && missingConfig > 0 && (
              <span className={styles.tabBadge} aria-label={t('agentEditor.tabs.missing', { count: missingConfig })}>
                {missingConfig}
              </span>
            )}
          </button>
        ))}
      </div>

      <div className={styles.body}>
        <div className={styles.main} role="tabpanel" id={panelId} aria-labelledby={`agent-tabbtn-${tab}`} tabIndex={0}>
          {tab === 'prompt' && (
            <PromptTab
              value={form.systemPrompt}
              onChange={(systemPrompt) => patch({ systemPrompt })}
              model={form.llmModel}
              savedAt={agent.updatedAt ?? null}
              published={status.version === null ? null : savedIsPublished(agent.updatedAt, lastPublishedAt)}
              now={now}
              readOnly={readOnly}
              onGenerate={() => setGeneratorOpen(true)}
              agentId={agentId}
              onOpenConfiguration={() => setTab('configuration')}
            />
          )}
          {tab === 'configuration' && (
            <ConfigVariablesEditor agentId={agentId} onMissingCountChange={setMissingConfig} onError={notify} readOnly={readOnly} />
          )}
          {tab === 'variables' && (
            <VariablesEditor variables={form.variables} onChange={(variables) => patch({ variables })} readOnly={readOnly} />
          )}
          {tab === 'tools' && (
            <ToolsTab
              agentId={agentId}
              agentName={agent.name}
              plan={plan}
              readOnly={readOnly || isSuspended}
              refreshKey={toolsRefreshKey}
              notify={notify}
              onDirtyChange={setToolDirty}
            />
          )}
          {tab === 'settings' && (
            <SettingsTab agentId={agentId} value={form} onChange={patch} plan={plan} handoffErrors={hErrors} showHandoffErrors={handoffAttempted} readOnly={readOnly} />
          )}
          {tab === 'channels' && (
            <ChannelsTab
              agentId={agentId}
              readOnly={readOnly || isSuspended}
              channels={channels}
              onToggle={(ch) => void toggleChannel(ch)}
              onChannelsChange={setChannels}
              webConfig={form.webConfig}
              onWebConfigChange={(webConfig: WebConfig) => patch({ webConfig })}
              notify={notify}
              poweredByLocked={!!agent?.partnerDemoOf && PARTNER_PROGRAM.demoAgent.poweredByLocked}
              aiNoticeLocked={!!agent?.partnerDemoOf && PARTNER_PROGRAM.demoAgent.aiNoticeLocked}
              autoInstalled={!!agent?.tiendanubeWidget}
            />
          )}
          {tab === 'proactive' && <ProactiveTab agentId={agentId} readOnly={readOnly} notify={notify} />}
          {tab === 'pricing' && <PricingConfigurator agentId={agentId} readOnly={readOnly} />}
          {tab === 'versions' && (
            <VersionsTab
              versions={versions}
              publishedWithoutVersions={agent.status === 'active'}
              timeZone={org?.timeZone}
              now={now}
              readOnly={readOnly}
              onRollback={(version) => setDialog({ kind: 'rollback', version })}
            />
          )}
        </div>

        {/* Una sola instancia: al plegar o pasar a panel no se pierde la conversación de prueba */}
        <aside
          className={wide ? styles.dock : styles.sheet}
          hidden={!testOpen}
          aria-label={t('agentEditor.test.region')}
          {...(!wide ? { role: 'dialog', 'aria-modal': true } : {})}
          onKeyDown={(e) => {
            if (!wide && e.key === 'Escape') {
              e.stopPropagation();
              closeTest();
            }
          }}
        >
          <TestChat
            agentId={agentId}
            systemPrompt={form.systemPrompt}
            draft={{
              llmProvider: form.llmProvider,
              llmModel: form.llmModel,
              temperature: form.temperature,
              maxTokens: form.maxTokens,
              contextWindowMessages: form.contextWindow,
              variables: form.variables,
            }}
            mode={wide ? 'docked' : 'sheet'} onClose={closeTest} inputRef={testInputRef} />
        </aside>
        {!wide && sheetOpen && <div className={styles.sheetScrim} onClick={closeTest} aria-hidden="true" />}
      </div>

      {dialog?.kind === 'publish' && (
        <InboxDialog
          title={t('agentEditor.publish.title')}
          onClose={() => setDialog(null)}
          footer={
            <>
              <InboxButton onClick={() => setDialog(null)}>{t('common.cancel')}</InboxButton>
              <InboxButton variant="primary" icon={Rocket} loading={publishing} onClick={() => void handlePublish()} data-autofocus>
                {t('agentEditor.publish.confirm')}
              </InboxButton>
            </>
          }
        >
          <p>{t('agentEditor.publish.body', { version: (status.version ?? 0) + 1 })}</p>
          <p className={styles.dialogNote}>
            {channels.length > 0 ? t('agentEditor.publish.channels', { channels: channelList(channels, t, language) }) : t('agentEditor.publish.noChannels')}
          </p>
          {dirty && <p className={styles.dialogNote}>{t('agentEditor.publish.savesFirst')}</p>}
        </InboxDialog>
      )}

      {dialog?.kind === 'blocked' && (
        <InboxDialog
          title={t('agentEditor.blocked.title')}
          onClose={() => setDialog(null)}
          footer={
            <>
              <InboxButton onClick={() => setDialog(null)}>{t('common.cancel')}</InboxButton>
              <InboxButton
                variant="primary"
                data-autofocus
                onClick={() => {
                  setDialog(null);
                  setTab('configuration');
                }}
              >
                {t('agentEditor.blocked.goToTab')}
              </InboxButton>
            </>
          }
        >
          <p>{t('agentEditor.blocked.body')}</p>
          <ul className={styles.keyList}>
            {dialog.keys.map((k) => (
              <li key={k}>
                <code>{k}</code>
              </li>
            ))}
          </ul>
        </InboxDialog>
      )}

      {dialog?.kind === 'rollback' && (
        <InboxDialog
          title={t('agentEditor.rollback.title', { version: dialog.version.version })}
          onClose={() => setDialog(null)}
          role="alertdialog"
          describedBy="rollback-body"
          footer={
            <>
              <InboxButton onClick={() => setDialog(null)} data-autofocus>
                {t('common.cancel')}
              </InboxButton>
              <InboxButton variant="primary" icon={RotateCcw} loading={rolling} onClick={() => void handleRollback(dialog.version)}>
                {t('agentEditor.versions.rollback')}
              </InboxButton>
            </>
          }
        >
          <p id="rollback-body">
            {t('agentEditor.rollback.body', { next: (status.version ?? 0) + 1, version: dialog.version.version })}
          </p>
          {dirty && <p className={styles.dialogNote}>{t('agentEditor.rollback.discards')}</p>}
        </InboxDialog>
      )}

      {dialog?.kind === 'leave' && (
        <InboxDialog
          title={t('agentEditor.leave.title')}
          onClose={() => setDialog(null)}
          role="alertdialog"
          describedBy="leave-body"
          footer={
            <>
              <InboxButton onClick={() => setDialog(null)}>{t('common.cancel')}</InboxButton>
              <InboxButton
                onClick={() => {
                  const href = dialog.href;
                  setBaseline(form);
                  setToolDirty(false);
                  setDialog(null);
                  router.push(href);
                }}
              >
                {t('agentEditor.leave.discard')}
              </InboxButton>
              {!readOnly && dirty && !toolDirty && (
                <InboxButton
                  variant="primary"
                  loading={saving}
                  data-autofocus
                  onClick={async () => {
                    const href = dialog.href;
                    if (await save()) {
                      setDialog(null);
                      router.push(href);
                    }
                  }}
                >
                  {t('agentEditor.leave.save')}
                </InboxButton>
              )}
            </>
          }
        >
          <p id="leave-body">{toolDirty ? t('agentEditor.tools.form.leaveBody') : t('agentEditor.leave.body')}</p>
        </InboxDialog>
      )}

      <PromptGenerator
        isOpen={generatorOpen}
        onClose={() => setGeneratorOpen(false)}
        currentPrompt={form.systemPrompt}
        onApply={({ prompt, variables }) => {
          const p: Partial<EditorForm> = {};
          if (prompt) p.systemPrompt = prompt;
          if (variables.length > 0) {
            const mapped: AgentVariable[] = variables.map((v) => ({
              name: v.name,
              type: (['string', 'enum', 'number', 'boolean'].includes(v.type) ? v.type : 'string') as AgentVariable['type'],
              required: v.required ?? false,
              description: v.description ?? '',
              ...(v.options ? { options: v.options } : {}),
            }));
            p.variables = mergeVariables(form.variables, mapped);
          }
          patch(p);
        }}
      />

      <InboxToast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

function channelList(channels: string[], t: (k: string) => string, language: string): string {
  const names = activeChannels(channels).map((c) => t(`myAgents.channels.${c}`));
  return new Intl.ListFormat(language === 'es' ? 'es' : 'en', { type: 'conjunction' }).format(names);
}
