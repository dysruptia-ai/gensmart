'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Copy, Eye, EyeOff, Info, Plus, RefreshCw, TriangleAlert, Wrench, X } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import TextButton from '../../TextButton/TextButton';
import Checkbox from '../../Checkbox/Checkbox';
import InboxButton from '../../Inbox/InboxButton';
import InboxDialog from '../../Inbox/InboxDialog';
import { MCP_HEADER_PRESERVE, type KeyValue } from './toolFormat';
import f from '../editorForm.module.css';
import styles from './Tools.module.css';

export interface McpToolInfo {
  name: string;
  description: string;
}

/** Perfil público de GET /agents/:id/tools/mcp/providers (sin campos sensibles). */
export interface McpProvider {
  id: string;
  name: string;
  description?: string;
  logo_url?: string;
  default_server_url?: string;
  default_transport: 'sse' | 'streamable-http';
  user_configurable_headers: Array<{
    key: string;
    label_en: string;
    label_es: string;
    help_url?: string;
    help_text_en?: string;
    help_text_es?: string;
    required: boolean;
    min_length?: number;
  }>;
  supported_events: string[];
  requires_oauth_connect?: boolean;
  uses_mcp_oauth?: boolean;
}

export interface McpValue {
  server_url: string;
  name: string;
  transport: 'sse' | 'streamable-http';
  selected_tools: string[];
  headers: KeyValue[];
  providerId?: string;
}

export interface McpFieldsProps {
  agentId: string;
  /** Solo al editar: regenerar el secreto y probar con los encabezados guardados. */
  toolId?: string;
  oauthStatus: 'connected' | 'needs_reconnect';
  value: McpValue;
  onChange: (patch: Partial<McpValue>) => void;
  providers: McpProvider[];
  providersLoaded: boolean;
  /** Secreto del webhook en claro: solo justo después de crear o regenerar. */
  webhookSecret: string;
  onSecretChange: (secret: string) => void;
  notify: (text: string) => void;
  error?: string;
}

/**
 * Integración (MCP), con la lógica de MCPConfigurator (web-51 la pasa al diseño nuevo): catálogo de
 * proveedores, conexión con OAuth, URL y transporte, encabezados cifrados, herramientas elegidas y el secreto
 * del webhook.
 */
export default function McpFields({
  agentId,
  toolId,
  oauthStatus,
  value,
  onChange,
  providers,
  providersLoaded,
  webhookSecret,
  onSecretChange,
  notify,
  error,
}: McpFieldsProps) {
  const { t, language } = useTranslation();
  const tm = (key: string, values?: Record<string, string | number>) => t(`agentEditor.tools.mcp.${key}`, values);

  const [testing, setTesting] = useState(false);
  const [liveTools, setLiveTools] = useState<McpToolInfo[]>([]);
  const [testMode, setTestMode] = useState<'full_auth' | 'handshake_only' | null>(null);
  const [testedUrl, setTestedUrl] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [advanced, setAdvanced] = useState(false);
  const [confirm, setConfirm] = useState<'advanced' | 'regenerate' | null>(null);
  const [regenerating, setRegenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [oauthBusy, setOauthBusy] = useState(false);
  const [detected, setDetected] = useState<McpProvider | null>(null);

  const liveTested = testedUrl !== null;
  const urlChanged = liveTested && value.server_url.trim() !== testedUrl;

  // El proveedor guardado (al editar) o el que se reconoce por la URL
  useEffect(() => {
    if (value.providerId && !detected) {
      const match = providers.find((p) => p.id === value.providerId);
      if (match) setDetected(match);
    }
  }, [providers, value.providerId, detected]);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (advanced) return;
    const url = value.server_url.trim();
    if (url.length < 8) return;
    if (detected?.default_server_url && url.startsWith(detected.default_server_url)) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      api
        .get<{ profile: McpProvider | null }>(`/api/agents/${agentId}/tools/mcp/resolve-profile?url=${encodeURIComponent(url)}`)
        .then((d) => {
          setDetected(d.profile);
          if (d.profile && value.providerId !== d.profile.id) onChange({ providerId: d.profile.id });
          if (!d.profile && value.providerId) onChange({ providerId: undefined });
        })
        .catch(() => undefined);
    }, 500);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo cuando cambia la URL o el modo
  }, [value.server_url, advanced]);

  const displayTools: McpToolInfo[] =
    liveTools.length > 0 ? liveTools : value.selected_tools.map((name) => ({ name, description: '' }));
  const savedOnly = !liveTested && value.selected_tools.length > 0 && value.server_url !== '';
  const showTools = (liveTested && !urlChanged && displayTools.length > 0) || savedOnly;

  function selectProvider(p: McpProvider) {
    setDetected(p);
    setAdvanced(false);
    onChange({
      server_url: p.default_server_url ?? '',
      transport: p.default_transport,
      providerId: p.id,
      // El id del perfil como nombre del servidor: los prefijos de las herramientas no cambian al renombrar
      name: value.name && value.name !== 'mcp' ? value.name : p.id,
      headers: p.user_configurable_headers.map((h) => value.headers.find((x) => x.key === h.key) ?? { key: h.key, value: '' }),
    });
  }

  function backToProviders() {
    setDetected(null);
    setAdvanced(false);
    setTestedUrl(null);
    setLiveTools([]);
    onChange({ server_url: '', transport: 'sse', providerId: undefined, headers: [], selected_tools: [], name: '' });
  }

  async function connectOauth() {
    if (!detected) return;
    setOauthBusy(true);
    try {
      const path = detected.uses_mcp_oauth
        ? `/api/agents/${agentId}/tools/mcp/${encodeURIComponent(detected.id)}/oauth/start`
        : `/api/agents/${agentId}/tools/mcp/tiendanube/connect-session`;
      const data = await api.post<{ authorizeUrl: string }>(path, {});
      window.location.href = data.authorizeUrl;
    } catch (err) {
      setOauthBusy(false);
      notify(err instanceof ApiError && err.status !== 0 ? err.message : tm('oauthFailed'));
    }
  }

  async function testConnection() {
    const url = value.server_url.trim();
    if (!url) return;
    setTesting(true);
    try {
      const data = await api.post<{
        success: boolean;
        tools?: McpToolInfo[];
        mode?: 'full_auth' | 'handshake_only';
        providerName?: string;
        error?: string;
        errorCode?: 'HANDSHAKE_FAILED' | 'AUTH_FAILED';
      }>(`/api/agents/${agentId}/tools/mcp/test-connection`, {
        server_url: url,
        transport: value.transport,
        // El marcador de «conservar» viaja tal cual: el servidor lo resuelve con lo guardado (toolId)
        headers: value.headers.filter((h) => h.key.trim() && h.value.length > 0),
        ...(value.providerId ? { providerId: value.providerId } : {}),
        ...(toolId ? { toolId } : {}),
      });
      if (data.success && data.tools) {
        setLiveTools(data.tools);
        setTestMode(data.mode ?? null);
        setTestedUrl(url);
        if (value.selected_tools.length === 0) onChange({ selected_tools: data.tools.map((x) => x.name) });
      } else {
        const provider = data.providerName ?? detected?.name ?? tm('theProvider');
        notify(
          data.errorCode === 'AUTH_FAILED'
            ? tm('authFailed', { provider })
            : data.errorCode === 'HANDSHAKE_FAILED'
              ? `${tm('handshakeFailed')} ${data.error ?? ''}`.trim()
              : (data.error ?? tm('connectionFailed'))
        );
        setTestedUrl(null);
        setLiveTools([]);
      }
    } catch (err) {
      notify(err instanceof ApiError && err.status !== 0 ? err.message : tm('connectionFailed'));
      setTestedUrl(null);
      setLiveTools([]);
    } finally {
      setTesting(false);
    }
  }

  async function regenerate() {
    if (!toolId) return;
    setRegenerating(true);
    try {
      const data = await api.post<{ webhookSecret: string }>(`/api/agents/${agentId}/tools/${toolId}/regenerate-webhook-secret`, {});
      onSecretChange(data.webhookSecret);
      notify(tm('secretRegenerated'));
    } catch (err) {
      notify(err instanceof ApiError && err.status !== 0 ? err.message : tm('secretFailed'));
    } finally {
      setRegenerating(false);
      setConfirm(null);
    }
  }

  async function copySecret() {
    try {
      await navigator.clipboard.writeText(webhookSecret);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      notify(tm('copyFailed'));
    }
  }

  const toggleTool = (name: string) =>
    onChange({ selected_tools: value.selected_tools.includes(name) ? value.selected_tools.filter((n) => n !== name) : [...value.selected_tools, name] });

  // ── Piezas ─────────────────────────────────────────────────────────────────
  const testStatus = liveTested && !urlChanged && (
    <p className={`${styles.status} ${testMode === 'handshake_only' ? styles.statusWarn : styles.statusOk}`} role="status">
      {testMode === 'handshake_only' ? <Info size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
      {testMode === 'handshake_only'
        ? tm('handshakeOnly', { count: liveTools.length })
        : tm('connected', { count: liveTools.length })}
    </p>
  );

  const toolList = showTools && (
    <fieldset className={styles.fieldset}>
      <legend className={f.label}>
        {tm('toolsTitle', { selected: value.selected_tools.length, total: displayTools.length })}
      </legend>
      {savedOnly && <span className={f.help}>{tm('savedOnly')}</span>}
      <span className={styles.linkRow}>
        <TextButton onClick={() => onChange({ selected_tools: displayTools.map((x) => x.name) })}>{tm('selectAll')}</TextButton>
        <TextButton onClick={() => onChange({ selected_tools: [] })}>{tm('selectNone')}</TextButton>
      </span>
      <div className={styles.toolChecks}>
        {displayTools.map((tool) => (
          <Checkbox key={tool.name} checked={value.selected_tools.includes(tool.name)} onChange={() => toggleTool(tool.name)}>
            <span className={styles.code}>{tool.name}</span>
            {tool.description && <span className={styles.toolDesc}>{tool.description}</span>}
          </Checkbox>
        ))}
      </div>
      {value.selected_tools.length === 0 && <span className={f.error}>{tm('noneSelected')}</span>}
    </fieldset>
  );

  const secretBlock = (webhookSecret || toolId) && (
    <div className={f.field}>
      <span className={f.label}>{tm('secret')}</span>
      <span className={styles.inlineRow}>
        <input className={`${f.input} ${f.mono}`} readOnly value={webhookSecret || '••••••••••••••••••••••••'} aria-label={tm('secret')} />
        {webhookSecret && (
          <InboxButton icon={copied ? Check : Copy} onClick={() => void copySecret()}>
            {copied ? tm('copied') : tm('copy')}
          </InboxButton>
        )}
        {toolId && (
          <InboxButton icon={RefreshCw} loading={regenerating} onClick={() => setConfirm('regenerate')}>
            {tm('regenerate')}
          </InboxButton>
        )}
      </span>
      <span className={f.help}>{webhookSecret ? tm('secretHint') : tm('secretRotateHint')}</span>
    </div>
  );

  const headerRow = (h: KeyValue, idx: number, guided?: McpProvider['user_configurable_headers'][number]) => {
    const id = `mcp-h-${idx}`;
    const label = guided ? (language === 'es' ? guided.label_es : guided.label_en) : null;
    const help = guided ? (language === 'es' ? guided.help_text_es : guided.help_text_en) : null;
    const tooShort =
      !!guided?.min_length && h.value !== '' && h.value !== MCP_HEADER_PRESERVE && h.value.length < guided.min_length;
    const setValue = (v: string) => onChange({ headers: value.headers.map((x, i) => (i === idx ? { ...x, value: v } : x)) });
    return (
      <div key={idx} className={f.field}>
        {guided ? (
          <label className={f.label} htmlFor={id}>
            {label}
            {guided.required ? ' *' : ''}
          </label>
        ) : (
          <input
            className={f.input}
            value={h.key}
            aria-label={tm('headerName')}
            placeholder={tm('headerNamePlaceholder')}
            onChange={(e) => onChange({ headers: value.headers.map((x, i) => (i === idx ? { ...x, key: e.target.value } : x)) })}
          />
        )}
        <span className={styles.inlineRow}>
          <input
            id={id}
            className={f.input}
            type={revealed[idx] ? 'text' : 'password'}
            value={h.value}
            autoComplete="off"
            aria-label={guided ? undefined : tm('headerValue', { name: h.key || '…' })}
            placeholder={tm('headerValuePlaceholder')}
            aria-invalid={tooShort || undefined}
            onFocus={(e) => {
              if (h.value === MCP_HEADER_PRESERVE) e.currentTarget.select();
            }}
            onChange={(e) => setValue(e.target.value)}
          />
          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => setRevealed((r) => ({ ...r, [idx]: !r[idx] }))}
            aria-label={revealed[idx] ? tm('hide') : tm('show')}
            aria-pressed={!!revealed[idx]}
          >
            {revealed[idx] ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
          </button>
          {!guided && (
            <button
              type="button"
              className={styles.iconBtn}
              aria-label={tm('removeHeader', { name: h.key || '…' })}
              onClick={() => onChange({ headers: value.headers.filter((_, i) => i !== idx) })}
            >
              <X size={15} aria-hidden="true" />
            </button>
          )}
        </span>
        {h.value === MCP_HEADER_PRESERVE && <span className={f.help}>{tm('headerKept')}</span>}
        {guided?.help_url && (
          <a className={f.link} href={guided.help_url} target="_blank" rel="noopener noreferrer">
            {tm('howToGetKey')}
          </a>
        )}
        {help && <span className={f.help}>{help}</span>}
        {tooShort && <span className={f.error}>{tm('minLength', { label: label ?? h.key, min: guided?.min_length ?? 0 })}</span>}
      </div>
    );
  };

  const dialogs = (
    <>
      {confirm === 'advanced' && (
        <InboxDialog
          title={tm('advancedTitle')}
          onClose={() => setConfirm(null)}
          role="alertdialog"
          describedBy="mcp-adv-body"
          footer={
            <>
              <InboxButton onClick={() => setConfirm(null)} data-autofocus>
                {t('common.cancel')}
              </InboxButton>
              <InboxButton
                variant="primary"
                onClick={() => {
                  setConfirm(null);
                  setAdvanced(true);
                  setDetected(null);
                  onChange({ providerId: undefined });
                }}
              >
                {tm('advancedConfirm')}
              </InboxButton>
            </>
          }
        >
          <p id="mcp-adv-body">{tm('advancedBody')}</p>
        </InboxDialog>
      )}
      {confirm === 'regenerate' && (
        <InboxDialog
          title={tm('regenerateTitle')}
          onClose={() => setConfirm(null)}
          role="alertdialog"
          describedBy="mcp-regen-body"
          footer={
            <>
              <InboxButton onClick={() => setConfirm(null)} data-autofocus>
                {t('common.cancel')}
              </InboxButton>
              <InboxButton variant="danger" icon={RefreshCw} loading={regenerating} onClick={() => void regenerate()}>
                {tm('regenerate')}
              </InboxButton>
            </>
          }
        >
          <p id="mcp-regen-body">{tm('regenerateBody')}</p>
        </InboxDialog>
      )}
    </>
  );

  // 1. Catálogo de proveedores
  const showCatalog = !advanced && !detected && value.server_url.trim() === '' && value.selected_tools.length === 0 && !value.providerId;
  if (showCatalog) {
    return (
      <div className={f.stack}>
        <div>
          <p className={f.label}>{tm('catalogTitle')}</p>
          <p className={f.help}>{tm('catalogHint')}</p>
        </div>
        {!providersLoaded && <p className={f.note}>{tm('loadingProviders')}</p>}
        {providers.length > 0 && (
          <div className={styles.providers}>
            {providers.map((p) => (
              <button key={p.id} type="button" className={styles.provider} onClick={() => selectProvider(p)}>
                <ProviderLogo provider={p} size={40} />
                <span className={styles.providerText}>
                  <span className={styles.providerName}>{p.name}</span>
                  {p.description && <span className={styles.providerDesc}>{p.description}</span>}
                </span>
              </button>
            ))}
          </div>
        )}
        <TextButton className={styles.addLink} onClick={() => setAdvanced(true)}>
          <Wrench size={13} aria-hidden="true" /> {tm('customUrl')}
        </TextButton>
        {error && <span className={f.error}>{error}</span>}
      </div>
    );
  }

  // 2. Proveedor conocido (guiado)
  if (!advanced && detected) {
    const p = detected;
    return (
      <div className={f.stack}>
        <div className={styles.detected}>
          <ProviderLogo provider={p} size={36} />
          <span className={styles.providerText}>
            <span className={styles.providerName}>{tm('detected', { name: p.name })}</span>
            {p.description && <span className={styles.providerDesc}>{p.description}</span>}
          </span>
        </div>
        {!toolId && (
          <TextButton tone="back" className={styles.addLink} onClick={backToProviders}>
            <ArrowLeft size={13} aria-hidden="true" /> {tm('backToProviders')}
          </TextButton>
        )}

        {p.requires_oauth_connect ? (
          <div className={f.field}>
            {toolId ? (
              p.uses_mcp_oauth && oauthStatus === 'needs_reconnect' ? (
                <p className={`${styles.status} ${styles.statusWarn}`}>
                  <TriangleAlert size={14} aria-hidden="true" />
                  {tm('needsReconnect', { name: p.name })}
                </p>
              ) : (
                <p className={`${styles.status} ${styles.statusOk}`}>
                  <Check size={14} aria-hidden="true" />
                  {tm('oauthConnected', { name: p.name })}
                </p>
              )
            ) : (
              <span className={f.help}>{tm('oauthHint', { name: p.name })}</span>
            )}
            <span>
              <InboxButton variant={toolId ? 'ghost' : 'primary'} loading={oauthBusy} onClick={() => void connectOauth()}>
                {toolId ? tm('reconnect') : tm('connectWith', { name: p.name })}
              </InboxButton>
            </span>
            {!toolId && <span className={f.help}>{tm('oauthSaveFirst')}</span>}
          </div>
        ) : (
          <>
            <div className={`${f.row} ${styles.pair}`}>
              <label className={f.field}>
                <span className={f.label}>{tm('url')}</span>
                <input className={f.input} value={value.server_url} readOnly />
              </label>
              <label className={f.field}>
                <span className={f.label}>{tm('transport')}</span>
                <input className={f.input} value={value.transport === 'streamable-http' ? tm('transportHttp') : tm('transportSse')} readOnly />
              </label>
            </div>
            {p.user_configurable_headers.map((g) => {
              const idx = value.headers.findIndex((h) => h.key === g.key);
              if (idx === -1) {
                return (
                  <TextButton key={g.key} onClick={() => onChange({ headers: [...value.headers, { key: g.key, value: '' }] })}>
                    {language === 'es' ? g.label_es : g.label_en}
                  </TextButton>
                );
              }
              return headerRow(value.headers[idx]!, idx, g);
            })}
            {secretBlock && (
              <details className={styles.disclosure}>
                <summary>{tm('security')}</summary>
                <div className={styles.disclosureBody}>
                  <p className={f.help}>{tm('autoManaged', { name: p.name })}</p>
                  {secretBlock}
                </div>
              </details>
            )}
            <span>
              <InboxButton loading={testing} onClick={() => void testConnection()} disabled={!value.server_url.trim()}>
                {tm('test')}
              </InboxButton>
            </span>
            {testStatus}
            {toolList}
            <TextButton tone="back" className={styles.addLink} onClick={() => setConfirm('advanced')}>
              <Wrench size={13} aria-hidden="true" /> {tm('advanced')}
            </TextButton>
          </>
        )}
        {error && <span className={f.error}>{error}</span>}
        {dialogs}
      </div>
    );
  }

  // 3. Avanzado: URL propia
  return (
    <div className={f.stack}>
      {!toolId && (
        <TextButton tone="back" className={styles.addLink} onClick={backToProviders}>
          <ArrowLeft size={13} aria-hidden="true" /> {tm('backToProviders')}
        </TextButton>
      )}
      <div className={f.field}>
        <label className={f.label} htmlFor="mcp-url">
          {tm('url')}
        </label>
        <span className={styles.inlineRow}>
          <input
            id="mcp-url"
            className={f.input}
            value={value.server_url}
            placeholder="https://mcp.example.com/sse"
            aria-invalid={!!error || undefined}
            onChange={(e) => onChange({ server_url: e.target.value })}
          />
          <InboxButton loading={testing} onClick={() => void testConnection()} disabled={!value.server_url.trim()}>
            {tm('test')}
          </InboxButton>
        </span>
        {error && <span className={f.error}>{error}</span>}
        {testStatus}
        {urlChanged && (
          <p className={`${styles.status} ${styles.statusWarn}`}>
            <Info size={14} aria-hidden="true" />
            {tm('retest')}
          </p>
        )}
      </div>
      <div className={`${f.row} ${styles.pair}`}>
        <label className={f.field}>
          <span className={f.label}>{tm('serverName')}</span>
          <input className={f.input} value={value.name} placeholder="mi-servidor" onChange={(e) => onChange({ name: e.target.value })} />
        </label>
        <label className={f.field}>
          <span className={f.label}>{tm('transport')}</span>
          <select
            className={f.select}
            value={value.transport}
            onChange={(e) => onChange({ transport: e.target.value === 'streamable-http' ? 'streamable-http' : 'sse' })}
          >
            <option value="sse">{tm('transportSse')}</option>
            <option value="streamable-http">{tm('transportHttp')}</option>
          </select>
          <span className={f.help}>{tm('transportHint')}</span>
        </label>
      </div>
      {secretBlock}
      <div className={f.field}>
        <span className={f.label}>{tm('headers')}</span>
        {value.headers.length === 0 && <span className={f.help}>{tm('noHeaders')}</span>}
        {value.headers.map((h, i) => headerRow(h, i))}
        <TextButton className={styles.addLink} onClick={() => onChange({ headers: [...value.headers, { key: '', value: '' }] })}>
          <Plus size={13} aria-hidden="true" /> {tm('addHeader')}
        </TextButton>
        <span className={f.help}>{tm('headersHint')}</span>
      </div>
      {toolList}
      {dialogs}
    </div>
  );
}

function ProviderLogo({ provider, size }: { provider: McpProvider; size: number }) {
  return (
    <span className={styles.logo} style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }} aria-hidden="true">
      {provider.logo_url ? (
        // eslint-disable-next-line @next/next/no-img-element -- logo externo del proveedor, tamaño fijo
        <img src={provider.logo_url} alt="" />
      ) : (
        provider.name.slice(0, 1).toUpperCase()
      )}
    </span>
  );
}
