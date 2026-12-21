'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, Copy, Unplug } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import { docGuideHref } from '@/lib/site-routes';
import Checkbox from '../../Checkbox/Checkbox';
import InboxButton from '../../Inbox/InboxButton';
import InboxDialog from '../../Inbox/InboxDialog';
import type { ToastData } from '../../Inbox/InboxToast';
import ChannelCard, { Spinner, type ChannelIssueLite } from './ChannelCard';
import { FACEBOOK_APP_ID, getFB, useFacebookSdk } from './facebookSdk';
import { fbLoginEmbeddedSignup } from './fbLogin';
import { isAbortEvent, isFinishEvent, parseSignupMessage, type SignupEvent } from './signupEvent';
import f from '../editorForm.module.css';
import styles from './Channels.module.css';

export interface WhatsAppStatus {
  connected: boolean;
  displayPhone?: string | null;
  verifiedName?: string | null;
  phoneNumberId: string | null;
  wabaId: string | null;
  verifyToken: string | null;
  webhookUrl: string | null;
  /** web-93: cómo está conectado (null = sin conectar). */
  connectionMode?: 'cloud_api' | 'coexistence' | null;
  /** web-97: canal de coexistencia caído (web-95). Presente solo en ese caso. */
  coexistenceDisconnection?: { reason: string | null; initiatedBy: string | null; event: string | null; at: string | null } | null;
}

type SelectionOption = { id: string; name: string; verifiedName?: string; detail?: string };
type Templates = { kind: 'count'; approved: number } | { kind: 'permission' } | { kind: 'unknown' };

/** Solo estos errores se arreglan con la conexión manual (si no, fallaría igual). */
const MANUAL_FALLBACK_CODES = new Set(['NO_WABA_SHARED', 'NO_PHONE_FOUND']);
const META_PRICING_URL = 'https://developers.facebook.com/docs/whatsapp/pricing';
export const TEMPLATES_HREF = '/dashboard/conversations/settings?tab=whatsapp-templates';

export interface WhatsAppCardProps {
  agentId: string;
  enabled: boolean;
  readOnly: boolean;
  issue: ChannelIssueLite | null;
  onToggle: (next: boolean) => void;
  /** Después de conectar o desconectar: vuelve a leer los canales del agente. */
  onConnectionChange: () => void;
  notify: (text: string, action?: ToastData['action']) => void;
  onOpenTemplates: () => void;
  /** Solo pruebas (render estático): estado inicial en vez de "cargando". */
  initialStatus?: WhatsAppStatus;
  /** Solo pruebas: el diálogo de desconectar ya abierto. */
  initialConfirmDisconnect?: boolean;
}

export default function WhatsAppCard({
  agentId, enabled, readOnly, issue, onToggle, onConnectionChange, notify, onOpenTemplates, initialStatus, initialConfirmDisconnect = false,
}: WhatsAppCardProps) {
  const { t, language } = useTranslation();
  const tw = (key: string, values?: Record<string, string | number>) => t(`agentEditor.channels.whatsapp.${key}`, values);
  useFacebookSdk();

  const [status, setStatus] = useState<WhatsAppStatus | null>(initialStatus ?? null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [templates, setTemplates] = useState<Templates>({ kind: 'unknown' });
  const [createSuggested, setCreateSuggested] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ type: 'waba' | 'phone'; options: SelectionOption[]; sessionId: string; wabaId: string | null } | null>(null);
  const [manualOpen, setManualOpen] = useState(!FACEBOOK_APP_ID);
  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [wabaId, setWabaId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [confirmDisconnect, setConfirmDisconnect] = useState(initialConfirmDisconnect);
  const [disconnecting, setDisconnecting] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const signupEventRef = useRef<SignupEvent | null>(null);
  const suggestedRef = useRef(createSuggested);
  suggestedRef.current = createSuggested;

  useEffect(() => {
    function handler(evt: MessageEvent) {
      const parsed = parseSignupMessage(evt);
      if (parsed) signupEventRef.current = parsed;
    }
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, []);

  const loadTemplates = useCallback(() => {
    api
      .get<{ templates: { status: string }[] }>(`/api/whatsapp/templates?agentId=${agentId}`)
      .then((d) => setTemplates({ kind: 'count', approved: d.templates.filter((x) => x.status === 'APPROVED').length }))
      .catch((err: unknown) => setTemplates(err instanceof ApiError && err.code === 'TEMPLATES_PERMISSION' ? { kind: 'permission' } : { kind: 'unknown' }));
  }, [agentId]);

  const loadStatus = useCallback(() => {
    return api
      .get<WhatsAppStatus>(`/api/whatsapp/status/${agentId}`)
      .then((d) => {
        setStatus(d);
        setLoadFailed(false);
        if (d.connected) loadTemplates();
        return d;
      })
      .catch(() => {
        setLoadFailed(true);
        return null;
      });
  }, [agentId, loadTemplates]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  /** Después de conectar: las 3 plantillas sugeridas si la casilla quedó marcada; si fallan, la conexión sigue. */
  function afterConnected(phone: string) {
    notify(tw('connected', { phone }));
    setManualOpen(false);
    setSelection(null);
    onConnectionChange();
    void loadStatus();
    if (!suggestedRef.current) return;
    api
      .post(`/api/whatsapp/templates/suggested`, { agentId })
      .then(() => loadTemplates())
      .catch(() => notify(tw('suggestedFailed'), { label: tw('templatesLink'), run: onOpenTemplates }));
  }

  function signupErrorMessage(err: unknown): string {
    const button = tw('connectFacebook');
    if (!(err instanceof ApiError)) return tw('errors.generic');
    if (err.code && MANUAL_FALLBACK_CODES.has(err.code)) setManualOpen(true);
    switch (err.code) {
      case 'NO_WABA_SHARED':
        return tw('errors.noWaba');
      case 'NO_PHONE_FOUND':
        return tw('errors.noPhone');
      case 'SIGNUP_SESSION_EXPIRED':
        setSelection(null);
        return tw('errors.sessionExpired', { button });
      case 'SIGNUP_SESSION_UNAVAILABLE':
        return tw('errors.sessionUnavailable');
      case 'PLAN_LIMIT':
        return tw('errors.planLimit');
      case 'PHONE_NOT_ADDED':
        return tw('errors.phoneNotAdded', { button });
      case 'PHONE_NOT_VERIFIED':
        return tw('errors.phoneNotVerified', { button });
      case 'PHONE_ALREADY_CONNECTED':
        return tw('errors.phoneAlreadyConnected');
      case 'INVALID_SELECTION':
        return tw('errors.invalidSelection', { button });
      case 'INVALID_FB_TOKEN':
        return tw('errors.invalidFbToken', { button });
      case 'CODE_EXCHANGE_FAILED':
        return tw('errors.codeExchangeFailed', { button });
      case 'WEBHOOK_SUBSCRIBE_FAILED':
        return tw('errors.webhookSubscribeFailed', { button });
      case 'USE_COEXISTENCE':
        return tw('errors.useCoexistence');
      default:
        return err.message; // PHONE_REGISTER_FAILED ya trae el mensaje de Meta
    }
  }

  // Un corte de red no significa que falló: el servidor pudo terminar. Se revisa el estado unas veces.
  function recover(err: unknown, attempt = 0) {
    if (!(err instanceof ApiError) && attempt < 6) {
      api
        .get<WhatsAppStatus>(`/api/whatsapp/status/${agentId}`)
        .then((d) => {
          if (d.connected) {
            setStep(null);
            setConnecting(false);
            afterConnected(d.displayPhone ?? d.phoneNumberId ?? '');
          } else setTimeout(() => recover(err, attempt + 1), 5000);
        })
        .catch(() => setTimeout(() => recover(err, attempt + 1), 5000));
      return;
    }
    setStep(null);
    setConnecting(false);
    notify(signupErrorMessage(err));
  }

  function handleSignupResponse(data: Record<string, unknown>, sessionFallback: string | null) {
    if (data['requiresSelection']) {
      setStep(null);
      setConnecting(false);
      setSelection({
        type: data['requiresSelection'] as 'waba' | 'phone',
        options: (data['options'] as SelectionOption[]) ?? [],
        sessionId: (data['signupSessionId'] as string) ?? sessionFallback ?? '',
        wabaId: (data['selectedWabaId'] as string) ?? null,
      });
      return;
    }
    setStep(null);
    setConnecting(false);
    afterConnected(String(data['phoneNumber'] ?? ''));
  }

  function sendCode(code: string, evt: SignupEvent | null) {
    const body: Record<string, unknown> = { agentId, fbCode: code };
    if (evt) body['signupEvent'] = evt;
    api
      .post<Record<string, unknown>>('/api/whatsapp/embedded-signup-complete', body)
      .then((data) => handleSignupResponse(data, null))
      .catch((err: unknown) => recover(err));
  }

  function startSignup() {
    const FB = getFB();
    if (!FB) {
      notify(tw('sdkNotLoaded'));
      return;
    }
    signupEventRef.current = null;
    // Callbacks comunes: el SDK revisa el código del callback y no acepta funciones asíncronas
    fbLoginEmbeddedSignup(FB, process.env['NEXT_PUBLIC_FACEBOOK_CONFIG_ID'] ?? '', function (code) {
      if (!code) {
        const startedAt = Date.now();
        const reportAbort = function () {
          const evt = signupEventRef.current;
          if ((!evt || !isAbortEvent(evt)) && Date.now() - startedAt < 800) {
            setTimeout(reportAbort, 100);
            return;
          }
          if (evt && evt.event === 'ERROR' && evt.error_message) notify(tw('abortFacebookError', { message: evt.error_message }));
          else if (evt && evt.event === 'CANCEL' && evt.current_step && evt.current_step.includes('PHONE')) notify(tw('abortPhoneStep'));
          else notify(tw('abortGeneric'));
        };
        reportAbort();
        return;
      }
      setConnecting(true);
      setStep(tw('steps.discovering'));
      const startedAt = Date.now();
      const submitWhenReady = function () {
        const evt = signupEventRef.current;
        if ((evt && isFinishEvent(evt)) || Date.now() - startedAt >= 2000) {
          sendCode(code, evt && isFinishEvent(evt) ? evt : null);
          return;
        }
        setTimeout(submitWhenReady, 100);
      };
      submitWhenReady();
    });
  }

  function choose(id: string) {
    if (!selection) return;
    const body: Record<string, string> = { agentId, signupSessionId: selection.sessionId };
    if (selection.type === 'waba') body['selectedWabaId'] = id;
    else {
      body['selectedWabaId'] = selection.wabaId ?? '';
      body['selectedPhoneId'] = id;
    }
    setConnecting(true);
    setStep(selection.type === 'waba' ? tw('steps.connectingWaba') : tw('steps.registeringPhone'));
    const session = selection.sessionId;
    setSelection(null);
    api
      .post<Record<string, unknown>>('/api/whatsapp/embedded-signup-complete', body)
      .then((data) => handleSignupResponse(data, session))
      .catch((err: unknown) => recover(err));
  }

  async function connectManual(e: React.FormEvent) {
    e.preventDefault();
    if (!phoneNumberId.trim() || !wabaId.trim()) {
      notify(tw('fillFields'));
      return;
    }
    setConnecting(true);
    try {
      const data = await api.post<{ phoneNumber: string }>('/api/whatsapp/connect', {
        agentId,
        phoneNumberId: phoneNumberId.trim(),
        wabaId: wabaId.trim(),
        accessToken: accessToken.trim(),
      });
      setAccessToken('');
      afterConnected(data.phoneNumber);
    } catch (err) {
      notify(err instanceof ApiError && err.status !== 0 ? err.message : tw('connectFailed'));
    } finally {
      setConnecting(false);
    }
  }

  async function disconnect() {
    setDisconnecting(true);
    try {
      await api.delete(`/api/whatsapp/disconnect/${agentId}`);
      notify(tw('disconnected'));
      setConfirmDisconnect(false);
      setTemplates({ kind: 'unknown' });
      onConnectionChange();
      await loadStatus();
    } catch (err) {
      notify(err instanceof ApiError && err.status !== 0 ? err.message : tw('disconnectFailed'));
    } finally {
      setDisconnecting(false);
    }
  }

  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      notify(tw('copyFailed'));
    }
  }

  const connected = !!status?.connected;
  // web-97: con coexistencia conectada, esta tarjeta no conecta ni reconecta (el número es de la app)
  const coexistence = status?.connectionMode === 'coexistence';
  // web-97b: coexistencia desconectada: se puede conectar **otro** número por la API (el servidor bloquea el de la app)
  const coexistenceDown = !connected && !!status?.coexistenceDisconnection;
  const cost = (
    <p className={styles.small}>
      {tw('cost')}{' '}
      <a className={styles.link} href={META_PRICING_URL} target="_blank" rel="noopener noreferrer">
        {tw('costLink')}
      </a>
    </p>
  );
  const copyRow = (label: string, text: string, key: string) => (
    <div className={f.field}>
      <span className={f.label}>{label}</span>
      <span className={styles.inlineRow}>
        <code className={styles.code}>{text}</code>
        <InboxButton icon={copied === key ? Check : Copy} iconOnly onClick={() => void copy(text, key)}>
          {t('agentEditor.channels.copyLabel', { label })}
        </InboxButton>
      </span>
    </div>
  );
  const signupButton = FACEBOOK_APP_ID ? (
    <InboxButton variant={connected ? 'ghost' : 'primary'} loading={connecting} onClick={startSignup}>
      {connected ? t('agentEditor.channels.issue.reconnect') : coexistenceDown ? tw('connectOtherNumber') : tw('connectFacebook')}
    </InboxButton>
  ) : null;

  return (
    <ChannelCard
      id="whatsapp"
      colorVar="--app-ch-whatsapp"
      name="WhatsApp"
      state={!status ? 'loading' : enabled && connected ? 'on' : connected ? 'connected' : 'off'}
      toggle={{ checked: enabled, canTurnOn: connected, readOnly, onChange: onToggle }}
      issue={connected ? issue : null}
      onReconnect={!readOnly && FACEBOOK_APP_ID && !coexistence ? startSignup : undefined}
    >
      {loadFailed && (
        <p role="alert">
          {tw('loadFailed')}{' '}
          <button type="button" className={styles.issueLink} onClick={() => void loadStatus()}>
            {t('agentEditor.errors.retry')}
          </button>
        </p>
      )}
      {!status && !loadFailed && <Spinner label={t('agentEditor.channels.state.loading')} />}

      {status && connected && (
        <>
          <span className={styles.strong}>
            {[status.displayPhone ?? status.phoneNumberId, status.verifiedName].filter(Boolean).join(' · ')}
          </span>
          <span>
            {templates.kind === 'count' ? (
              <>
                {tw('templates', { count: templates.approved })} ·{' '}
                <Link className={styles.link} href={TEMPLATES_HREF}>
                  {tw('templatesManage')}
                </Link>
              </>
            ) : templates.kind === 'permission' ? (
              tw('templatesPermission')
            ) : (
              <Link className={styles.link} href={TEMPLATES_HREF}>
                {tw('templatesLink')}
              </Link>
            )}
          </span>
          {!readOnly && (
            <span className={styles.actions}>
              {issue && !coexistence && signupButton}
              <InboxButton icon={Unplug} onClick={() => setConfirmDisconnect(true)}>
                {tw('disconnect')}
              </InboxButton>
            </span>
          )}
          {coexistence && <p className={styles.small}>{tw('coexistenceLine')}</p>}
          {!readOnly && (status.webhookUrl || status.verifyToken) && (
            <details className={styles.disclosure}>
              <summary>{tw('webhookTitle')}</summary>
              <div className={styles.disclosureBody}>
                <p className={styles.small}>{tw('webhookHint')}</p>
                {status.webhookUrl && copyRow(tw('webhookUrl'), status.webhookUrl, 'url')}
                {status.verifyToken && copyRow(tw('verifyToken'), status.verifyToken, 'token')}
              </div>
            </details>
          )}
          {cost}
        </>
      )}

      {status && !connected && (
        <>
          <span>{coexistenceDown ? tw('coexistenceDisconnectedLine') : tw('description')}</span>
          {!readOnly && (
            <>
              {FACEBOOK_APP_ID && <span className={styles.actions}>{signupButton}</span>}
              {connecting && step && <Spinner label={step} />}
              {selection && selection.options.length > 0 && (
                <div className={f.field}>
                  <span className={f.label}>{selection.type === 'waba' ? tw('selectWaba') : tw('selectPhone')}</span>
                  <div className={styles.options}>
                    {selection.options.map((o) => (
                      <button key={o.id} type="button" className={styles.option} onClick={() => choose(o.id)}>
                        <span>
                          {o.name}
                          {o.verifiedName ? ` · ${o.verifiedName}` : ''}
                        </span>
                        {o.detail && <span className={styles.optionMeta}>{o.detail}</span>}
                        <span className={styles.optionMeta}>{o.id}</span>
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className={styles.issueLink}
                    onClick={() => {
                      setSelection(null);
                      setManualOpen(true);
                    }}
                  >
                    {tw('cancelUseManual')}
                  </button>
                </div>
              )}
              <Checkbox checked={createSuggested} onChange={(e) => setCreateSuggested(e.target.checked)}>
                {tw('createSuggested')}
              </Checkbox>
              <details className={styles.disclosure} open={manualOpen} onToggle={(e) => setManualOpen(e.currentTarget.open)}>
                <summary>{tw('manualTitle')}</summary>
                <form className={styles.disclosureBody} onSubmit={(e) => void connectManual(e)} noValidate>
                  <p className={styles.small}>
                    {tw('manualHint')}{' '}
                    <a className={styles.link} href="https://developers.facebook.com/apps" target="_blank" rel="noopener noreferrer">
                      {tw('metaDashboard')}
                    </a>
                  </p>
                  <label className={f.field}>
                    <span className={f.label}>{tw('phoneNumberId')}</span>
                    <input className={f.input} value={phoneNumberId} inputMode="numeric" onChange={(e) => setPhoneNumberId(e.target.value)} />
                  </label>
                  <label className={f.field}>
                    <span className={f.label}>{tw('wabaId')}</span>
                    <input className={f.input} value={wabaId} inputMode="numeric" onChange={(e) => setWabaId(e.target.value)} />
                  </label>
                  <label className={f.field}>
                    <span className={f.label}>{tw('accessToken')}</span>
                    <input className={f.input} type="password" autoComplete="off" value={accessToken} placeholder="EAA…" onChange={(e) => setAccessToken(e.target.value)} />
                    <span className={f.help}>{tw('accessTokenHint')}</span>
                  </label>
                  {status.webhookUrl && copyRow(tw('webhookUrl'), status.webhookUrl, 'url')}
                  <span>
                    <InboxButton type="submit" variant="primary" loading={connecting}>
                      {tw('connectManual')}
                    </InboxButton>
                  </span>
                </form>
              </details>
              <a className={styles.link} href={docGuideHref('conectar-whatsapp', language)} target="_blank" rel="noopener noreferrer">
                {tw('guide')}
              </a>
            </>
          )}
          {cost}
        </>
      )}

      {confirmDisconnect && (
        <InboxDialog
          title={tw('disconnectTitle')}
          onClose={() => setConfirmDisconnect(false)}
          role="alertdialog"
          describedBy="wa-disconnect-body"
          footer={
            <>
              <InboxButton onClick={() => setConfirmDisconnect(false)} data-autofocus>
                {t('common.cancel')}
              </InboxButton>
              <InboxButton variant="danger" icon={Unplug} loading={disconnecting} onClick={() => void disconnect()}>
                {tw('disconnect')}
              </InboxButton>
            </>
          }
        >
          <p id="wa-disconnect-body">{tw('disconnectBody')}</p>
          {coexistence && <p>{tw('disconnectCoexistence')}</p>}
        </InboxDialog>
      )}
    </ChannelCard>
  );
}
