'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, Copy, LogIn, Plus, Trash2 } from 'lucide-react';
import { planLimitsOf } from '@gensmart/shared';
import { api, ApiError, setAccessToken } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslation } from '@/hooks/useTranslation';
import Spinner from '@/components/ui/Spinner';
import AppButton from '../AppButton/AppButton';
import TextField from '../TextField/TextField';
import InboxDialog from '../Inbox/InboxDialog';
import InboxToast, { type ToastData } from '../Inbox/InboxToast';
import { validTimeZone } from '../Inbox/inboxFormat';
import { formatCount, planLabel } from '../Billing/billingFormat';
import { useSettingsOrg } from './SettingsContext';
import { confirmMatches, formatMonthYear, settingsPermissions, subAccountLimit } from './settingsFormat';
import styles from './Settings.module.css';

export interface SubAccount {
  id: string;
  childOrgId: string;
  label: string;
  name: string;
  plan: string;
  /** web-60: mensajes de la subcuenta en el mes (se suman al plan de esta cuenta). */
  messagesThisMonth?: number;
  created_at: string;
}

/**
 * Subcuentas (web-58): cuántas lleva y cuántas permite el plan, crear, entrar (sesión completa en la hija:
 * al recargar sigue ahí) y eliminar escribiendo el nombre. Crear, entrar y eliminar: owner/admin.
 */
export default function SubAccountsScreen() {
  const { t, language } = useTranslation();
  const { user, isSuspended } = useAuth();
  const { org } = useSettingsOrg();
  const timeZone = validTimeZone(org?.settings?.timezone);
  const perms = settingsPermissions(user?.role, false);

  const [items, setItems] = useState<SubAccount[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [toast, setToast] = useState<ToastData | null>(null);
  const notify = (text: string) => setToast((prev) => ({ id: (prev?.id ?? 0) + 1, text }));
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<SubAccount | null>(null);
  const [entering, setEntering] = useState<string | null>(null);
  const createRef = useRef<HTMLButtonElement>(null);

  // Se vuelve a pedir subiendo `version` (después de cada cambio).
  const [version, setVersion] = useState(0);
  const load = useCallback(async () => setVersion((v) => v + 1), []);
  useEffect(() => {
    let alive = true;
    api
      .get<SubAccount[]>('/api/organization/sub-accounts')
      .then((result) => {
        if (alive) setItems(result);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [version]);

  async function enter(s: SubAccount) {
    setEntering(s.childOrgId);
    try {
      const r = await api.post<{ accessToken: string }>(`/api/organization/sub-accounts/${s.childOrgId}/switch`);
      setAccessToken(r.accessToken);
      window.location.replace('/dashboard');
    } catch {
      notify(t('settings.subAccounts.enterFailed'));
      setEntering(null);
    }
  }

  if (failed) return <p className={styles.hint}>{t('settings.common.loadFailed')}</p>;
  if (!org || !items) {
    return (
      <div className={styles.loading}>
        <Spinner size="md" />
      </div>
    );
  }

  const max = subAccountLimit(planLimitsOf(org.plan).subAccounts);
  const allowed = max === null || max > 0;
  const atLimit = max !== null && items.length >= max;
  const canAct = perms.manageSubAccounts && !isSuspended;

  return (
    <>
      <section className={styles.card} aria-labelledby="subs-title">
        <div className={styles.cardHead}>
          <div className={styles.cardTitleBox}>
            <h2 id="subs-title" className={styles.cardTitle}>
              {t('settings.subAccounts.title')}
            </h2>
            <p className={styles.hint}>{t('settings.subAccounts.hint')}</p>
          </div>
          {perms.manageSubAccounts && allowed && (
            <AppButton ref={createRef} size="sm" onClick={() => setCreating(true)} disabled={!canAct || atLimit}>
              <Plus size={16} aria-hidden="true" />
              {t('settings.subAccounts.create')}
            </AppButton>
          )}
        </div>

        {allowed ? (
          <p className={styles.small}>
            {max === null
              ? t('settings.subAccounts.countUnlimited', { n: items.length, plan: planLabel(org.plan) })
              : t('settings.subAccounts.count', { n: items.length, max, plan: planLabel(org.plan) })}
            {atLimit && perms.manageSubAccounts && <> {t('settings.subAccounts.limitReached')}</>}
          </p>
        ) : (
          <p className={styles.small}>
            {t('settings.subAccounts.notInPlan', { plan: planLabel(org.plan) })}{' '}
            <Link href="/dashboard/billing" className={styles.link}>
              {t('settings.subAccounts.seePlans')}
            </Link>
          </p>
        )}
        {!perms.manageSubAccounts && <p className={styles.small}>{t('settings.subAccounts.onlyManagers')}</p>}
        {perms.manageSubAccounts && isSuspended && <p className={styles.small}>{t('settings.common.suspended')}</p>}

        {items.length === 0 ? (
          allowed && <p className={styles.hint}>{t('settings.subAccounts.empty')}</p>
        ) : (
          <ul className={styles.rows}>
            {items.map((s) => (
              <li key={s.id} className={styles.row}>
                <div className={styles.rowMain}>
                  <span className={styles.rowTitle}>{s.name}</span>
                  <span className={styles.rowSub}>
                    {t('settings.subAccounts.meta', {
                      label: s.label,
                      count: s.messagesThisMonth ?? 0,
                      n: formatCount(s.messagesThisMonth ?? 0, language),
                      date: formatMonthYear(s.created_at, timeZone, language),
                    })}
                  </span>
                </div>
                {perms.manageSubAccounts && (
                  <div className={styles.actions}>
                    <AppButton size="sm" variant="secondary" onClick={() => void enter(s)} loading={entering === s.childOrgId} disabled={!canAct}>
                      <LogIn size={15} aria-hidden="true" />
                      {entering === s.childOrgId ? t('settings.subAccounts.entering') : t('settings.subAccounts.enter')}
                    </AppButton>
                    <button
                      type="button"
                      className={styles.iconBtn}
                      onClick={() => setDeleting(s)}
                      disabled={!canAct}
                      aria-label={t('settings.subAccounts.delete', { name: s.name })}
                      title={t('settings.subAccounts.delete', { name: s.name })}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {allowed && (
        <section className={styles.card} aria-labelledby="subs-about">
          <h2 id="subs-about" className={styles.cardTitle}>
            {t('settings.subAccounts.aboutTitle')}
          </h2>
          <ul className={styles.list}>
            <li>{t('settings.subAccounts.aboutSwitch')}</li>
            <li>{t('settings.subAccounts.aboutPlan')}</li>
            <li>{t('settings.subAccounts.aboutDelete')}</li>
          </ul>
        </section>
      )}

      {creating && (
        <CreateDialog
          returnFocusRef={createRef}
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            notify(t('settings.subAccounts.created'));
            void load();
          }}
        />
      )}
      {deleting && (
        <DeleteDialog
          sub={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            notify(t('settings.subAccounts.deleted'));
            void load();
          }}
        />
      )}
      <InboxToast toast={toast} onDismiss={() => setToast(null)} />
    </>
  );
}

function CreateDialog({
  onClose,
  onCreated,
  returnFocusRef,
}: {
  onClose: () => void;
  onCreated: () => void;
  returnFocusRef: React.RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [label, setLabel] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await api.post('/api/organization/sub-accounts', { name: name.trim(), label: label.trim() });
      onCreated();
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'PLAN_LIMIT_EXCEEDED' ? t('settings.subAccounts.limitReached') : t('settings.subAccounts.createFailed'));
      setBusy(false);
    }
  }

  return (
    <InboxDialog
      title={t('settings.subAccounts.createTitle')}
      onClose={onClose}
      returnFocusRef={returnFocusRef}
      footer={
        <>
          <AppButton variant="secondary" size="sm" onClick={onClose}>
            {t('settings.common.cancel')}
          </AppButton>
          <AppButton size="sm" type="submit" form="sub-create" loading={busy} disabled={name.trim().length < 2 || !label.trim()}>
            {t('settings.subAccounts.createSubmit')}
          </AppButton>
        </>
      }
    >
      <form id="sub-create" className={styles.dlg} onSubmit={submit}>
        <TextField label={t('settings.subAccounts.name')} value={name} onChange={(e) => setName(e.target.value)} maxLength={255} required data-autofocus />
        <TextField
          label={t('settings.subAccounts.label')}
          help={t('settings.subAccounts.labelHint')}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          maxLength={100}
          error={error}
          required
        />
      </form>
    </InboxDialog>
  );
}

function DeleteDialog({ sub, onClose, onDeleted }: { sub: SubAccount; onClose: () => void; onDeleted: () => void }) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const ok = confirmMatches(typed, sub.name);

  // web-77: copiar el nombre exacto (con espacios, mayúsculas o signos que cuesta escribir)
  function copyName() {
    void navigator.clipboard
      .writeText(sub.name)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => undefined);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ok) return;
    setBusy(true);
    setError(undefined);
    try {
      await api.delete(`/api/organization/sub-accounts/${sub.childOrgId}`, { confirmName: typed.trim() });
      onDeleted();
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'CONFIRMATION_REQUIRED' ? t('settings.subAccounts.deleteMismatch') : t('settings.subAccounts.deleteFailed'));
      setBusy(false);
    }
  }

  return (
    <InboxDialog
      title={t('settings.subAccounts.deleteTitle', { name: sub.name })}
      onClose={onClose}
      role="alertdialog"
      describedBy="sub-delete-text"
      footer={
        <>
          <AppButton variant="secondary" size="sm" onClick={onClose}>
            {t('settings.common.cancel')}
          </AppButton>
          <AppButton size="sm" type="submit" form="sub-delete" className={styles.dangerBtn} loading={busy} disabled={!ok}>
            {t('settings.subAccounts.deleteSubmit')}
          </AppButton>
        </>
      }
    >
      <form id="sub-delete" className={styles.dlg} onSubmit={submit}>
        <p id="sub-delete-text" className={styles.hint}>
          {t('settings.subAccounts.deleteText', { name: sub.name })}
        </p>
        <div className={styles.copyRow}>
          <code className={styles.copyName}>{sub.name}</code>
          <AppButton variant="secondary" size="sm" type="button" onClick={copyName}>
            {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
            {copied ? t('settings.subAccounts.nameCopied') : t('settings.subAccounts.copyName')}
          </AppButton>
          <span className={styles.srOnly} role="status" aria-live="polite">
            {copied ? t('settings.subAccounts.nameCopied') : ''}
          </span>
        </div>
        <TextField
          label={t('settings.subAccounts.deleteType', { name: sub.name })}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          error={error}
          autoComplete="off"
          data-autofocus
        />
      </form>
    </InboxDialog>
  );
}
