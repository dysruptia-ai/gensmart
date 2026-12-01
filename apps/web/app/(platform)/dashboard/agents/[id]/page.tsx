'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter, useParams, usePathname, useSearchParams } from 'next/navigation';
import {
  Globe, Save, Upload, Check, RotateCcw, AlertCircle, Rocket, Play, Camera, SendHorizonal, Trash2, Wrench, Eye, FileText, Mail,
} from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { PLAN_LIMITS, type HandoffConfig } from '@gensmart/shared';
import Button from '@/components/ui/Button';
import Avatar from '@/components/ui/Avatar';
import Badge from '@/components/ui/Badge';
import Tabs from '@/components/ui/Tabs';
import Spinner from '@/components/ui/Spinner';
import Input from '@/components/ui/Input';
import Toggle from '@/components/ui/Toggle';
import { useToast } from '@/components/ui/Toast';
import Modal from '@/components/ui/Modal';
import VariablesEditor from '@/components/agents/VariablesEditor';
import ToolConfigurator from '@/components/agents/ToolConfigurator';
import { PromptGenerator } from '@/components/agents/PromptGenerator';
import WidgetCustomizer from '@/components/agents/WidgetCustomizer/WidgetCustomizer';
import WhatsAppConfig from '@/components/agents/WhatsAppConfig/WhatsAppConfig';
import MessengerConfig from '@/components/agents/MessengerConfig/MessengerConfig';
import InstagramConfig from '@/components/agents/InstagramConfig/InstagramConfig';
import TelegramConfig from '@/components/agents/TelegramConfig/TelegramConfig';
import EmailConfig from '@/components/agents/EmailConfig/EmailConfig';
import { FaWhatsapp, FaFacebookMessenger, FaInstagram, FaTelegram, FaTiktok } from 'react-icons/fa6';
import HandoffConfigurator from '@/components/agents/HandoffConfigurator/HandoffConfigurator';
import ConfigVariablesEditor from '@/components/agents/ConfigVariablesEditor';
import PricingConfigurator from '@/components/agents/PricingConfigurator';
import { useTranslation } from '@/hooks/useTranslation';
import { formatDate } from '@/lib/formatters';
import styles from './editor.module.css';

type PlanKey = keyof typeof PLAN_LIMITS;

interface AgentVariable {
  name: string;
  type: 'string' | 'enum' | 'number' | 'boolean';
  required: boolean;
  description: string;
  options?: string[];
}

interface AgentVersion {
  id: string;
  version: number;
  published_at: string;
  publisher_name?: string | null;
}

interface WebConfig {
  primary_color: string;
  welcome_message: string;
  bubble_text: string;
  position: 'bottom-right' | 'bottom-left';
}

interface Agent {
  id: string;
  name: string;
  description?: string | null;
  avatarUrl?: string | null;
  avatarInitials?: string;
  systemPrompt: string;
  llmProvider: string;
  llmModel: string;
  temperature: number;
  maxTokens: number;
  contextWindowMessages: number;
  status: 'draft' | 'active' | 'paused';
  channels: string[];
  messageBufferSeconds: number;
  variables: AgentVariable[];
  webConfig?: WebConfig | null;
  handoffConfig?: HandoffConfig;
  publishedAt?: string | null;
}

interface PreviewMedia {
  type: string;
  url: string;
  caption?: string;
  valid: boolean;
  error?: string;
}

interface PreviewMessage {
  role: 'user' | 'assistant';
  content: string;
  metadata?: {
    tokensUsed?: number;
    latencyMs?: number;
    toolsCalled?: string[];
    capturedVariables?: Record<string, string>;
    previewMedia?: PreviewMedia[];
    model?: string;
  };
}

const ALL_MODELS: { provider: string; value: string; label: string }[] = [
  { provider: 'openai', value: 'gpt-4o-mini', label: 'GPT-4o Mini' },
  { provider: 'openai', value: 'gpt-4o', label: 'GPT-4o' },
  { provider: 'anthropic', value: 'claude-haiku-4-5-20251001', label: 'Claude Haiku' },
  { provider: 'anthropic', value: 'claude-sonnet-5', label: 'Claude Sonnet 5' },
  { provider: 'openrouter', value: 'z-ai/glm-4.6', label: 'GLM-4.6' },
  { provider: 'openrouter', value: 'deepseek/deepseek-v3.2', label: 'DeepSeek V3.2' },
];

const LLM_PROVIDERS = [
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'openrouter', label: 'OpenRouter' },
];

const STATUS_VARIANT: Record<string, 'success' | 'warning' | 'neutral'> = {
  active: 'success',
  paused: 'warning',
  draft: 'neutral',
};

export default function AgentEditorPage() {
  const routeParams = useParams();
  const agentId = routeParams['id'] as string;

  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { success, error: toastError } = useToast();
  const { t, language } = useTranslation();
  const { isSuspended } = useAuth();
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const previewBottomRef = useRef<HTMLDivElement>(null);
  const previewInputRef = useRef<HTMLInputElement>(null);

  const [agent, setAgent] = useState<Agent | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [showPublishModal, setShowPublishModal] = useState(false);
  const [versions, setVersions] = useState<AgentVersion[]>([]);
  const [rollbackTarget, setRollbackTarget] = useState<AgentVersion | null>(null);
  const [rolling, setRolling] = useState(false);
  const [showPromptGen, setShowPromptGen] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  // web-45: "Reconectar" de la Bandeja abre ?tab=channels; web-49: Conocimiento abre ?tab=tools
  const [activeTab, setActiveTab] = useState(() => {
    const tab = searchParams.get('tab');
    return tab === 'channels' || tab === 'tools' ? tab : 'prompt';
  });
  const [pendingUrl, setPendingUrl] = useState<string | null>(null);
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  // Day 21: config variables — pending counter for the tab badge + missing-keys
  // modal shown when publish is blocked.
  const [missingConfigCount, setMissingConfigCount] = useState(0);
  const [publishBlockedKeys, setPublishBlockedKeys] = useState<string[] | null>(null);

  // Plan state
  const [orgPlan, setOrgPlan] = useState<PlanKey>('solo');
  const [orgPlanLoaded, setOrgPlanLoaded] = useState(false);

  // Preview state — previewPending counts concurrent in-flight requests
  // web-49: "Probar" de Mis agentes abre el editor con ?test=1 (web-50 lo cambia por el panel fijo)
  const [showPreview, setShowPreview] = useState(() => searchParams.get('test') === '1');
  const [previewMessages, setPreviewMessages] = useState<PreviewMessage[]>([]);
  const [previewInput, setPreviewInput] = useState('');
  const [previewPending, setPreviewPending] = useState(0);

  // Avatar state
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  // Local editable fields
  const [name, setName] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [variables, setVariables] = useState<AgentVariable[]>([]);
  const [llmProvider, setLlmProvider] = useState('openai');
  const [llmModel, setLlmModel] = useState('gpt-4o-mini');
  const [temperature, setTemperature] = useState(0.7);
  const [maxTokens, setMaxTokens] = useState(512);
  const [contextWindow, setContextWindow] = useState(10);
  const [bufferSeconds, setBufferSeconds] = useState(5);
  const [channels, setChannels] = useState<string[]>([]);
  const [webConfig, setWebConfig] = useState<WebConfig>({
    primary_color: '#25D366',
    welcome_message: 'Hello! How can I help you?',
    bubble_text: 'Chat with us',
    position: 'bottom-right',
  });

  const planLimits = PLAN_LIMITS[orgPlan];

  const loadAgent = useCallback(async () => {
    try {
      const data = await api.get<{ agent: Agent }>(`/api/agents/${agentId}`);
      const a = data.agent;
      setAgent(a);
      setName(a.name);
      setSystemPrompt(a.systemPrompt);
      setVariables(a.variables ?? []);
      setLlmProvider(a.llmProvider);
      setLlmModel(a.llmModel);
      setTemperature(a.temperature);
      setMaxTokens(a.maxTokens);
      setContextWindow(a.contextWindowMessages);
      setBufferSeconds(a.messageBufferSeconds);
      setChannels(a.channels ?? []);
      setAvatarUrl(a.avatarUrl ?? null);
      if (a.webConfig) {
        setWebConfig({
          primary_color: a.webConfig.primary_color ?? '#25D366',
          welcome_message: a.webConfig.welcome_message ?? 'Hello! How can I help you?',
          bubble_text: a.webConfig.bubble_text ?? 'Chat with us',
          position: (a.webConfig.position as 'bottom-right' | 'bottom-left') ?? 'bottom-right',
        });
      }
    } catch {
      toastError(t('agents.editor.loadFailed'));
      router.push('/dashboard/agents');
    } finally {
      setLoading(false);
    }
  }, [agentId, toastError, router]);

  // Result of the MCP OAuth flow. The public callback redirects here with:
  //   ?mcp_oauth=pending&ticket=...  → we finish the connection with the AUTHENTICATED POST /oauth/complete
  //   ?mcp_oauth=error&reason=...    → error toast
  // The ref guards against the double effect of React strict mode (the ticket is single use).
  const mcpOauthResult = searchParams.get('mcp_oauth');
  const mcpOauthProvider = searchParams.get('provider');
  const mcpOauthReason = searchParams.get('reason');
  const mcpOauthTicket = searchParams.get('ticket');
  const mcpOauthHandledRef = useRef<string | null>(null);
  const [toolsRefreshKey, setToolsRefreshKey] = useState(0);
  useEffect(() => {
    if (mcpOauthResult !== 'pending' && mcpOauthResult !== 'error') return;
    const handledId = `${mcpOauthResult}:${mcpOauthTicket ?? mcpOauthReason ?? ''}`;
    if (mcpOauthHandledRef.current === handledId) return;
    mcpOauthHandledRef.current = handledId;

    const providerId = mcpOauthProvider ?? '';
    const validProvider = /^[a-z0-9_-]{1,50}$/.test(providerId);
    // Never echo arbitrary URL text in a toast: unknown/invalid providers get a generic name.
    const name = providerId === 'dropi'
      ? 'Dropi'
      : validProvider
        ? providerId
        : t('agents.tools.mcp.provider.mcpOauthGenericProvider');
    router.replace(pathname); // never keep the ticket in the URL

    if (mcpOauthResult === 'error') {
      const key = mcpOauthReason === 'access_denied'
        ? 'mcpOauthToastDenied'
        : mcpOauthReason === 'session_expired'
          ? 'mcpOauthToastExpired'
          : 'mcpOauthToastError';
      toastError(t(`agents.tools.mcp.provider.${key}`, { name }));
      return;
    }
    if (!mcpOauthTicket || !validProvider) {
      toastError(t('agents.tools.mcp.provider.mcpOauthToastError', { name }));
      return;
    }
    void (async () => {
      try {
        await api.post(`/api/agents/${agentId}/tools/mcp/${providerId}/oauth/complete`, { ticket: mcpOauthTicket });
        success(t('agents.tools.mcp.provider.mcpOauthToastConnected', { name }));
        setToolsRefreshKey((k) => k + 1); // remount ToolConfigurator so the new connection appears
      } catch (err) {
        const code = err instanceof ApiError ? err.code : undefined;
        toastError(t(`agents.tools.mcp.provider.${code === 'CONNECT_SESSION_EXPIRED' ? 'mcpOauthToastExpired' : 'mcpOauthToastError'}`, { name }));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once per OAuth result (guarded by ref)
  }, [mcpOauthResult, mcpOauthTicket]);

  const loadVersions = useCallback(async () => {
    try {
      const data = await api.get<{ versions: AgentVersion[] }>(`/api/agents/${agentId}/versions`);
      setVersions(data.versions);
    } catch {
      // non-critical
    }
  }, [agentId]);

  const [hasMastershopTool, setHasMastershopTool] = useState(false);
  const loadTools = useCallback(async () => {
    try {
      const data = await api.get<{ tools: { type: string; name: string; isEnabled: boolean }[] }>(
        `/api/agents/${agentId}/tools`
      );
      setHasMastershopTool(
        data.tools.some((t) => t.type === 'mcp' && t.isEnabled && t.name.toLowerCase().includes('mastershop'))
      );
    } catch {
      // non-critical — pricing tab just stays hidden
    }
  }, [agentId]);

  const loadOrgPlan = useCallback(async () => {
    try {
      const data = await api.get<{ plan: string }>('/api/organization');
      const plan = data.plan as PlanKey;
      setOrgPlan(plan);
      // Clamp current values to plan limits after loading plan
      const limits = PLAN_LIMITS[plan];
      if (limits) {
        setMaxTokens((prev) => Math.min(prev, limits.maxTokensPerResponse));
        setContextWindow((prev) => Math.min(prev, limits.contextWindowMessages));
      }
    } catch {
      // non-critical — default to free
    } finally {
      setOrgPlanLoaded(true);
    }
  }, []);

  const handleWidgetChange = useCallback((cfg: WebConfig) => {
    setWebConfig(cfg);
    setIsDirty(true);
  }, []);

  useEffect(() => { loadAgent(); loadVersions(); loadOrgPlan(); loadTools(); }, [loadAgent, loadVersions, loadOrgPlan, loadTools]);

  // Scroll preview to bottom when new messages arrive
  useEffect(() => {
    previewBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [previewMessages]);

  // Warn before closing tab/browser with unsaved changes
  useEffect(() => {
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      if (isDirty) {
        e.preventDefault();
      }
    }
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  // Intercept internal navigation when dirty
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      const anchor = (e.target as HTMLElement).closest('a');
      if (!anchor) return;
      const href = anchor.getAttribute('href');
      if (!href || !href.startsWith('/')) return;
      if (href === pathname) return;
      if (!isDirty) return;
      e.preventDefault();
      e.stopPropagation();
      setPendingUrl(href);
      setShowLeaveModal(true);
    }
    document.addEventListener('click', handleClick, true);
    return () => document.removeEventListener('click', handleClick, true);
  }, [isDirty, pathname]);

  async function handleSave() {
    setSaving(true);
    try {
      const updated = await api.put<{ agent: Agent }>(`/api/agents/${agentId}`, {
        name,
        systemPrompt,
        variables,
        llmProvider,
        llmModel,
        temperature,
        maxTokens: Math.min(maxTokens, planLimits.maxTokensPerResponse),
        contextWindowMessages: Math.min(contextWindow, planLimits.contextWindowMessages),
        messageBufferSeconds: bufferSeconds,
        channels,
        webConfig,
      });
      setAgent(updated.agent);
      setChannels(updated.agent.channels ?? []);
      setIsDirty(false);
      // Sync webConfig state back (in case backend normalized values)
      if (updated.agent.webConfig) {
        setWebConfig({
          primary_color: updated.agent.webConfig.primary_color ?? '#25D366',
          welcome_message: updated.agent.webConfig.welcome_message ?? 'Hello! How can I help you?',
          bubble_text: updated.agent.webConfig.bubble_text ?? 'Chat with us',
          position: (updated.agent.webConfig.position as 'bottom-right' | 'bottom-left') ?? 'bottom-right',
        });
      }
      success(t('agents.editor.saved'));
    } catch (err) {
      toastError(err instanceof ApiError ? err.message : t('agents.editor.saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  async function handlePublish() {
    setPublishing(true);
    try {
      await api.put<{ agent: Agent }>(`/api/agents/${agentId}`, {
        name, systemPrompt, variables, llmProvider, llmModel,
        temperature, maxTokens: Math.min(maxTokens, planLimits.maxTokensPerResponse),
        contextWindowMessages: Math.min(contextWindow, planLimits.contextWindowMessages),
        messageBufferSeconds: bufferSeconds, channels, webConfig,
      });
      const result = await api.post<{ agent: Agent; version: number }>(
        `/api/agents/${agentId}/publish`,
        {}
      );
      setAgent(result.agent);
      setChannels(result.agent.channels ?? []);
      setIsDirty(false);
      setShowPublishModal(false);
      success(t('agents.editor.published', { version: String(result.version) }), t('agents.editor.publishedLive'));
      loadVersions();
    } catch (err) {
      // Day 21: publish blocked when required config variables are empty —
      // intercept and route the user to the Configuration tab instead of
      // a generic error toast.
      if (
        err instanceof ApiError &&
        err.code === 'config_variables_required_missing' &&
        err.details &&
        Array.isArray((err.details as { missing_keys?: unknown }).missing_keys)
      ) {
        setShowPublishModal(false);
        setPublishBlockedKeys(
          ((err.details as { missing_keys: string[] }).missing_keys) ?? [],
        );
      } else {
        toastError(err instanceof ApiError ? err.message : t('agents.editor.publishFailed'));
      }
    } finally {
      setPublishing(false);
    }
  }

  async function handleRollback(version: AgentVersion) {
    setRolling(true);
    try {
      const data = await api.post<{ agent: Agent }>(
        `/api/agents/${agentId}/rollback/${version.id}`,
        {}
      );
      const a = data.agent;
      setAgent(a);
      setSystemPrompt(a.systemPrompt);
      setVariables(a.variables ?? []);
      setLlmProvider(a.llmProvider);
      setLlmModel(a.llmModel);
      setTemperature(a.temperature);
      setMaxTokens(a.maxTokens);
      setContextWindow(a.contextWindowMessages);
      setIsDirty(false);
      setRollbackTarget(null);
      success(t('agents.editor.rolledBack', { version: String(version.version) }));
    } catch (err) {
      toastError(err instanceof ApiError ? err.message : t('agents.editor.rollbackFailed'));
    } finally {
      setRolling(false);
    }
  }

  async function toggleChannel(ch: string) {
    const newChannels = channels.includes(ch)
      ? channels.filter((c) => c !== ch)
      : [...channels, ch];

    setChannels(newChannels);
    setAgent((prev) =>
      prev ? { ...prev, channels: newChannels } : prev
    );

    // Auto-save channels immediately so the toggle persists without requiring Save
    try {
      await api.put(`/api/agents/${agentId}`, { channels: newChannels });
    } catch {
      // Revert on error
      setChannels(channels);
      setAgent((prev) => prev ? { ...prev, channels } : prev);
      toastError(t('agents.editor.channelFailed'));
    }
  }

  // Avatar upload
  async function handleAvatarChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toastError(t('agents.editor.avatarSizeFailed'));
      return;
    }
    if (!file.type.startsWith('image/')) {
      toastError(t('agents.editor.avatarTypeFailed'));
      return;
    }
    setUploadingAvatar(true);
    const formData = new FormData();
    formData.append('avatar', file);
    try {
      const data = await api.upload<{ avatarUrl: string }>(
        `/api/agents/${agentId}/avatar`,
        formData
      );
      setAvatarUrl(data.avatarUrl);
      setAgent((prev) => prev ? { ...prev, avatarUrl: data.avatarUrl } : null);
      success(t('agents.editor.avatarUpdated'));
    } catch {
      toastError(t('agents.editor.avatarFailed'));
    } finally {
      setUploadingAvatar(false);
      // Reset input so the same file can be selected again
      if (avatarInputRef.current) avatarInputRef.current.value = '';
    }
  }

  // Preview — fire-and-forget: input is never blocked while AI responds
  function handlePreviewSend() {
    const msg = previewInput.trim();
    if (!msg) return;

    // 1. Add user message and clear input immediately
    setPreviewMessages((prev) => [...prev, { role: 'user', content: msg }]);
    setPreviewInput('');
    previewInputRef.current?.focus();

    // 2. Increment pending counter (shows typing indicator)
    setPreviewPending((n) => n + 1);

    // 3. Fire API call — does NOT block the input
    api.post<{
      message: string;
      intermediateMessages?: string[];
      metadata?: {
        tokensUsed?: number;
        latencyMs?: number;
        toolsCalled?: string[];
        capturedVariables?: Record<string, string>;
        previewMedia?: PreviewMedia[];
        model?: string;
      };
    }>(`/api/agents/${agentId}/preview`, { message: msg, systemPrompt })
      .then((data) => {
        setPreviewMessages((prev) => [
          ...prev,
          // Text the agent wrote before running its tools (arrives first, like in WhatsApp).
          ...(data.intermediateMessages ?? []).map((text) => ({ role: 'assistant' as const, content: text })),
          { role: 'assistant', content: data.message, metadata: data.metadata },
        ]);
      })
      .catch((err) => {
        const errMsg = err instanceof ApiError ? err.message : 'Error generating response';
        setPreviewMessages((prev) => [...prev, { role: 'assistant', content: `Error: ${errMsg}` }]);
      })
      .finally(() => {
        setPreviewPending((n) => n - 1);
      });
  }

  async function handlePreviewReset() {
    setPreviewMessages([]);
    try {
      await api.post(`/api/agents/${agentId}/preview/reset`);
    } catch {
      // ignore
    }
  }

  // Merge variables deduplicating by name (BUG-029)
  function mergeVariables(existing: AgentVariable[], newVars: AgentVariable[]): AgentVariable[] {
    const merged = [...existing];
    for (const newVar of newVars) {
      const idx = merged.findIndex((v) => v.name === newVar.name);
      if (idx >= 0) {
        merged[idx] = { ...merged[idx], ...newVar };
      } else {
        merged.push(newVar);
      }
    }
    return merged;
  }

  // Computed: models filtered by plan
  const allowedModels = (planLimits.allowedModels as readonly string[]);
  const filteredModels = ALL_MODELS.filter(
    (m) => m.provider === llmProvider && allowedModels.includes(m.value)
  );
  const modelWarning =
    llmModel && !allowedModels.includes(llmModel)
      ? t('agents.editor.settings.noModels')
      : null;

  const configTabLabel =
    missingConfigCount > 0
      ? `${t('agents.editor.tabs.configuration')} (${missingConfigCount})`
      : t('agents.editor.tabs.configuration');
  const EDITOR_TABS = [
    { id: 'prompt', label: t('agents.editor.tabs.prompt') },
    { id: 'configuration', label: configTabLabel },
    { id: 'variables', label: t('agents.editor.tabs.capturedVariables') },
    { id: 'tools', label: t('agents.editor.tabs.tools') },
    ...(hasMastershopTool ? [{ id: 'pricing', label: t('agents.editor.tabs.pricing') }] : []),
    { id: 'settings', label: t('agents.editor.tabs.settings') },
    { id: 'channels', label: t('agents.editor.tabs.channels') },
    { id: 'versions', label: t('agents.editor.tabs.versions') },
  ];

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', padding: '4rem' }}>
        <Spinner size="lg" />
      </div>
    );
  }

  if (!agent) return null;

  return (
    <div className={styles.page}>
      {isDirty && (
        <div className={styles.unsavedBanner}>
          <AlertCircle size={14} /> {t('agents.editor.unsavedChanges')}
        </div>
      )}

      {/* Hidden avatar file input */}
      <input
        ref={avatarInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        style={{ display: 'none' }}
        onChange={handleAvatarChange}
      />

      {/* Header */}
      <div className={styles.editorHeader}>
        <div
          className={styles.agentAvatarWrapper}
          onClick={() => !uploadingAvatar && avatarInputRef.current?.click()}
          title="Click to change avatar"
          role="button"
          tabIndex={0}
          onKeyDown={(e) => e.key === 'Enter' && avatarInputRef.current?.click()}
          aria-label="Change agent avatar"
        >
          <Avatar name={agent.avatarInitials ?? agent.name} size="md" src={avatarUrl ?? undefined} />
          <div className={styles.avatarOverlay}>
            {uploadingAvatar ? <Spinner size="sm" /> : <Camera size={14} />}
          </div>
        </div>
        <div className={styles.agentMeta}>
          <input
            className={styles.agentNameInput}
            value={name}
            onChange={(e) => { setName(e.target.value); setIsDirty(true); }}
            placeholder="Agent name"
            aria-label="Agent name"
          />
        </div>
        <Badge variant={STATUS_VARIANT[agent.status] ?? 'neutral'} size="sm">
          {t(`agents.editor.status.${agent.status}`)}
        </Badge>
        <div className={styles.headerActions}>
          <Button variant="secondary" size="sm" icon={Save} onClick={handleSave} loading={saving} disabled={isSuspended}>
            {t('agents.editor.save')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon={Play}
            onClick={() => { setPreviewMessages([]); setShowPreview(true); }}
           
          >
            {t('agents.editor.preview')}
          </Button>
          <Button size="sm" icon={Rocket} onClick={() => setShowPublishModal(true)} disabled={isSuspended}>
            {t('agents.editor.publish')}
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <Tabs tabs={EDITOR_TABS} activeTab={activeTab} onChange={setActiveTab}>
        {activeTab === 'prompt' && (
          <div className={styles.tabContent}>
            <div className={styles.promptSection}>
              <div className={styles.promptToolbar}>
                <span className={styles.promptLabel}>{t('agents.editor.prompt.label')}</span>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={Upload}
                  onClick={() => setShowPromptGen(true)}
                >
                  {t('agents.editor.prompt.generate')}
                </Button>
              </div>
              <textarea
                className={styles.promptTextarea}
                value={systemPrompt}
                onChange={(e) => { setSystemPrompt(e.target.value); setIsDirty(true); }}
                placeholder={t('agents.editor.prompt.placeholder')}
                spellCheck={false}
              />
              <div className={styles.promptMeta}>
                {t('agents.editor.prompt.characters', { count: String(systemPrompt.length) })}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'configuration' && (
          <div className={styles.tabContent}>
            <ConfigVariablesEditor
              agentId={agentId}
              onMissingCountChange={setMissingConfigCount}
            />
          </div>
        )}

        {activeTab === 'variables' && (
          <div className={styles.tabContent}>
            <VariablesEditor
              variables={variables}
              onChange={(v) => { setVariables(v); setIsDirty(true); }}
            />
          </div>
        )}

        {activeTab === 'tools' && (
          <div className={styles.tabContent}>
            {!orgPlanLoaded ? (
              <div style={{ display: 'flex', justifyContent: 'center', padding: '2rem' }}>
                <Spinner />
              </div>
            ) : (
              <ToolConfigurator key={toolsRefreshKey} agentId={agentId} orgPlan={orgPlan} orgPlanLoaded={orgPlanLoaded} />
            )}
          </div>
        )}

        {activeTab === 'pricing' && hasMastershopTool && (
          <div className={styles.tabContent}>
            <PricingConfigurator agentId={agentId} />
          </div>
        )}

        {activeTab === 'settings' && (
          <div className={styles.tabContent}>
            <div className={styles.settingsGrid}>
              <div className={styles.settingsSection}>
                <div className={styles.settingsSectionTitle}>{t('agents.editor.settings.llmConfig')}</div>

                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel}>{t('agents.editor.settings.provider')}</label>
                  <select
                    className={styles.select}
                    value={llmProvider}
                    onChange={(e) => {
                      const p = e.target.value;
                      setLlmProvider(p);
                      // Pick first allowed model for this provider
                      const firstAllowed = ALL_MODELS.find(
                        (m) => m.provider === p && allowedModels.includes(m.value)
                      );
                      setLlmModel(firstAllowed?.value ?? (p === 'anthropic' ? 'claude-haiku-4-5-20251001' : p === 'openrouter' ? 'z-ai/glm-4.6' : 'gpt-4o-mini'));
                      setIsDirty(true);
                    }}
                  >
                    {LLM_PROVIDERS.map((p) => (
                      <option key={p.value} value={p.value}>{p.label}</option>
                    ))}
                  </select>
                </div>

                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel}>{t('agents.editor.settings.model')}</label>
                  {modelWarning && (
                    <div className={styles.planWarning}>
                      <AlertCircle size={12} />
                      {modelWarning}
                    </div>
                  )}
                  <select
                    className={styles.select}
                    value={allowedModels.includes(llmModel) ? llmModel : (filteredModels[0]?.value ?? '')}
                    onChange={(e) => { setLlmModel(e.target.value); setIsDirty(true); }}
                  >
                    {filteredModels.length > 0 ? (
                      filteredModels.map((m) => (
                        <option key={m.value} value={m.value}>{m.label}</option>
                      ))
                    ) : (
                      <option value="" disabled>{t('agents.editor.settings.noModels')}</option>
                    )}
                  </select>
                  {filteredModels.length === 0 && (
                    <span className={styles.fieldHint} style={{ color: 'var(--color-danger)' }}>
                      {t('agents.editor.settings.upgradeModel', { provider: llmProvider === 'anthropic' ? 'Anthropic' : llmProvider === 'openrouter' ? 'OpenRouter' : 'OpenAI GPT-4o' })}
                    </span>
                  )}
                </div>

                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel}>
                    {t('agents.editor.settings.temperature')}: <span style={{ color: 'var(--color-primary)' }}>{temperature.toFixed(1)}</span>
                  </label>
                  <div className={styles.rangeWrapper}>
                    <input
                      type="range"
                      className={styles.rangeInput}
                      min={0} max={2} step={0.1}
                      value={temperature}
                      onChange={(e) => { setTemperature(parseFloat(e.target.value)); setIsDirty(true); }}
                    />
                    <span className={styles.rangeValue}>{temperature.toFixed(1)}</span>
                  </div>
                  <span className={styles.fieldHint}>{t('agents.editor.settings.temperatureHint')}</span>
                </div>

                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel}>{t('agents.editor.settings.maxTokens')}</label>
                  <Input
                    type="number"
                    value={String(maxTokens)}
                    onChange={(e) => {
                      const val = Math.min(parseInt(e.target.value, 10) || 1, planLimits.maxTokensPerResponse);
                      setMaxTokens(val);
                      setIsDirty(true);
                    }}
                    min="1"
                    max={String(planLimits.maxTokensPerResponse)}
                  />
                  <span className={styles.fieldHint}>
                    {t('agents.editor.settings.planMax', { max: String(planLimits.maxTokensPerResponse) })}
                  </span>
                </div>
              </div>

              <div className={styles.settingsSection}>
                <div className={styles.settingsSectionTitle}>{t('agents.editor.settings.conversation')}</div>

                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel}>{t('agents.editor.settings.contextWindow')}</label>
                  <Input
                    type="number"
                    value={String(contextWindow)}
                    onChange={(e) => {
                      const val = Math.min(parseInt(e.target.value, 10) || 1, planLimits.contextWindowMessages);
                      setContextWindow(val);
                      setIsDirty(true);
                    }}
                    min="1"
                    max={String(planLimits.contextWindowMessages)}
                  />
                  <span className={styles.fieldHint}>
                    {t('agents.editor.settings.planMax', { max: String(planLimits.contextWindowMessages) })}
                  </span>
                </div>

                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel}>
                    {t('agents.editor.settings.messageBuffer')}: <span style={{ color: 'var(--color-primary)' }}>{bufferSeconds}s</span>
                  </label>
                  <div className={styles.rangeWrapper}>
                    <input
                      type="range"
                      className={styles.rangeInput}
                      min={0} max={30} step={1}
                      value={bufferSeconds}
                      onChange={(e) => { setBufferSeconds(parseInt(e.target.value, 10)); setIsDirty(true); }}
                    />
                    <span className={styles.rangeValue}>{bufferSeconds}s</span>
                  </div>
                  <span className={styles.fieldHint}>{t('agents.editor.settings.messageBufferHint')}</span>
                </div>

                <div className={styles.settingsSectionTitle} style={{ marginTop: '0.5rem' }}>{t('agents.editor.settings.channels')}</div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.625rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span className={styles.fieldLabel}>{t('agents.editor.channels.webWidget')}</span>
                    <Toggle
                      checked={channels.includes('web')}
                      onChange={(_checked) => toggleChannel('web')}
                    />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span className={styles.fieldLabel}>{t('agents.editor.channels.whatsapp')}</span>
                    <Toggle
                      checked={channels.includes('whatsapp')}
                      onChange={(_checked) => toggleChannel('whatsapp')}
                      disabled={!(planLimits.channels as readonly string[]).includes('whatsapp')}
                    />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span className={styles.fieldLabel}>{t('agents.editor.channels.messenger')}</span>
                    <Toggle
                      checked={channels.includes('facebook')}
                      onChange={(_checked) => toggleChannel('facebook')}
                      disabled={!(planLimits.channels as readonly string[]).includes('facebook')}
                    />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span className={styles.fieldLabel}>{t('agents.editor.channels.instagram')}</span>
                    <Toggle
                      checked={channels.includes('instagram')}
                      onChange={(_checked) => toggleChannel('instagram')}
                      disabled={!(planLimits.channels as readonly string[]).includes('instagram')}
                    />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span className={styles.fieldLabel}>{t('agents.editor.channels.telegram')}</span>
                    <Toggle
                      checked={channels.includes('telegram')}
                      onChange={(_checked) => toggleChannel('telegram')}
                      disabled={!(planLimits.channels as readonly string[]).includes('telegram')}
                    />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span className={styles.fieldLabel}>{t('agents.editor.channels.email')}</span>
                    <Toggle
                      checked={channels.includes('email')}
                      onChange={(_checked) => toggleChannel('email')}
                      disabled={!(planLimits.channels as readonly string[]).includes('email')}
                    />
                  </div>
                </div>
              </div>
            </div>
            {orgPlanLoaded && agent && (
              <HandoffConfigurator
                agentId={agentId}
                orgPlan={orgPlan}
                initialConfig={agent.handoffConfig}
                onSaved={(cfg) => setAgent((prev) => (prev ? { ...prev, handoffConfig: cfg } : prev))}
              />
            )}
          </div>
        )}

        {activeTab === 'channels' && (
          <div className={styles.tabContent}>
            <div className={styles.channelsGrid}>
              {/* Web Widget */}
              <div className={styles.channelSection}>
                <div className={styles.channelHeader}>
                  <div className={styles.channelToggleRow}>
                    <div className={styles.channelTitleRow}>
                      <Globe size={24} className={styles.channelIcon} aria-hidden="true" />
                      <div>
                        <div className={styles.settingsSectionTitle}>{t('agents.editor.channels.webWidget')}</div>
                        <span className={styles.channelDesc}>{t('agents.editor.channels.webDesc')}</span>
                      </div>
                    </div>
                    <Toggle
                      checked={channels.includes('web')}
                      onChange={(_checked) => toggleChannel('web')}
                    />
                  </div>
                </div>
                {channels.includes('web') && orgPlanLoaded && (
                  <div className={styles.channelBody}>
                    <WidgetCustomizer
                      agentId={agentId}
                      initialConfig={webConfig}
                      channels={channels}
                      onChange={handleWidgetChange}
                      onSaved={(cfg: WebConfig) => setWebConfig(cfg)}
                    />
                  </div>
                )}
                {!channels.includes('web') && (
                  <p className={styles.channelOffHint}>{t('agents.editor.channels.webOffHint')}</p>
                )}
              </div>

              {/* WhatsApp */}
              <div className={styles.channelSection}>
                <div className={styles.channelHeader}>
                  <div className={styles.channelToggleRow}>
                    <div className={styles.channelTitleRow}>
                      <FaWhatsapp size={24} className={styles.whatsappIcon} aria-hidden="true" />
                      <div>
                        <div className={styles.settingsSectionTitle}>{t('agents.editor.channels.whatsapp')}</div>
                        <span className={styles.channelDesc}>{t('agents.editor.channels.whatsappDesc')}</span>
                      </div>
                    </div>
                    <Toggle
                      checked={channels.includes('whatsapp')}
                      onChange={(_checked) => toggleChannel('whatsapp')}
                      disabled={!(planLimits.channels as readonly string[]).includes('whatsapp')}
                    />
                  </div>
                </div>
                {orgPlanLoaded && (
                  <div className={styles.channelBody}>
                    <WhatsAppConfig agentId={agentId} />
                  </div>
                )}
              </div>

              {/* Messenger */}
              <div className={styles.channelSection}>
                <div className={styles.channelHeader}>
                  <div className={styles.channelToggleRow}>
                    <div className={styles.channelTitleRow}>
                      <FaFacebookMessenger size={24} className={styles.messengerIcon} aria-hidden="true" />
                      <div>
                        <div className={styles.settingsSectionTitle}>{t('agents.editor.channels.messenger')}</div>
                        <span className={styles.channelDesc}>{t('agents.editor.channels.messengerDesc')}</span>
                      </div>
                    </div>
                    <Toggle
                      checked={channels.includes('facebook')}
                      onChange={(_checked) => toggleChannel('facebook')}
                      disabled={!(planLimits.channels as readonly string[]).includes('facebook')}
                    />
                  </div>
                </div>
                {orgPlanLoaded && (
                  <div className={styles.channelBody}>
                    <MessengerConfig agentId={agentId} orgPlan={orgPlan} />
                  </div>
                )}
              </div>

              {/* Instagram */}
              <div className={styles.channelSection}>
                <div className={styles.channelHeader}>
                  <div className={styles.channelToggleRow}>
                    <div className={styles.channelTitleRow}>
                      <FaInstagram size={24} className={styles.instagramIcon} aria-hidden="true" />
                      <div>
                        <div className={styles.settingsSectionTitle}>{t('agents.editor.channels.instagram')}</div>
                        <span className={styles.channelDesc}>{t('agents.editor.channels.instagramDesc')}</span>
                      </div>
                    </div>
                    <Toggle
                      checked={channels.includes('instagram')}
                      onChange={(_checked) => toggleChannel('instagram')}
                      disabled={!(planLimits.channels as readonly string[]).includes('instagram')}
                    />
                  </div>
                </div>
                {orgPlanLoaded && (
                  <div className={styles.channelBody}>
                    <InstagramConfig agentId={agentId} orgPlan={orgPlan} />
                  </div>
                )}
              </div>

              {/* Telegram */}
              <div className={styles.channelSection}>
                <div className={styles.channelHeader}>
                  <div className={styles.channelToggleRow}>
                    <div className={styles.channelTitleRow}>
                      <FaTelegram size={24} className={styles.telegramIcon} aria-hidden="true" />
                      <div>
                        <div className={styles.settingsSectionTitle}>{t('agents.editor.channels.telegram')}</div>
                        <span className={styles.channelDesc}>{t('agents.editor.channels.telegramDesc')}</span>
                      </div>
                    </div>
                    <Toggle
                      checked={channels.includes('telegram')}
                      onChange={(_checked) => toggleChannel('telegram')}
                      disabled={!(planLimits.channels as readonly string[]).includes('telegram')}
                    />
                  </div>
                </div>
                {orgPlanLoaded && (
                  <div className={styles.channelBody}>
                    <TelegramConfig agentId={agentId} orgPlan={orgPlan} />
                  </div>
                )}
              </div>

              {/* Email */}
              <div className={styles.channelSection}>
                <div className={styles.channelHeader}>
                  <div className={styles.channelToggleRow}>
                    <div className={styles.channelTitleRow}>
                      <Mail size={24} className={styles.emailIcon} aria-hidden="true" />
                      <div>
                        <div className={styles.settingsSectionTitle}>{t('agents.editor.channels.email')}</div>
                        <span className={styles.channelDesc}>{t('agents.editor.channels.emailDesc')}</span>
                      </div>
                    </div>
                    <Toggle
                      checked={channels.includes('email')}
                      onChange={(_checked) => toggleChannel('email')}
                      disabled={!(planLimits.channels as readonly string[]).includes('email')}
                    />
                  </div>
                </div>
                {orgPlanLoaded && (
                  <div className={styles.channelBody}>
                    <EmailConfig agentId={agentId} orgPlan={orgPlan} />
                  </div>
                )}
              </div>

              {/* TikTok - Próximamente */}
              <div className={styles.channelSection}>
                <div className={styles.channelHeader}>
                  <div className={styles.channelToggleRow}>
                    <div className={styles.channelTitleRow}>
                      <FaTiktok size={24} className={styles.tiktokIcon} aria-hidden="true" />
                      <div>
                        <div className={styles.settingsSectionTitle}>{t('agents.editor.channels.tiktok')}</div>
                        <span className={styles.channelDesc}>{t('agents.editor.channels.tiktokDesc')}</span>
                      </div>
                    </div>
                    <Badge variant="neutral">{t('agents.editor.channels.tiktokComingSoon')}</Badge>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'versions' && (
          <div className={styles.tabContent}>
            {versions.length === 0 ? (
              <p style={{ fontSize: 'var(--font-sm)', color: 'var(--color-text-secondary)', textAlign: 'center', padding: '2rem' }}>
                {t('agents.editor.versions.noVersions')}
              </p>
            ) : (
              <div className={styles.versionsList}>
                {versions.map((v) => (
                  <div key={v.id} className={styles.versionRow}>
                    <span className={styles.versionNumber}>v{v.version}</span>
                    <div className={styles.versionMeta}>
                      <div className={styles.versionDate}>
                        {formatDate(v.published_at, language)}
                      </div>
                      {v.publisher_name && (
                        <div className={styles.versionPublisher}>{t('agents.editor.versions.by', { name: v.publisher_name })}</div>
                      )}
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={RotateCcw}
                      onClick={() => setRollbackTarget(v)}
                    >
                      {t('agents.editor.versions.rollback')}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Tabs>

      {/* Publish Modal */}
      <Modal isOpen={showPublishModal} onClose={() => setShowPublishModal(false)} title={t('agents.editor.publishTitle')} size="sm">
        <p style={{ fontSize: 'var(--font-sm)', color: 'var(--color-text-secondary)', marginBottom: '1.25rem' }}>
          {t('agents.editor.publishConfirm')}
        </p>
        <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
          <Button variant="secondary" onClick={() => setShowPublishModal(false)}>{t('common.cancel')}</Button>
          <Button icon={Check} loading={publishing} onClick={handlePublish}>{t('agents.editor.publish')}</Button>
        </div>
      </Modal>

      {/* Publish blocked — required config variables missing (Day 21) */}
      <Modal
        isOpen={!!publishBlockedKeys}
        onClose={() => setPublishBlockedKeys(null)}
        title={t('agents.configVariables.publishBlocked.title')}
        size="sm"
      >
        <p style={{ fontSize: 'var(--font-sm)', color: 'var(--color-text-secondary)', marginBottom: '0.75rem' }}>
          {t('agents.configVariables.publishBlocked.message', {
            keys: (publishBlockedKeys ?? []).join(', '),
          })}
        </p>
        <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
          <Button variant="secondary" onClick={() => setPublishBlockedKeys(null)}>
            {t('common.cancel')}
          </Button>
          <Button
            onClick={() => {
              setPublishBlockedKeys(null);
              setActiveTab('configuration');
            }}
          >
            {t('agents.configVariables.publishBlocked.goToTab')}
          </Button>
        </div>
      </Modal>

      {/* Rollback Modal */}
      <Modal isOpen={!!rollbackTarget} onClose={() => setRollbackTarget(null)} title={t('agents.editor.rollbackTitle', { version: String(rollbackTarget?.version ?? '') })} size="sm">
        <p style={{ fontSize: 'var(--font-sm)', color: 'var(--color-text-secondary)', marginBottom: '1.25rem' }}>
          {t('agents.editor.rollbackConfirm', { version: String(rollbackTarget?.version ?? '') })}
        </p>
        <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
          <Button variant="secondary" onClick={() => setRollbackTarget(null)}>{t('common.cancel')}</Button>
          <Button
            icon={RotateCcw}
            loading={rolling}
            onClick={() => rollbackTarget && handleRollback(rollbackTarget)}
          >
            {t('agents.editor.versions.rollback')}
          </Button>
        </div>
      </Modal>

      {/* Preview Modal */}
      <Modal
        isOpen={showPreview}
        onClose={() => setShowPreview(false)}
        title={t('agents.editor.preview')}
        size="lg"
      >
        <div className={styles.previewContainer}>
          <div className={styles.previewBanner}>
            {t('agents.editor.previewModal.banner')}
          </div>
          <div className={styles.previewMessages}>
            {previewMessages.length === 0 && (
              <p className={styles.previewEmpty}>{t('agents.editor.previewModal.empty')}</p>
            )}
            {previewMessages.map((msg, i) => (
              <div
                key={i}
                className={[
                  styles.messageRow,
                  msg.role === 'user' ? styles.messageRowUser : styles.messageRowAssistant,
                ].join(' ')}
              >
                <div
                  className={[
                    styles.previewMessage,
                    msg.role === 'user' ? styles.previewMessageUser : styles.previewMessageAssistant,
                  ].join(' ')}
                >
                  {msg.content}
                </div>
                {msg.role === 'assistant' && msg.metadata?.previewMedia?.map((media, idx) => (
                  <div key={idx} className={styles.previewMediaPlaceholder}>
                    <div className={styles.previewMediaBadge}>
                      <Eye size={11} aria-hidden="true" />
                      <span>{t('preview.mediaPreview')}</span>
                    </div>
                    {media.valid && media.type === 'image' ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={media.url}
                        alt={media.caption ?? 'Preview image'}
                        className={styles.previewMediaImage}
                        onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                      />
                    ) : media.valid && media.type === 'document' ? (
                      <div className={styles.previewMediaInfo}>
                        <FileText size={15} aria-hidden="true" />
                        <span>{media.url}</span>
                      </div>
                    ) : media.valid && media.type === 'video' ? (
                      <div className={styles.previewMediaInfo}>
                        <FileText size={15} aria-hidden="true" />
                        <span>Video: {media.url}</span>
                      </div>
                    ) : (
                      <div className={styles.previewMediaError}>
                        <AlertCircle size={13} aria-hidden="true" />
                        <span>{media.error ?? t('preview.mediaValidationFailed')}</span>
                      </div>
                    )}
                    {media.caption && (
                      <p className={styles.previewMediaCaption}>{media.caption}</p>
                    )}
                  </div>
                ))}
                {msg.role === 'assistant' && msg.metadata && (
                  <div className={styles.previewMeta}>
                    <span>
                      {[
                        msg.metadata.latencyMs ? `${(msg.metadata.latencyMs / 1000).toFixed(1)}s` : '',
                        msg.metadata.tokensUsed ? `${msg.metadata.tokensUsed} tokens` : '',
                        msg.metadata.model ?? '',
                      ].filter(Boolean).join(' · ')}
                    </span>
                    {msg.metadata.toolsCalled?.map((t, ti) => (
                      <span key={ti} className={styles.previewMetaTool}>
                        <Wrench size={9} aria-hidden="true" />{t}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {previewPending > 0 && (
              <div className={[styles.previewMessage, styles.previewMessageAssistant].join(' ')}>
                <Spinner size="sm" />
              </div>
            )}
            <div ref={previewBottomRef} />
          </div>

          {/* Captured variables from preview */}
          {previewMessages.some((m) => m.metadata?.capturedVariables && Object.keys(m.metadata.capturedVariables).length > 0) && (
            <div className={styles.previewVars}>
              <strong>{t('agents.editor.previewModal.capturedVars')}</strong>{' '}
              {Object.entries(
                previewMessages.reduce<Record<string, string>>((acc, m) => {
                  if (m.metadata?.capturedVariables) Object.assign(acc, m.metadata.capturedVariables);
                  return acc;
                }, {})
              ).map(([k, v]) => (
                <span key={k} className={styles.previewVarChip}>{k}: <em>{v}</em></span>
              ))}
            </div>
          )}

          <div className={styles.previewInputRow}>
            <input
              ref={previewInputRef}
              className={styles.previewInput}
              value={previewInput}
              onChange={(e) => setPreviewInput(e.target.value)}
              placeholder={t('agents.editor.previewModal.inputPlaceholder')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handlePreviewSend(); }
              }}
            />
            <Button
              size="sm"
              icon={SendHorizonal}
              onClick={handlePreviewSend}
              disabled={!previewInput.trim()}
            >
              {t('agents.editor.previewModal.send')}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={Trash2}
              onClick={() => void handlePreviewReset()}
              disabled={previewMessages.length === 0}
            >
              {t('agents.editor.previewModal.reset')}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Leave confirmation modal */}
      <Modal isOpen={showLeaveModal} onClose={() => { setShowLeaveModal(false); setPendingUrl(null); }} title="Unsaved Changes" size="sm">
        <p style={{ fontSize: 'var(--font-sm)', color: 'var(--color-text-secondary)', marginBottom: '1.25rem' }}>
          You have unsaved changes. Do you want to save before leaving?
        </p>
        <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
          <Button variant="secondary" onClick={() => {
            setShowLeaveModal(false);
            setIsDirty(false);
            if (pendingUrl) router.push(pendingUrl);
            setPendingUrl(null);
          }}>
            Discard
          </Button>
          <Button onClick={async () => {
            await handleSave();
            setShowLeaveModal(false);
            if (pendingUrl) router.push(pendingUrl);
            setPendingUrl(null);
          }} loading={saving}>
            Save &amp; Leave
          </Button>
        </div>
      </Modal>

      {/* Prompt Generator Modal */}
      <PromptGenerator
        isOpen={showPromptGen}
        onClose={() => setShowPromptGen(false)}
        currentPrompt={systemPrompt}
        onApply={({ prompt, variables: suggestedVars }) => {
          if (prompt) { setSystemPrompt(prompt); setIsDirty(true); }
          if (suggestedVars.length > 0) {
            const mapped = suggestedVars.map((v) => ({
              name: v.name,
              type: (v.type as AgentVariable['type']) || 'string',
              required: v.required ?? false,
              description: v.description ?? '',
              options: v.options,
            }));
            setVariables(mergeVariables(variables, mapped));
            setIsDirty(true);
          }
        }}
      />
    </div>
  );
}
