'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Download } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslation } from '@/hooks/useTranslation';
import { formatOrgTime } from '@/lib/org-time';
import Spinner from '@/components/ui/Spinner';
import AppButton from '../AppButton/AppButton';
import PasswordField from '../PasswordField/PasswordField';
import Notice from '../Notice/Notice';
import InboxDialog from '../Inbox/InboxDialog';
import InboxToast, { type ToastData } from '../Inbox/InboxToast';
import { validTimeZone } from '../Inbox/inboxFormat';
import { formatOrgDate } from '../Billing/billingFormat';
import { useSettingsOrg } from './SettingsContext';
import { daysLeft, normalizeDeletionRequest, settingsPermissions, type DeletionRequest } from './settingsFormat';
import type { SubAccount } from './SubAccountsScreen';
import styles from './Settings.module.css';

interface ExportRequest {
  id: string;
  status: 'queued' | 'processing' | 'completed' | 'failed' | 'expired';
  expires_at: string | null;
  created_at: string;
}

const REASONS = ['tooExpensive', 'notUseful', 'switchingProvider', 'other'] as const;
const POLL_MS = 5000;

/**
 * Datos y cuenta (web-58). Exportar (owner/admin): mismos estados y sondeo cada 5 s; el worker avisa con
 * una notificación a quien la pidió. Eliminar la cuenta, cancelar y eliminar ya: solo la dueña, y no con
 * subcuentas (409 HAS_SUB_ACCOUNTS). Esta pantalla funciona también con la cuenta suspendida
 * (`routes/account.ts` no usa requireActiveSubscription).
 */
export default function DataScreen() {
  const { t, language } = useTranslation();
  const { user, logout } = useAuth();
  const { org } = useSettingsOrg();
  const timeZone = validTimeZone(org?.settings?.timezone);
  const perms = settingsPermissions(user?.role, false);
  const [toast, setToast] = useState<ToastData | null>(null);
  const notify = (text: string) => setToast((prev) => ({ id: (prev?.id ?? 0) + 1, text }));

  // ── Exportar ──
  const [exp, setExp] = useState<ExportRequest | null>(null);
  const [expLoading, setExpLoading] = useState(perms.exportData);
  const [requesting, setRequesting] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const loadExport = useCallback(async () => {
    try {
      setExp(await api.get<ExportRequest | null>('/api/account/export-data/latest'));
    } catch {
      /* sin exportación visible */
    } finally {
      setExpLoading(false);
    }
  }, []);

  useEffect(() => {
    if (perms.exportData) void loadExport();
  }, [perms.exportData, loadExport]);

  const active = exp?.status === 'queued' || exp?.status === 'processing';
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => void loadExport(), POLL_MS);
    return () => clearInterval(id);
  }, [active, loadExport]);

  async function requestExport() {
    setRequesting(true);
    try {
      const d = await api.post<{ id: string; status: 'queued' }>('/api/account/export-data');
      setExp({ id: d.id, status: d.status, expires_at: null, created_at: new Date().toISOString() });
      notify(t('settings.data.export.started'));
    } catch (err) {
      if (err instanceof ApiError && err.code === 'EXPORT_IN_PROGRESS') {
        notify(t('settings.data.export.alreadyQueued'));
        void loadExport();
      } else {
        notify(t('settings.data.export.requestFailed'));
      }
    } finally {
      setRequesting(false);
    }
  }

  async function download(id: string) {
    setDownloading(true);
    try {
      const { blob, filename } = await api.download(`/api/account/export-data/${id}`);
      // La ruta responde 200 con un JSON de estado mientras no se puede descargar
      if (blob.type !== 'application/zip') {
        notify(t('settings.data.export.downloadFailed'));
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename ?? `gensmart-export-${new Date().toISOString().split('T')[0]}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      notify(t('settings.data.export.downloadFailed'));
    } finally {
      setDownloading(false);
    }
  }

  // ── Eliminar ──
  const [deletion, setDeletion] = useState<DeletionRequest | null>(null);
  const [delLoading, setDelLoading] = useState(true);
  const [subCount, setSubCount] = useState<number | null>(null);
  const [dialog, setDialog] = useState<'schedule' | 'now' | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const deleteBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    api
      .get<unknown>('/api/account/delete/status')
      .then((d) => setDeletion(normalizeDeletionRequest(d)))
      .catch(() => undefined)
      .finally(() => setDelLoading(false));
    if (perms.deleteAccount) {
      api
        .get<SubAccount[]>('/api/organization/sub-accounts')
        .then((s) => setSubCount(s.length))
        .catch(() => setSubCount(0));
    }
  }, [perms.deleteAccount]);

  async function cancelDeletion() {
    setCancelling(true);
    try {
      await api.post('/api/account/delete/cancel');
      setDeletion(null);
      notify(t('settings.data.delete.cancelled'));
    } catch {
      notify(t('settings.data.delete.cancelFailed'));
    } finally {
      setCancelling(false);
    }
  }

  const blockedBySubs = (subCount ?? 0) > 0;
  const subsLine = blockedBySubs && (
    <Notice kind="warning">
      {t('settings.data.delete.subAccountsFirst', { count: subCount ?? 0 })}{' '}
      <Link href="/dashboard/settings/sub-accounts" className={styles.link}>
        {t('settings.data.delete.subAccountsLink')}
      </Link>
      .
    </Notice>
  );

  const createdAt = exp ? new Date(exp.created_at) : null;
  const requestedLine =
    createdAt &&
    t('settings.data.export.requestedAt', {
      date: formatOrgDate(createdAt, timeZone, language),
      time: formatOrgTime(createdAt, timeZone, language, {
        zoneLabel: (zone) => (zone === 'UTC' ? t('inbox.when.zoneUtc') : t('inbox.when.zone', { zone })),
      }),
    });

  return (
    <>
      <section className={styles.card} aria-labelledby="export-title">
        <div className={styles.cardTitleBox}>
          <h2 id="export-title" className={styles.cardTitle}>
            {t('settings.data.export.title')}
          </h2>
          <p className={styles.hint}>{t('settings.data.export.hint')}</p>
        </div>

        {!perms.exportData ? (
          <p className={styles.small}>{t('settings.data.export.onlyManagers')}</p>
        ) : expLoading ? (
          <div className={styles.loading}>
            <Spinner size="md" />
          </div>
        ) : active ? (
          <div className={styles.row} role="status">
            <Spinner size="sm" />
            <div className={styles.rowMain}>
              <span className={styles.rowTitle}>{t('settings.data.export.preparing')}</span>
              {requestedLine && <span className={styles.rowSub}>{requestedLine}</span>}
            </div>
          </div>
        ) : exp?.status === 'completed' ? (
          <div className={styles.row}>
            <div className={styles.rowMain}>
              <span className={styles.rowTitle}>{t('settings.data.export.ready')}</span>
              <span className={styles.rowSub}>
                {requestedLine} · {t('settings.data.export.available', { count: daysLeft(exp.expires_at, Date.now()) })}
              </span>
            </div>
            <div className={styles.actions}>
              <AppButton size="sm" variant="secondary" onClick={() => void requestExport()} loading={requesting}>
                {t('settings.data.export.again')}
              </AppButton>
              <AppButton size="sm" onClick={() => void download(exp.id)} loading={downloading}>
                <Download size={16} aria-hidden="true" />
                {t('settings.data.export.download')}
              </AppButton>
            </div>
          </div>
        ) : (
          <div className={`${styles.actions} ${styles.actionsStart}`}>
            {exp?.status === 'failed' && <Notice kind="error">{t('settings.data.export.failed')}</Notice>}
            <AppButton size="sm" onClick={() => void requestExport()} loading={requesting}>
              {t('settings.data.export.request')}
            </AppButton>
          </div>
        )}
        {perms.exportData && <p className={styles.small}>{t('settings.data.export.notify')}</p>}
      </section>

      <section className={`${styles.card} ${styles.danger}`} aria-labelledby="delete-title">
        <div className={styles.cardTitleBox}>
          <h2 id="delete-title" className={styles.cardTitle}>
            {t('settings.data.delete.title')}
          </h2>
          <p className={styles.hint}>{t('settings.data.delete.hint', { name: org?.name ?? '' })}</p>
        </div>
        <ul className={styles.list}>
          <li>{t('settings.data.delete.items.business')}</li>
          <li>{t('settings.data.delete.items.agents')}</li>
          <li>{t('settings.data.delete.items.conversations')}</li>
          <li>{t('settings.data.delete.items.subscription')}</li>
        </ul>

        {delLoading ? (
          <div className={styles.loading}>
            <Spinner size="md" />
          </div>
        ) : deletion ? (
          <>
            <Notice kind="warning">
              {t('settings.data.delete.scheduled', { date: formatOrgDate(deletion.scheduled_at, timeZone, language) })}{' '}
              {perms.deleteAccount && t('settings.data.delete.scheduledHint')}
            </Notice>
            <p className={styles.small}>{t('settings.data.delete.scheduledNext')}</p>
            {perms.deleteAccount ? (
              <div className={`${styles.actions} ${styles.actionsStart}`}>
                <AppButton size="sm" variant="secondary" onClick={() => void cancelDeletion()} loading={cancelling}>
                  {t('settings.data.delete.cancel')}
                </AppButton>
                <AppButton ref={deleteBtnRef} size="sm" className={styles.dangerBtn} onClick={() => setDialog('now')}>
                  {t('settings.data.delete.now')}
                </AppButton>
              </div>
            ) : (
              <p className={styles.small}>{t('settings.data.delete.onlyOwner')}</p>
            )}
          </>
        ) : !perms.deleteAccount ? (
          <p className={styles.small}>{t('settings.data.delete.onlyOwner')}</p>
        ) : subCount === null ? (
          <div className={styles.loading}>
            <Spinner size="sm" />
          </div>
        ) : blockedBySubs ? (
          subsLine
        ) : (
          <div className={`${styles.actions} ${styles.actionsStart}`}>
            <AppButton ref={deleteBtnRef} size="sm" className={styles.dangerBtn} onClick={() => setDialog('schedule')}>
              {t('settings.data.delete.button')}
            </AppButton>
            <span className={styles.small}>{t('settings.data.delete.ownerNote')}</span>
          </div>
        )}
      </section>

      {dialog && (
        <DeleteDialog
          mode={dialog}
          returnFocusRef={deleteBtnRef}
          subCount={subCount ?? 0}
          onClose={() => setDialog(null)}
          onHasSubAccounts={(n) => {
            setSubCount(n);
            setDialog(null);
          }}
          onScheduled={(d) => {
            setDeletion(d);
            setDialog(null);
            notify(t('settings.data.delete.scheduledToast'));
          }}
          onDeleted={async () => {
            await logout();
            window.location.href = '/';
          }}
        />
      )}
      <InboxToast toast={toast} onDismiss={() => setToast(null)} />
    </>
  );
}

function DeleteDialog({
  mode,
  subCount,
  onClose,
  onScheduled,
  onDeleted,
  onHasSubAccounts,
  returnFocusRef,
}: {
  mode: 'schedule' | 'now';
  subCount: number;
  onClose: () => void;
  onScheduled: (d: DeletionRequest | null) => void;
  onDeleted: () => Promise<void>;
  onHasSubAccounts: (n: number) => void;
  returnFocusRef: React.RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation();
  const [password, setPassword] = useState('');
  const [reason, setReason] = useState('');
  const [reasonText, setReasonText] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      if (mode === 'schedule') {
        const r = reason === 'other' ? reasonText.trim() : reason;
        const raw = await api.post<unknown>('/api/account/delete', { password, reason: r || undefined });
        // Ya está programado en la API: si la respuesta no trae fecha, se relee el estado (nunca un error falso)
        const d =
          normalizeDeletionRequest(raw) ??
          normalizeDeletionRequest(await api.get<unknown>('/api/account/delete/status').catch(() => null));
        onScheduled(d);
      } else {
        await api.post('/api/account/delete/confirm', { password });
        await onDeleted();
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'HAS_SUB_ACCOUNTS') {
        // Aunque la pantalla no las vio, la API dice que hay: el mismo texto que antes de abrir
        const fresh = await api.get<SubAccount[]>('/api/organization/sub-accounts').catch(() => null);
        onHasSubAccounts(Math.max(1, fresh?.length ?? subCount));
        return;
      }
      setError(
        err instanceof ApiError && err.code === 'INVALID_PASSWORD'
          ? t('settings.data.delete.wrongPassword')
          : mode === 'schedule'
            ? t('settings.data.delete.failed')
            : t('settings.data.delete.nowFailed')
      );
      setBusy(false);
    }
  }

  const now = mode === 'now';
  return (
    <InboxDialog
      title={now ? t('settings.data.delete.nowTitle') : t('settings.data.delete.dialogTitle')}
      onClose={onClose}
      role="alertdialog"
      describedBy="acct-delete-text"
      returnFocusRef={returnFocusRef}
      footer={
        <>
          <AppButton variant="secondary" size="sm" onClick={onClose}>
            {t('settings.common.cancel')}
          </AppButton>
          <AppButton size="sm" type="submit" form="acct-delete" className={styles.dangerBtn} loading={busy} disabled={!password}>
            {now ? t('settings.data.delete.nowSubmit') : t('settings.data.delete.submit')}
          </AppButton>
        </>
      }
    >
      <form id="acct-delete" className={styles.dlg} onSubmit={submit}>
        <p id="acct-delete-text" className={styles.hint}>
          {now ? t('settings.data.delete.nowText') : t('settings.data.delete.dialogText')}
        </p>
        {!now && (
          <div className={styles.field}>
            <label className={styles.label} htmlFor="acct-reason">
              {t('settings.data.delete.reason')}
            </label>
            <select id="acct-reason" className={styles.select} value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">{t('settings.data.delete.reasonNone')}</option>
              {REASONS.map((r) => (
                <option key={r} value={r}>
                  {t(`settings.data.delete.reasons.${r}`)}
                </option>
              ))}
            </select>
          </div>
        )}
        {!now && reason === 'other' && (
          <div className={styles.field}>
            <label className={styles.label} htmlFor="acct-reason-text">
              {t('settings.data.delete.reasonOther')}
            </label>
            <textarea id="acct-reason-text" className={styles.textarea} value={reasonText} maxLength={500} onChange={(e) => setReasonText(e.target.value)} />
          </div>
        )}
        <PasswordField
          label={t('settings.data.delete.password')}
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
