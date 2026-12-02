'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, ShieldCheck, ShieldOff } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslation } from '@/hooks/useTranslation';
import AppButton from '../AppButton/AppButton';
import TextField from '../TextField/TextField';
import PasswordField from '../PasswordField/PasswordField';
import Notice from '../Notice/Notice';
import InboxDialog from '../Inbox/InboxDialog';
import InboxToast, { type ToastData } from '../Inbox/InboxToast';
import { roleKey } from './settingsFormat';
import styles from './Settings.module.css';
import sec from './SecurityScreen.module.css';

type Step = 'idle' | 'setup' | 'backup';
const RESEND_WAIT_S = 60;

/**
 * Seguridad (web-58): verificación en dos pasos (mismas rutas y estados que antes, en pasos numerados),
 * cambiar la contraseña con el enlace de `forgot-password` y tu acceso (correo y rol traducido).
 */
export default function SecurityScreen() {
  const { t } = useTranslation();
  const { user, refreshUser } = useAuth();
  const [toast, setToast] = useState<ToastData | null>(null);
  const notify = (text: string) => setToast({ id: Date.now(), text });

  // 2 pasos
  const [enabled, setEnabled] = useState(!!user?.totpEnabled);
  useEffect(() => setEnabled(!!user?.totpEnabled), [user?.totpEnabled]);
  const [step, setStep] = useState<Step>('idle');
  const [qr, setQr] = useState('');
  const [secret, setSecret] = useState('');
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [backup, setBackup] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  const [disableOpen, setDisableOpen] = useState(false);
  const disableBtnRef = useRef<HTMLButtonElement>(null);

  async function startSetup() {
    setBusy(true);
    try {
      const d = await api.post<{ secret: string; qrCode: string }>('/api/auth/2fa/setup');
      setQr(d.qrCode);
      setSecret(d.secret);
      setCode('');
      setCodeError(undefined);
      setStep('setup');
    } catch {
      notify(t('settings.security.twoFA.setupFailed'));
    } finally {
      setBusy(false);
    }
  }

  async function activate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setCodeError(undefined);
    try {
      const d = await api.post<{ backupCodes: string[] }>('/api/auth/2fa/enable', { secret, code });
      setBackup(d.backupCodes);
      setStep('backup');
      setEnabled(true);
      await refreshUser();
    } catch {
      setCodeError(t('settings.security.twoFA.invalidCode'));
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setStep('idle');
    setQr('');
    setSecret('');
    setCode('');
    setBackup([]);
  }

  function copyAll() {
    void navigator.clipboard.writeText(backup.join('\n')).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  // Contraseña
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  async function sendLink() {
    if (!user) return;
    setSending(true);
    try {
      // La respuesta es siempre la misma (no dice si el correo existe ni si se pasó del límite).
      await api.post('/api/auth/forgot-password', { email: user.email });
      setSent(true);
      setWait(RESEND_WAIT_S);
    } catch {
      notify(t('settings.security.password.failed'));
    } finally {
      setSending(false);
    }
  }

  const formattedSecret = secret.replace(/(.{4})/g, '$1 ').trim();

  return (
    <>
      <section className={styles.card} aria-labelledby="twofa-title">
        <div className={styles.cardHead}>
          <div className={styles.cardTitleBox}>
            <h2 id="twofa-title" className={styles.cardTitle}>
              {t('settings.security.twoFA.title')}
            </h2>
            <p className={styles.hint}>{t('settings.security.twoFA.hint')}</p>
          </div>
          <span className={`${styles.pill} ${step === 'setup' ? styles.info : enabled ? styles.ok : ''}`}>
            {step === 'setup' ? t('settings.security.twoFA.activating') : enabled ? t('settings.security.twoFA.on') : t('settings.security.twoFA.off')}
          </span>
        </div>

        {step === 'idle' && (
          <div className={`${styles.actions} ${styles.actionsStart}`}>
            {enabled ? (
              <AppButton ref={disableBtnRef} size="sm" variant="secondary" onClick={() => setDisableOpen(true)}>
                <ShieldOff size={16} aria-hidden="true" />
                {t('settings.security.twoFA.disable')}
              </AppButton>
            ) : (
              <>
                <AppButton size="sm" onClick={() => void startSetup()} loading={busy}>
                  <ShieldCheck size={16} aria-hidden="true" />
                  {t('settings.security.twoFA.enable')}
                </AppButton>
                <p className={styles.small}>{t('settings.security.twoFA.backupNote')}</p>
              </>
            )}
          </div>
        )}

        {step === 'setup' && (
          <div className={sec.setup}>
            {/* eslint-disable-next-line @next/next/no-img-element -- data URL del QR que da la API */}
            <img src={qr} alt={t('settings.security.twoFA.qrAlt')} className={sec.qr} width={168} height={168} />
            <ol className={sec.steps}>
              <li className={sec.step}>
                <h3 className={sec.stepTitle}>{t('settings.security.twoFA.step1')}</h3>
                <p className={styles.small}>{t('settings.security.twoFA.step1Hint')}</p>
                <p className={styles.small}>
                  {t('settings.security.twoFA.manual')} <code className={sec.secret}>{formattedSecret}</code>
                </p>
              </li>
              <li className={sec.step}>
                <form onSubmit={activate} className={styles.dlg}>
                  <h3 className={sec.stepTitle}>{t('settings.security.twoFA.step2')}</h3>
                  <TextField
                    label={t('settings.security.twoFA.code')}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    error={codeError}
                    autoFocus
                  />
                  <div className={`${styles.actions} ${styles.actionsStart}`}>
                    <AppButton size="sm" type="submit" loading={busy} disabled={code.length !== 6}>
                      {t('settings.security.twoFA.activate')}
                    </AppButton>
                    <AppButton size="sm" variant="secondary" onClick={reset}>
                      {t('settings.common.cancel')}
                    </AppButton>
                  </div>
                  <p className={styles.small}>{t('settings.security.twoFA.backupNote')}</p>
                </form>
              </li>
            </ol>
          </div>
        )}

        {step === 'backup' && (
          <div className={styles.dlg}>
            <h3 className={sec.stepTitle}>{t('settings.security.twoFA.backupTitle')}</h3>
            <Notice kind="warning">{t('settings.security.twoFA.backupWarning')}</Notice>
            <ul className={sec.codes}>
              {backup.map((c) => (
                <li key={c}>
                  <code>{c}</code>
                </li>
              ))}
            </ul>
            <div className={`${styles.actions} ${styles.actionsStart}`}>
              <AppButton size="sm" variant="secondary" onClick={copyAll}>
                {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
                {copied ? t('settings.security.twoFA.copied') : t('settings.security.twoFA.copyAll')}
              </AppButton>
              <AppButton size="sm" onClick={reset}>
                {t('settings.security.twoFA.saved')}
              </AppButton>
            </div>
          </div>
        )}
      </section>

      <section className={styles.card} aria-labelledby="pwd-title">
        <div className={styles.cardTitleBox}>
          <h2 id="pwd-title" className={styles.cardTitle}>
            {t('settings.security.password.title')}
          </h2>
          <p className={styles.hint}>{t('settings.security.password.hint', { email: user?.email ?? '' })}</p>
        </div>
        <div className={`${styles.actions} ${styles.actionsStart}`}>
          <AppButton size="sm" variant="secondary" onClick={() => void sendLink()} loading={sending} disabled={wait > 0}>
            {t('settings.security.password.send')}
          </AppButton>
          {wait > 0 && <span className={styles.small}>{t('settings.security.password.wait', { s: wait })}</span>}
        </div>
        {sent && <Notice kind="success">{t('settings.security.password.sent')}</Notice>}
        <p className={styles.small}>{t('settings.security.password.sessions')}</p>
      </section>

      <section className={styles.card} aria-labelledby="access-title">
        <h2 id="access-title" className={styles.cardTitle}>
          {t('settings.security.access.title')}
        </h2>
        <dl className={sec.access}>
          <dt>{t('settings.security.access.email')}</dt>
          <dd>{user?.email}</dd>
          <dt>{t('settings.security.access.role')}</dt>
          <dd>{t(roleKey(user?.role))}</dd>
        </dl>
      </section>

      {disableOpen && (
        <DisableDialog
          returnFocusRef={disableBtnRef}
          onClose={() => setDisableOpen(false)}
          onDone={() => {
            setDisableOpen(false);
            setEnabled(false);
            reset();
            notify(t('settings.security.twoFA.disabled'));
            void refreshUser();
          }}
        />
      )}
      <InboxToast toast={toast} onDismiss={() => setToast(null)} />
    </>
  );
}

function DisableDialog({
  onClose,
  onDone,
  returnFocusRef,
}: {
  onClose: () => void;
  onDone: () => void;
  returnFocusRef: React.RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await api.post('/api/auth/2fa/disable', { password });
      onDone();
    } catch {
      setError(t('settings.security.twoFA.disableFailed'));
      setBusy(false);
    }
  }
  return (
    <InboxDialog
      title={t('settings.security.twoFA.disableTitle')}
      onClose={onClose}
      returnFocusRef={returnFocusRef}
      footer={
        <>
          <AppButton variant="secondary" size="sm" onClick={onClose}>
            {t('settings.common.cancel')}
          </AppButton>
          <AppButton size="sm" type="submit" form="twofa-disable" className={styles.dangerBtn} loading={busy} disabled={!password}>
            {t('settings.security.twoFA.disableSubmit')}
          </AppButton>
        </>
      }
    >
      <form id="twofa-disable" className={styles.dlg} onSubmit={submit}>
        <p className={styles.hint}>{t('settings.security.twoFA.disableText')}</p>
        <PasswordField
          label={t('settings.security.twoFA.password')}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          error={error}
          showLabel={t('access.field.show')}
          hideLabel={t('access.field.hide')}
          showAria={t('access.field.showPassword')}
          hideAria={t('access.field.hidePassword')}
          data-autofocus
        />
      </form>
    </InboxDialog>
  );
}
