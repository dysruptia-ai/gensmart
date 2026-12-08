'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Unplug } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../../Inbox/InboxButton';
import InboxDialog from '../../Inbox/InboxDialog';
import ChannelCard, { Spinner, type ChannelIssueLite } from './ChannelCard';
import { FACEBOOK_APP_ID, getFB, useFacebookSdk } from './facebookSdk';
import { fbLoginEmbeddedSignup } from './fbLogin';
import f from '../editorForm.module.css';
import styles from './Channels.module.css';

export type MetaPageChannel = 'facebook' | 'instagram';

interface MetaStatus {
  connected: boolean;
  pageId?: string | null;
  pageName?: string | null;
  instagramId?: string | null;
  instagramUsername?: string | null;
}

interface Option {
  id: string;
  name: string;
}

/** Lo que cambia entre Messenger e Instagram (rutas, configuración de Meta y códigos de error). */
const CHANNEL = {
  facebook: {
    api: 'messenger',
    configId: process.env['NEXT_PUBLIC_FACEBOOK_CONFIG_ID_MESSENGER'] ?? '',
    name: 'Messenger',
    colorVar: '--app-ch-messenger',
    selection: 'page',
    selectedKey: 'selectedPageId',
    errors: {
      NO_PAGES_FOUND: 'noPages',
      PAGE_LIST_FAILED: 'listFailed',
      PAGE_ALREADY_CONNECTED: 'alreadyConnected',
    } as Record<string, string>,
  },
  instagram: {
    api: 'instagram',
    configId: process.env['NEXT_PUBLIC_FACEBOOK_CONFIG_ID_INSTAGRAM'] ?? '',
    name: 'Instagram',
    colorVar: '--app-ch-instagram',
    selection: 'account',
    selectedKey: 'selectedInstagramId',
    errors: {
      NO_INSTAGRAM_ACCOUNTS_FOUND: 'noAccounts',
      ACCOUNT_LIST_FAILED: 'listFailed',
      ACCOUNT_ALREADY_CONNECTED: 'alreadyConnected',
      MESSAGING_DISABLED: 'messagingDisabled',
    } as Record<string, string>,
  },
} as const;

const COMMON_ERRORS: Record<string, string> = {
  SIGNUP_SESSION_EXPIRED: 'sessionExpired',
  SIGNUP_SESSION_UNAVAILABLE: 'sessionUnavailable',
  PLAN_LIMIT: 'planLimit',
  INVALID_SELECTION: 'invalidSelection',
  INVALID_FB_TOKEN: 'invalidFbToken',
  CODE_EXCHANGE_FAILED: 'codeExchangeFailed',
  WEBHOOK_SUBSCRIBE_FAILED: 'webhookSubscribeFailed',
  NOT_CONFIGURED: 'notConfigured',
};

export interface MetaPageCardProps {
  channel: MetaPageChannel;
  agentId: string;
  enabled: boolean;
  readOnly: boolean;
  issue: ChannelIssueLite | null;
  onToggle: (next: boolean) => void;
  onConnectionChange: () => void;
  notify: (text: string) => void;
}

/** Messenger o Instagram: conectado (página o @cuenta) con Desconectar; sin conectar, Conectar con Facebook. */
export default function MetaPageCard({ channel, agentId, enabled, readOnly, issue, onToggle, onConnectionChange, notify }: MetaPageCardProps) {
  const { t } = useTranslation();
  const c = CHANNEL[channel];
  const tm = (key: string, values?: Record<string, string | number>) => t(`agentEditor.channels.meta.${key}`, { channel: c.name, ...values });
  useFacebookSdk();

  const [status, setStatus] = useState<MetaStatus | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const [options, setOptions] = useState<Option[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const submitting = useRef(false);
  const canSignup = !!FACEBOOK_APP_ID && !!c.configId;

  const loadStatus = useCallback(() => {
    return api
      .get<MetaStatus>(`/api/${c.api}/status/${agentId}`)
      .then((d) => {
        setStatus(d);
        setLoadFailed(false);
      })
      .catch(() => setLoadFailed(true));
  }, [agentId, c.api]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  function errorText(err: unknown): string {
    if (!(err instanceof ApiError)) return tm('errors.generic');
    const key = (err.code && (c.errors[err.code] ?? COMMON_ERRORS[err.code])) || null;
    if (err.code === 'SIGNUP_SESSION_EXPIRED' || err.code === 'INVALID_SELECTION') {
      setOptions([]);
      setSessionId(null);
    }
    return key ? tm(`errors.${key}`) : err.message || tm('errors.generic');
  }

  function submit(body: Record<string, string>) {
    if (submitting.current) return;
    submitting.current = true;
    api
      .post<{ requiresSelection?: string; options?: Option[]; signupSessionId?: string; pageName?: string; instagramUsername?: string }>(
        `/api/${c.api}/embedded-signup-complete`,
        body
      )
      .then((data) => {
        if (data.requiresSelection === c.selection) {
          setOptions(data.options ?? []);
          setSessionId(data.signupSessionId ?? null);
          return;
        }
        setOptions([]);
        setSessionId(null);
        notify(tm('connected'));
        onConnectionChange();
        return loadStatus();
      })
      .catch((err: unknown) => notify(errorText(err)))
      .finally(() => {
        submitting.current = false;
        setBusy(false);
        setStep(null);
      });
  }

  function connect() {
    if (!canSignup || busy || submitting.current) return;
    const FB = getFB();
    if (!FB) {
      notify(tm('sdkNotLoaded'));
      return;
    }
    setBusy(true);
    // Callbacks comunes: el SDK no acepta funciones asíncronas en el callback
    fbLoginEmbeddedSignup(
      FB,
      c.configId,
      function (accessToken) {
        if (!accessToken) {
          setBusy(false);
          notify(tm('abort'));
          return;
        }
        setStep(tm('connecting'));
        submit({ agentId, fbToken: accessToken });
      },
      { responseType: 'token' }
    );
  }

  function choose(id: string) {
    if (!sessionId) return;
    setBusy(true);
    setStep(tm('connecting'));
    const session = sessionId;
    setOptions([]);
    submit({ agentId, signupSessionId: session, [c.selectedKey]: id });
  }

  async function disconnect() {
    setDisconnecting(true);
    try {
      await api.delete(`/api/${c.api}/disconnect/${agentId}`);
      notify(tm('disconnected'));
      setConfirmDisconnect(false);
      onConnectionChange();
      await loadStatus();
    } catch (err) {
      notify(err instanceof ApiError && err.status !== 0 ? err.message : tm('disconnectFailed'));
    } finally {
      setDisconnecting(false);
    }
  }

  const connected = !!status?.connected;
  const who =
    channel === 'instagram'
      ? status?.instagramUsername
        ? tm('instagramWho', { user: `@${status.instagramUsername}` })
        : (status?.instagramId ?? '')
      : (status?.pageName ?? status?.pageId ?? '');
  const connectButton = canSignup ? (
    <InboxButton variant={connected ? 'ghost' : 'primary'} loading={busy} onClick={connect}>
      {connected ? t('agentEditor.channels.issue.reconnect') : tm('connect')}
    </InboxButton>
  ) : null;

  return (
    <ChannelCard
      id={channel}
      colorVar={c.colorVar}
      name={c.name}
      state={!status ? 'loading' : enabled && connected ? 'on' : connected ? 'connected' : 'off'}
      toggle={{ checked: enabled, canTurnOn: connected, readOnly, onChange: onToggle }}
      issue={connected ? issue : null}
      onReconnect={!readOnly && canSignup ? connect : undefined}
    >
      {loadFailed && (
        <p role="alert">
          {tm('loadFailed')}{' '}
          <button type="button" className={styles.issueLink} onClick={() => void loadStatus()}>
            {t('agentEditor.errors.retry')}
          </button>
        </p>
      )}
      {!status && !loadFailed && <Spinner label={t('agentEditor.channels.state.loading')} />}
      {status && connected && (
        <>
          <span className={styles.strong}>{who}</span>
          {!readOnly && (
            <span className={styles.actions}>
              {issue && connectButton}
              <InboxButton icon={Unplug} onClick={() => setConfirmDisconnect(true)}>
                {tm('disconnect')}
              </InboxButton>
            </span>
          )}
        </>
      )}
      {status && !connected && (
        <>
          <span>{tm(`description.${channel}`)}</span>
          {!readOnly && (canSignup ? <span className={styles.actions}>{connectButton}</span> : <span className={styles.small}>{tm('unavailable')}</span>)}
          {step && <Spinner label={step} />}
          {options.length > 0 && (
            <div className={f.field}>
              <span className={f.label}>{tm(`select.${channel}`)}</span>
              <div className={styles.options}>
                {options.map((o) => (
                  <button key={o.id} type="button" className={styles.option} disabled={busy} onClick={() => choose(o.id)}>
                    <span>{o.name}</span>
                    <span className={styles.optionMeta}>{o.id}</span>
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={styles.issueLink}
                onClick={() => {
                  setOptions([]);
                  setSessionId(null);
                }}
              >
                {t('common.cancel')}
              </button>
            </div>
          )}
        </>
      )}

      {confirmDisconnect && (
        <InboxDialog
          title={tm('disconnectTitle')}
          onClose={() => setConfirmDisconnect(false)}
          role="alertdialog"
          describedBy={`${channel}-disconnect-body`}
          footer={
            <>
              <InboxButton onClick={() => setConfirmDisconnect(false)} data-autofocus>
                {t('common.cancel')}
              </InboxButton>
              <InboxButton variant="danger" icon={Unplug} loading={disconnecting} onClick={() => void disconnect()}>
                {tm('disconnect')}
              </InboxButton>
            </>
          }
        >
          <p id={`${channel}-disconnect-body`}>{tm('disconnectBody')}</p>
        </InboxDialog>
      )}
    </ChannelCard>
  );
}
