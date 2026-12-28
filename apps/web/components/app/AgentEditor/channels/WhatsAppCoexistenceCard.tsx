'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { Info, Lock, Smartphone, Unplug } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../../Inbox/InboxButton';
import type { ToastData } from '../../Inbox/InboxToast';
import ChannelCard, { Spinner } from './ChannelCard';
import { FACEBOOK_APP_ID, getFB, useFacebookSdk } from './facebookSdk';
import { fbLoginEmbeddedSignup } from './fbLogin';
import { isAbortEvent, isFinishEvent, parseSignupMessage, type SignupEvent } from './signupEvent';
import { coexistenceDisconnectionKey, coexistenceErrorKey } from './coexistenceErrors';
import styles from './Channels.module.css';
import c from './WhatsAppCoexistenceCard.module.css';

export interface CoexistenceStatus {
  connected: boolean;
  displayPhone?: string | null;
  verifiedName?: string | null;
  phoneNumberId: string | null;
  connectionMode?: 'cloud_api' | 'coexistence' | null;
  /** web-100: el plan incluye coexistencia (Pro y Enterprise). `false` = candado, sin conectar ni reconectar. */
  coexistenceAvailable?: boolean;
  /** web-94: solo en coexistencia. */
  coexistenceSync?: CoexistenceSyncStatus | null;
  /** web-96: solo en coexistencia. Minutos que el agente espera desde el último mensaje del dueño en la app. */
  humanIdleMinutes?: number;
  /** web-97: el canal de coexistencia se cayó (PARTNER_REMOVED, web-95). */
  coexistenceDisconnection?: { reason: string | null; initiatedBy: string | null; event: string | null; at: string | null } | null;
}

/** web-96: opciones de "El agente retoma después de" (la API acepta 3–60). */
export const HUMAN_IDLE_OPTIONS = [3, 5, 10, 15, 30, 60] as const;
export const HUMAN_IDLE_DEFAULT = 10;

export type SyncState = 'pending' | 'requested' | 'failed' | 'completed' | 'declined';
export interface CoexistenceSyncStatus {
  /** web-106: `noData` = terminó y Meta no tenía nada que importar. */
  contacts: { status: SyncState; noData?: boolean };
  history: { status: SyncState; noData?: boolean };
  /** Alguna falló y no pasaron 24 h desde la conexión. */
  canRetry: boolean;
}

/** Respuesta de POST /api/whatsapp/coexistence-signup-complete (contrato para web-94). */
export interface CoexistenceSignupResponse {
  phoneNumber: string;
  displayPhone?: string;
  verifiedName?: string;
  historySyncQueued: boolean;
}

export interface WhatsAppCoexistenceCardProps {
  agentId: string;
  readOnly: boolean;
  /** Después de conectar: vuelve a leer los canales del agente (la tarjeta WhatsApp muestra el número). */
  onConnectionChange: () => void;
  notify: (text: string, action?: ToastData['action']) => void;
}

function coexistenceConfigId(): string {
  return process.env['NEXT_PUBLIC_FACEBOOK_CONFIG_ID_COEXISTENCE'] ?? '';
}

/**
 * web-93: coexistencia de WhatsApp. Conecta el número de la app WhatsApp Business del celular; el interruptor,
 * las plantillas y «Desconectar» siguen en la tarjeta WhatsApp (es el mismo `whatsapp_config`).
 * Sin `NEXT_PUBLIC_FACEBOOK_CONFIG_ID_COEXISTENCE` o sin app de Facebook no se muestra.
 */
export default function WhatsAppCoexistenceCard(props: WhatsAppCoexistenceCardProps) {
  if (!FACEBOOK_APP_ID || !coexistenceConfigId()) return null;
  return <CoexistenceCardInner {...props} />;
}

function CoexistenceCardInner({ agentId, readOnly, onConnectionChange, notify }: WhatsAppCoexistenceCardProps) {
  const { t } = useTranslation();
  const tc = (key: string, values?: Record<string, string | number>) => t(`agentEditor.channels.coexistence.${key}`, values);
  useFacebookSdk();

  const [status, setStatus] = useState<CoexistenceStatus | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const [retryingSync, setRetryingSync] = useState(false);
  const [savingIdle, setSavingIdle] = useState(false);
  const signupEventRef = useRef<SignupEvent | null>(null);

  useEffect(() => {
    function handler(evt: MessageEvent) {
      const parsed = parseSignupMessage(evt);
      if (parsed) signupEventRef.current = parsed;
    }
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, []);

  const loadStatus = useCallback(() => {
    return api
      .get<CoexistenceStatus>(`/api/whatsapp/status/${agentId}`)
      .then((d) => {
        setStatus(d);
        setLoadFailed(false);
        return d;
      })
      .catch(() => {
        setLoadFailed(true);
        return null;
      });
  }, [agentId]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  function finish() {
    setStep(null);
    setConnecting(false);
  }

  function afterConnected(phone: string) {
    finish();
    notify(tc('connected', { phone }));
    onConnectionChange();
    void loadStatus();
  }

  // Un corte de red no significa que falló: el servidor pudo terminar. Se revisa el estado unas veces.
  function recover(err: unknown, attempt = 0) {
    if (!(err instanceof ApiError) && attempt < 6) {
      api
        .get<CoexistenceStatus>(`/api/whatsapp/status/${agentId}`)
        .then((d) => {
          if (d.connected && d.connectionMode === 'coexistence') afterConnected(d.displayPhone ?? d.phoneNumberId ?? '');
          else setTimeout(() => recover(err, attempt + 1), 5000);
        })
        .catch(() => setTimeout(() => recover(err, attempt + 1), 5000));
      return;
    }
    finish();
    notify(t(coexistenceErrorKey(err instanceof ApiError ? err.code : null)));
  }

  function sendCode(code: string, evt: SignupEvent | null) {
    const body: Record<string, unknown> = { agentId, fbCode: code };
    if (evt) body['signupEvent'] = evt;
    const historyStep = setTimeout(() => setStep(tc('steps.history')), 3000);
    api
      .post<CoexistenceSignupResponse>('/api/whatsapp/coexistence-signup-complete', body)
      .then((data) => {
        clearTimeout(historyStep);
        afterConnected(data.displayPhone || data.phoneNumber || '');
      })
      .catch((err: unknown) => {
        clearTimeout(historyStep);
        recover(err);
      });
  }

  function startSignup() {
    const FB = getFB();
    if (!FB) {
      notify(tc('sdkNotLoaded'));
      return;
    }
    signupEventRef.current = null;
    // Callbacks comunes: el SDK revisa el código del callback y no acepta funciones asíncronas
    fbLoginEmbeddedSignup(
      FB,
      coexistenceConfigId(),
      function (code) {
        if (!code) {
          const startedAt = Date.now();
          const reportAbort = function () {
            const evt = signupEventRef.current;
            if ((!evt || !isAbortEvent(evt)) && Date.now() - startedAt < 800) {
              setTimeout(reportAbort, 100);
              return;
            }
            if (evt && evt.event === 'ERROR' && evt.error_message) notify(tc('abortFacebookError', { message: evt.error_message }));
            else if (evt && evt.event === 'CANCEL' && evt.current_step && evt.current_step.includes('PHONE')) notify(tc('abortPhoneStep'));
            else notify(tc('abortGeneric'));
          };
          reportAbort();
          return;
        }
        setConnecting(true);
        setStep(tc('steps.connecting'));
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
      },
      { featureType: 'whatsapp_business_app_onboarding' }
    );
  }

  function retrySync() {
    setRetryingSync(true);
    api
      .post(`/api/whatsapp/coexistence-sync/${agentId}/retry`, {})
      .catch((err: unknown) => {
        const code = err instanceof ApiError ? err.code : null;
        notify(tc(code === 'SYNC_WINDOW_EXPIRED' ? 'sync.windowExpired' : 'sync.retryFailed'));
      })
      .finally(() => {
        setRetryingSync(false);
        void loadStatus();
      });
  }

  function changeHumanIdle(minutes: number) {
    const previous = status;
    setStatus((s) => (s ? { ...s, humanIdleMinutes: minutes } : s));
    setSavingIdle(true);
    api
      .put<{ humanIdleMinutes: number }>(`/api/whatsapp/coexistence-settings/${agentId}`, { humanIdleMinutes: minutes })
      .then(() => notify(tc('humanIdle.saved')))
      .catch(() => {
        setStatus(previous);
        notify(tc('humanIdle.saveFailed'));
      })
      .finally(() => setSavingIdle(false));
  }

  return (
    <CoexistenceView
      status={status}
      savingHumanIdle={savingIdle}
      onHumanIdleChange={changeHumanIdle}
      loadFailed={loadFailed}
      readOnly={readOnly}
      connecting={connecting}
      step={step}
      onRetry={() => void loadStatus()}
      onConnect={startSignup}
      retryingSync={retryingSync}
      onRetrySync={retrySync}
    />
  );
}

export interface CoexistenceViewProps {
  status: CoexistenceStatus | null;
  loadFailed: boolean;
  readOnly: boolean;
  connecting: boolean;
  step: string | null;
  onRetry: () => void;
  onConnect: () => void;
  retryingSync?: boolean;
  onRetrySync?: () => void;
  savingHumanIdle?: boolean;
  onHumanIdleChange?: (minutes: number) => void;
}

const SYNC_LABEL: Record<SyncState, string> = {
  pending: 'sync.importing',
  requested: 'sync.importing',
  completed: 'sync.imported',
  failed: 'sync.failed',
  declined: 'sync.declined',
};

function syncLabel(type: 'contacts' | 'history', sync: CoexistenceSyncStatus): string {
  if (sync[type].noData) return type === 'contacts' ? 'sync.noContacts' : 'sync.noHistory';
  return SYNC_LABEL[sync[type].status];
}

/** La tarjeta sin efectos (se prueba con un `status` simulado). */
export function CoexistenceView({
  status, loadFailed, readOnly, connecting, step, onRetry, onConnect, retryingSync = false, onRetrySync, savingHumanIdle = false, onHumanIdleChange,
}: CoexistenceViewProps) {
  const { t, language } = useTranslation();
  const tc = (key: string, values?: Record<string, string | number>) => t(`agentEditor.channels.coexistence.${key}`, values);
  const idleId = useId();
  const humanIdle = status?.humanIdleMinutes ?? HUMAN_IDLE_DEFAULT;
  const connected = !!status?.connected;
  const mode = connected ? (status?.connectionMode ?? 'cloud_api') : null;
  // web-100: solo `false` explícito bloquea (el servidor es quien decide al conectar)
  const planBlocked = status?.coexistenceAvailable === false;
  const everCoexistence = mode === 'coexistence' || (!connected && !!status?.coexistenceDisconnection);
  const upgradeLink = (
    <Link className={c.upgrade} href="/dashboard/billing">
      {tc('upgrade')}
    </Link>
  );

  return (
    <ChannelCard
      id="whatsapp-coexistence"
      colorVar="--app-ch-whatsapp"
      name={tc('name')}
      state={!status ? 'loading' : mode === 'coexistence' ? 'connected' : 'off'}
    >
      {loadFailed && (
        <p role="alert">
          {tc('loadFailed')}{' '}
          <button type="button" className={styles.issueLink} onClick={onRetry}>
            {t('agentEditor.errors.retry')}
          </button>
        </p>
      )}
      {!status && !loadFailed && <Spinner label={t('agentEditor.channels.state.loading')} />}

      {status && mode === 'coexistence' && (
        <>
          <span className={styles.strong}>{[status.displayPhone ?? status.phoneNumberId, status.verifiedName].filter(Boolean).join(' · ')}</span>
          <span className={c.badge}>
            <Smartphone size={12} aria-hidden="true" />
            {tc('active')}
          </span>
          {planBlocked && (
            <>
              <div className={c.notice} role="status">
                <Lock size={14} className={c.noticeIcon} aria-hidden="true" />
                <span>{tc('planLost.connected')}</span>
              </div>
              {upgradeLink}
            </>
          )}
          <p className={styles.small}>{tc('connectedNote')}</p>
          <div className={c.field}>
            <label className={c.title} htmlFor={idleId}>{tc('humanIdle.label')}</label>
            <select
              id={idleId}
              className={c.select}
              value={humanIdle}
              disabled={readOnly || savingHumanIdle || !onHumanIdleChange}
              aria-describedby={`${idleId}-help`}
              onChange={(e) => onHumanIdleChange?.(Number(e.target.value))}
            >
              {(HUMAN_IDLE_OPTIONS as readonly number[]).includes(humanIdle) ? null : <option value={humanIdle}>{tc('humanIdle.minutes', { n: humanIdle })}</option>}
              {HUMAN_IDLE_OPTIONS.map((n) => (
                <option key={n} value={n}>{tc('humanIdle.minutes', { n })}</option>
              ))}
            </select>
            <span id={`${idleId}-help`} className={styles.small}>{tc('humanIdle.help')}</span>
          </div>
          {status.coexistenceSync && (
            <>
              <ul className={`${styles.small} ${c.requirements}`} aria-label={tc('sync.title')}>
                <li>{tc('sync.contacts')}: {tc(syncLabel('contacts', status.coexistenceSync))}</li>
                <li>{tc('sync.history')}: {tc(syncLabel('history', status.coexistenceSync))}</li>
              </ul>
              {status.coexistenceSync.canRetry && !planBlocked && !readOnly && onRetrySync && (
                <span className={styles.actions}>
                  <InboxButton loading={retryingSync} onClick={onRetrySync}>
                    {tc('sync.retry')}
                  </InboxButton>
                </span>
              )}
            </>
          )}
        </>
      )}

      {/* web-100: Solo y Starter, sin coexistencia (tampoco con la API conectada): qué es y el candado */}
      {status && planBlocked && !everCoexistence && (
        <>
          <div className={c.locked}>
            <span className={c.lockIcon} aria-hidden="true">
              <Lock size={18} />
            </span>
            <span>
              {tc('description')} <strong className={c.lockedPlan}>{tc('lockedPlan')}</strong>
            </span>
          </div>
          {upgradeLink}
        </>
      )}

      {status && !planBlocked && mode === 'cloud_api' && <span>{tc('cloudApiNote')}</span>}

      {status && !connected && status.coexistenceDisconnection && (
        <>
          <span className={c.badge}>
            <Unplug size={12} aria-hidden="true" />
            {tc('disconnected.title')}
          </span>
          <p role="status">
            {t(coexistenceDisconnectionKey(status.coexistenceDisconnection), { code: status.coexistenceDisconnection.reason ?? '-' })}
            {status.coexistenceDisconnection.at && (
              <span className={styles.small}>{' '}{tc('disconnected.since', { date: new Date(status.coexistenceDisconnection.at).toLocaleDateString(language) })}</span>
            )}
          </p>
          <div className={c.notice}>
            {planBlocked ? (
              <Lock size={14} className={c.noticeIcon} aria-hidden="true" />
            ) : (
              <Info size={14} className={c.noticeIcon} aria-hidden="true" />
            )}
            <span>{tc(planBlocked ? 'planLost.disconnected' : 'disconnected.historyNote')}</span>
          </div>
          {planBlocked && upgradeLink}
          {!planBlocked && !readOnly && (
            <span className={styles.actions}>
              <InboxButton variant="primary" loading={connecting} onClick={onConnect}>
                {tc('disconnected.reconnect')}
              </InboxButton>
            </span>
          )}
          {connecting && step && <Spinner label={step} />}
        </>
      )}

      {status && !planBlocked && !connected && !status.coexistenceDisconnection && (
        <>
          <span>{tc('description')}</span>
          <p className={c.title}>{tc('requirementsTitle')}</p>
          <ul className={`${styles.small} ${c.requirements}`}>
            <li>{tc('reqVersion')}</li>
            <li>{tc('reqNotOnApi')}</li>
            <li>{tc('reqHistory')}</li>
          </ul>
          <div className={c.notice}>
            <Info size={14} className={c.noticeIcon} aria-hidden="true" />
            <span>{tc('handoffNotice')}</span>
          </div>
          {!readOnly && (
            <span className={styles.actions}>
              <InboxButton variant="primary" loading={connecting} onClick={onConnect}>
                {tc('connect')}
              </InboxButton>
            </span>
          )}
          {connecting && step && <Spinner label={step} />}
        </>
      )}
    </ChannelCard>
  );
}
