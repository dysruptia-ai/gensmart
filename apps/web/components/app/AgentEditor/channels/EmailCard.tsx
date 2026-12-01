'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Save, Unplug } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../../Inbox/InboxButton';
import InboxDialog from '../../Inbox/InboxDialog';
import InboxSwitch from '../../Inbox/InboxSwitch';
import Notice from '../../Notice/Notice';
import ChannelCard, { Spinner } from './ChannelCard';
import f from '../editorForm.module.css';
import styles from './Channels.module.css';

type Separator = 'colon' | 'equals' | 'both';

interface EmailStatus {
  connected: boolean;
  inboundAddress: string;
  replyFromName: string;
  signature: string;
  autoReplyEnabled: boolean;
  autoReplyText: string;
  formFieldSeparator: Separator;
  serverConfigured: boolean;
}

export interface EmailCardProps {
  agentId: string;
  enabled: boolean;
  readOnly: boolean;
  onToggle: (next: boolean) => void;
  onConnectionChange: () => void;
  notify: (text: string) => void;
}

/**
 * Correo: cada agente tiene una dirección propia (in.gensmart…) a la que se reenvían los correos. Se activa en
 * «Configurar» (dirección, firma, respuesta automática y formato de formularios); activarlo lo enciende.
 */
export default function EmailCard({ agentId, enabled, readOnly, onToggle, onConnectionChange, notify }: EmailCardProps) {
  const { t } = useTranslation();
  const te = (key: string, values?: Record<string, string | number>) => t(`agentEditor.channels.email.${key}`, values);
  const [status, setStatus] = useState<EmailStatus | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [howOpen, setHowOpen] = useState(false);
  const [fromName, setFromName] = useState('');
  const [signature, setSignature] = useState('');
  const [autoReply, setAutoReply] = useState(false);
  const [autoReplyText, setAutoReplyText] = useState('');
  const [separator, setSeparator] = useState<Separator>('colon');
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const loadStatus = useCallback(() => {
    return api
      .get<EmailStatus>(`/api/email/status/${agentId}`)
      .then((d) => {
        setStatus(d);
        setLoadFailed(false);
        setFromName(d.replyFromName);
        setSignature(d.signature);
        setAutoReply(d.autoReplyEnabled);
        setAutoReplyText(d.autoReplyText);
        setSeparator(d.formFieldSeparator ?? 'colon');
      })
      .catch(() => setLoadFailed(true));
  }, [agentId]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const autoReplyMissing = autoReply && !autoReplyText.trim();

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (autoReplyMissing || saving) return;
    setSaving(true);
    setFormError(null);
    const wasConnected = !!status?.connected;
    try {
      await api.post('/api/email/connect', {
        agentId,
        replyFromName: fromName.trim(),
        signature,
        autoReplyEnabled: autoReply,
        autoReplyText: autoReplyText.trim(),
        formFieldSeparator: separator,
      });
      notify(wasConnected ? te('saved') : te('activated'));
      setTouched(false);
      setOpen(false);
      // Activar lo agrega a los canales del agente (lo hace la API)
      if (!wasConnected) onConnectionChange();
      await loadStatus();
    } catch (err) {
      setFormError(
        err instanceof ApiError && err.code === 'NOT_CONFIGURED'
          ? te('notConfigured')
          : err instanceof ApiError && err.status !== 0
            ? err.message
            : te('failed')
      );
    } finally {
      setSaving(false);
    }
  }

  async function disconnect() {
    setDisconnecting(true);
    try {
      await api.post('/api/email/disconnect', { agentId });
      notify(te('disconnected'));
      setConfirmDisconnect(false);
      setOpen(false);
      onConnectionChange();
      await loadStatus();
    } catch (err) {
      notify(err instanceof ApiError && err.status !== 0 ? err.message : te('failed'));
    } finally {
      setDisconnecting(false);
    }
  }

  async function copy() {
    if (!status) return;
    try {
      await navigator.clipboard.writeText(status.inboundAddress);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      notify(te('copyFailed'));
    }
  }

  // web-52b: los dos usos del canal, el aviso de remitentes bloqueados y los pasos. Se ve antes de activar
  // (como producción, donde la explicación estaba siempre a la vista) en «Cómo funciona», y en Configurar.
  const howContent = (
    <>
      {/* web-52b: los dos usos del canal y el aviso de remitentes bloqueados (como producción) */}
      <div className={f.field}>
        <span className={f.label}>{te('howTitle')}</span>
        <ul className={styles.useCases}>
          <li className={styles.useCase}>
            <b className={styles.strong}>{te('useCaseDirectTitle')}</b>
            <span>{te('useCaseDirectDesc')}</span>
          </li>
          <li className={styles.useCase}>
            <b className={styles.strong}>{te('useCaseFormTitle')}</b>
            <span>{te('useCaseFormDesc')}</span>
          </li>
        </ul>
        <Notice kind="warning">{te('noreplyWarning')}</Notice>
      </div>
      <ol className={styles.small}>
        <li>{te('step1')}</li>
        <li>{te('step2')}</li>
        <li>{te('step3')}</li>
      </ol>
    </>
  );

  const connected = !!status?.connected;
  return (
    <ChannelCard
      id="email"
      colorVar="--app-ch-email"
      name={te('title')}
      state={!status ? 'loading' : enabled && connected ? 'on' : connected ? 'connected' : 'off'}
      toggle={{ checked: enabled, canTurnOn: connected, readOnly, onChange: onToggle }}
    >
      {loadFailed && (
        <p role="alert">
          {te('loadFailed')}{' '}
          <button type="button" className={styles.issueLink} onClick={() => void loadStatus()}>
            {t('agentEditor.errors.retry')}
          </button>
        </p>
      )}
      {!status && !loadFailed && <Spinner label={t('agentEditor.channels.state.loading')} />}
      {status && (
        <>
          <span>
            {connected ? (
              <>
                {te('forwardTo')} <b className={styles.strong}>{status.inboundAddress}</b>
              </>
            ) : (
              te('description')
            )}
          </span>
          {!status.serverConfigured && <span className={styles.small}>{te('notConfigured')}</span>}
          <span className={styles.small}>{te('settingsLine')}</span>
          <span className={styles.actions}>
            {!readOnly && (
              <InboxButton variant={connected ? 'ghost' : 'primary'} onClick={() => setOpen(true)}>
                {connected ? te('configure') : te('activate')}
              </InboxButton>
            )}
            <button type="button" className={styles.issueLink} onClick={() => setHowOpen(true)}>
              {te('howLink')}
            </button>
          </span>
        </>
      )}

      {open && status && (
        <InboxDialog
          title={te('dialogTitle')}
          onClose={() => setOpen(false)}
          wide
          footer={
            <>
              {connected && (
                <InboxButton icon={Unplug} onClick={() => setConfirmDisconnect(true)}>
                  {te('disconnect')}
                </InboxButton>
              )}
              <InboxButton onClick={() => setOpen(false)}>{t('common.cancel')}</InboxButton>
              <InboxButton variant="primary" icon={Save} loading={saving} disabled={!status.serverConfigured} type="submit" form="email-channel-form">
                {connected ? te('save') : te('activate')}
              </InboxButton>
            </>
          }
        >
          <form id="email-channel-form" className={f.stack} onSubmit={(e) => void save(e)} noValidate>
            <div className={f.field}>
              <span className={f.label}>{te('address')}</span>
              <span className={styles.inlineRow}>
                <code className={styles.code}>{status.inboundAddress}</code>
                <InboxButton icon={copied ? Check : Copy} onClick={() => void copy()}>
                  {copied ? te('copied') : te('copy')}
                </InboxButton>
              </span>
              <span className={f.help}>{te('addressHint')}</span>
            </div>
            {howContent}
            <label className={f.field}>
              <span className={f.label}>{te('fromName')}</span>
              <input className={f.input} value={fromName} maxLength={60} onChange={(e) => setFromName(e.target.value)} />
              <span className={f.help}>{te('fromNameHint')}</span>
            </label>
            <label className={f.field}>
              <span className={f.label}>{te('signature')}</span>
              <textarea className={f.textarea} rows={3} maxLength={1000} value={signature} onChange={(e) => setSignature(e.target.value)} />
              <span className={f.help}>{te('signatureHint')}</span>
            </label>
            <label className={f.field}>
              <span className={f.label}>{te('separator')}</span>
              <select className={f.select} value={separator} onChange={(e) => setSeparator(e.target.value as Separator)}>
                <option value="colon">{te('separatorColon')}</option>
                <option value="equals">{te('separatorEquals')}</option>
                <option value="both">{te('separatorBoth')}</option>
              </select>
              <span className={f.help}>{te('separatorHint')}</span>
            </label>
            <div className={f.switchRow}>
              <span>
                {te('autoReply')}
                <span className={f.help}> · {te('autoReplyHint')}</span>
              </span>
              <InboxSwitch checked={autoReply} label={te('autoReply')} onChange={setAutoReply} />
            </div>
            {autoReply && (
              <label className={f.field}>
                <span className={f.label}>{te('autoReplyText')}</span>
                <textarea
                  className={f.textarea}
                  rows={3}
                  maxLength={2000}
                  value={autoReplyText}
                  aria-invalid={(touched && autoReplyMissing) || undefined}
                  onChange={(e) => setAutoReplyText(e.target.value)}
                />
                {touched && autoReplyMissing && <span className={f.error}>{te('autoReplyRequired')}</span>}
              </label>
            )}
            {formError && (
              <p className={f.error} role="alert">
                {formError}
              </p>
            )}
          </form>
        </InboxDialog>
      )}

      {howOpen && status && (
        <InboxDialog
          title={te('howDialogTitle')}
          onClose={() => setHowOpen(false)}
          wide
          footer={
            <>
              <InboxButton onClick={() => setHowOpen(false)}>{t('common.close')}</InboxButton>
              {!readOnly && !connected && (
                <InboxButton
                  variant="primary"
                  onClick={() => {
                    setHowOpen(false);
                    setOpen(true);
                  }}
                >
                  {te('activate')}
                </InboxButton>
              )}
            </>
          }
        >
          <div className={f.stack}>
            <div className={f.field}>
              <span className={f.label}>{te('address')}</span>
              <code className={styles.code}>{status.inboundAddress}</code>
            </div>
            {howContent}
          </div>
        </InboxDialog>
      )}

      {confirmDisconnect && (
        <InboxDialog
          title={te('disconnectTitle')}
          onClose={() => setConfirmDisconnect(false)}
          role="alertdialog"
          describedBy="email-disconnect-body"
          footer={
            <>
              <InboxButton onClick={() => setConfirmDisconnect(false)} data-autofocus>
                {t('common.cancel')}
              </InboxButton>
              <InboxButton variant="danger" icon={Unplug} loading={disconnecting} onClick={() => void disconnect()}>
                {te('disconnect')}
              </InboxButton>
            </>
          }
        >
          <p id="email-disconnect-body">{te('disconnectBody')}</p>
        </InboxDialog>
      )}
    </ChannelCard>
  );
}
