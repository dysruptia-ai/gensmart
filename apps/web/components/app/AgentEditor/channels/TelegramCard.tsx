'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Unplug } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../../Inbox/InboxButton';
import InboxDialog from '../../Inbox/InboxDialog';
import ChannelCard, { Spinner, type ChannelIssueLite } from './ChannelCard';
import f from '../editorForm.module.css';
import styles from './Channels.module.css';

interface TelegramStatus {
  connected: boolean;
  botId: string | null;
  botUsername: string | null;
  maskedToken: string | null;
}

// <id del bot>:<secreto>, p. ej. 123456789:AAH… — solo una ayuda: el servidor valida con Telegram
const BOT_TOKEN = /^\d{5,}:[A-Za-z0-9_-]{30,}$/;

const ERRORS: Record<string, string> = {
  INVALID_BOT_TOKEN: 'invalidBotToken',
  BOT_ALREADY_CONNECTED: 'botAlreadyConnected',
  TELEGRAM_UNAVAILABLE: 'unavailable',
  WEBHOOK_SET_FAILED: 'webhookSetFailed',
  NOT_CONFIGURED: 'notConfigured',
};

export interface TelegramCardProps {
  agentId: string;
  enabled: boolean;
  readOnly: boolean;
  issue: ChannelIssueLite | null;
  onToggle: (next: boolean) => void;
  onConnectionChange: () => void;
  notify: (text: string) => void;
}

/** Telegram: sin conectar, el token de BotFather; conectado, el nombre del bot y Desconectar. */
export default function TelegramCard({ agentId, enabled, readOnly, issue, onToggle, onConnectionChange, notify }: TelegramCardProps) {
  const { t } = useTranslation();
  const tt = (key: string, values?: Record<string, string | number>) => t(`agentEditor.channels.telegram.${key}`, values);
  const [status, setStatus] = useState<TelegramStatus | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [token, setToken] = useState('');
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const loadStatus = useCallback(() => {
    return api
      .get<TelegramStatus>(`/api/telegram/status/${agentId}`)
      .then((d) => {
        setStatus(d);
        setLoadFailed(false);
      })
      .catch(() => setLoadFailed(true));
  }, [agentId]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const trimmed = token.trim();
  const fieldError = touched && !trimmed ? tt('required') : touched && !BOT_TOKEN.test(trimmed) ? tt('format') : null;

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!trimmed || !BOT_TOKEN.test(trimmed) || connecting) return;
    setConnecting(true);
    setError(null);
    try {
      const data = await api.post<{ botUsername: string | null; botId: string }>('/api/telegram/connect', { agentId, botToken: trimmed });
      // El token sale de memoria apenas queda guardado en el servidor
      setToken('');
      setTouched(false);
      notify(tt('connected', { bot: data.botUsername ? `@${data.botUsername}` : data.botId }));
      onConnectionChange();
      await loadStatus();
    } catch (err) {
      const key = err instanceof ApiError && err.code ? ERRORS[err.code] : undefined;
      setError(key ? tt(`errors.${key}`) : err instanceof ApiError && err.status !== 0 ? err.message : tt('errors.generic'));
    } finally {
      setConnecting(false);
    }
  }

  async function disconnect() {
    setDisconnecting(true);
    try {
      await api.post('/api/telegram/disconnect', { agentId });
      notify(tt('disconnected'));
      setConfirmDisconnect(false);
      onConnectionChange();
      await loadStatus();
    } catch (err) {
      notify(err instanceof ApiError && err.status !== 0 ? err.message : tt('disconnectFailed'));
    } finally {
      setDisconnecting(false);
    }
  }

  const connected = !!status?.connected;
  return (
    <ChannelCard
      id="telegram"
      colorVar="--app-ch-telegram"
      name="Telegram"
      state={!status ? 'loading' : enabled && connected ? 'on' : connected ? 'connected' : 'off'}
      toggle={{ checked: enabled, canTurnOn: connected, readOnly, onChange: onToggle }}
      issue={connected ? issue : null}
    >
      {loadFailed && (
        <p role="alert">
          {tt('loadFailed')}{' '}
          <button type="button" className={styles.issueLink} onClick={() => void loadStatus()}>
            {t('agentEditor.errors.retry')}
          </button>
        </p>
      )}
      {!status && !loadFailed && <Spinner label={t('agentEditor.channels.state.loading')} />}
      {status && connected && (
        <>
          <span className={styles.strong}>{status.botUsername ? `@${status.botUsername}` : status.botId}</span>
          {status.maskedToken && <span className={styles.small}>{tt('tokenInfo', { token: status.maskedToken })}</span>}
          {!readOnly && (
            <span className={styles.actions}>
              <InboxButton icon={Unplug} onClick={() => setConfirmDisconnect(true)}>
                {tt('disconnect')}
              </InboxButton>
            </span>
          )}
        </>
      )}
      {status && !connected && (
        <form className={f.field} onSubmit={(e) => void connect(e)} noValidate>
          <label htmlFor={`tg-token-${agentId}`}>{tt('hint')}</label>
          {!readOnly && (
            <>
              <span className={styles.inlineRow}>
                <input
                  id={`tg-token-${agentId}`}
                  className={f.input}
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="123456789:AAH…"
                  value={token}
                  aria-invalid={!!fieldError || !!error || undefined}
                  aria-describedby={`tg-hint-${agentId}${fieldError || error ? ` tg-err-${agentId}` : ''}`}
                  onChange={(e) => {
                    setToken(e.target.value);
                    setError(null);
                  }}
                  onBlur={() => token && setTouched(true)}
                />
                <InboxButton type="submit" variant="primary" loading={connecting} disabled={!trimmed}>
                  {tt('connect')}
                </InboxButton>
              </span>
              <span id={`tg-hint-${agentId}`} className={f.help}>
                {tt('tokenHint')}
              </span>
              {(fieldError || error) && (
                <span id={`tg-err-${agentId}`} className={f.error} role="alert">
                  {fieldError ?? error}
                </span>
              )}
            </>
          )}
        </form>
      )}

      {confirmDisconnect && (
        <InboxDialog
          title={tt('disconnectTitle')}
          onClose={() => setConfirmDisconnect(false)}
          role="alertdialog"
          describedBy="tg-disconnect-body"
          footer={
            <>
              <InboxButton onClick={() => setConfirmDisconnect(false)} data-autofocus>
                {t('common.cancel')}
              </InboxButton>
              <InboxButton variant="danger" icon={Unplug} loading={disconnecting} onClick={() => void disconnect()}>
                {tt('disconnect')}
              </InboxButton>
            </>
          }
        >
          <p id="tg-disconnect-body">{tt('disconnectBody')}</p>
        </InboxDialog>
      )}
    </ChannelCard>
  );
}
