'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage, type SupportedLanguage } from '@/contexts/LanguageContext';
import { useTranslation } from '@/hooks/useTranslation';
import { requestOrgSummaryRefresh } from '@/lib/billingEvents';
import AppButton from '../AppButton/AppButton';
import TextField from '../TextField/TextField';
import Spinner from '@/components/ui/Spinner';
import InboxToast, { type ToastData } from '../Inbox/InboxToast';
import { planLabel } from '../Billing/billingFormat';
import { initials } from '../AppShell/useShellData';
import { useSettingsOrg, type SettingsOrg } from './SettingsContext';
import TimeZonePicker from './TimeZonePicker';
import { formatTimeZone, roleKey, settingsPermissions } from './settingsFormat';
import styles from './Settings.module.css';

/**
 * General (web-58): el negocio (nombre y zona, owner/admin; los miembros lo ven en solo lectura), el plan
 * (solo lectura) y tu perfil (nombre e idioma). Cada bloque se guarda con su propio botón.
 */
export default function GeneralScreen() {
  const { t } = useTranslation();
  const { user, isSuspended, refreshUser } = useAuth();
  const { language, setLanguage } = useLanguage();
  const { org, failed, setOrg } = useSettingsOrg();
  const perms = settingsPermissions(user?.role, false);
  const canEdit = perms.editBusiness && !isSuspended;

  const [toast, setToast] = useState<ToastData | null>(null);
  const notify = (text: string) => setToast({ id: Date.now(), text });

  // Negocio
  const [bizName, setBizName] = useState('');
  const [zone, setZone] = useState('UTC');
  const [bizError, setBizError] = useState<string | undefined>();
  const [savingBiz, setSavingBiz] = useState(false);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  useEffect(() => {
    if (org && loadedFor !== org.id) {
      setLoadedFor(org.id);
      setBizName(org.name);
      setZone(typeof org.settings?.timezone === 'string' && org.settings.timezone ? org.settings.timezone : 'UTC');
    }
  }, [org, loadedFor]);

  // Perfil
  const [myName, setMyName] = useState(user?.name ?? '');
  const [myLang, setMyLang] = useState<SupportedLanguage>(language);
  const [nameError, setNameError] = useState<string | undefined>();
  const [savingProfile, setSavingProfile] = useState(false);
  useEffect(() => setMyName(user?.name ?? ''), [user?.name]);
  useEffect(() => setMyLang(language), [language]);

  if (failed) return <p className={styles.hint}>{t('settings.common.loadFailed')}</p>;
  if (!org || !user) {
    return (
      <div className={styles.loading}>
        <Spinner size="md" />
      </div>
    );
  }

  const bizDirty = bizName !== org.name || zone !== (org.settings?.timezone || 'UTC');
  const profileDirty = myName.trim() !== user.name || myLang !== language;

  async function saveBusiness(e: React.FormEvent) {
    e.preventDefault();
    if (bizName.trim().length < 2) {
      setBizError(t('settings.general.nameError'));
      return;
    }
    setBizError(undefined);
    setSavingBiz(true);
    try {
      const updated = await api.put<SettingsOrg>('/api/organization', { name: bizName.trim(), settings: { timezone: zone } });
      setOrg({ ...updated, settings: updated.settings ?? {}, parent: org!.parent });
      setBizName(updated.name);
      requestOrgSummaryRefresh();
      void refreshUser();
      notify(t('settings.common.saved'));
    } catch (err) {
      notify(err instanceof ApiError && err.status === 403 ? t('settings.common.onlyManagers') : t('settings.common.saveFailed'));
    } finally {
      setSavingBiz(false);
    }
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    const name = myName.trim();
    if (!name) {
      setNameError(t('settings.general.yourNameError'));
      return;
    }
    setNameError(undefined);
    setSavingProfile(true);
    try {
      // Nombre e idioma en una sola llamada; luego el contexto de idioma y la sesión (el riel muestra el nombre).
      await api.put('/api/auth/me', { name, language: myLang });
      if (myLang !== language) setLanguage(myLang);
      await refreshUser();
      notify(t('settings.common.saved'));
    } catch {
      notify(t('settings.common.saveFailed'));
    } finally {
      setSavingProfile(false);
    }
  }

  return (
    <>
      <form className={styles.card} onSubmit={saveBusiness} noValidate>
        <div className={styles.cardTitleBox}>
          <h2 className={styles.cardTitle}>{t('settings.general.business')}</h2>
          <p className={styles.hint}>{t('settings.general.businessHint')}</p>
        </div>
        <div className={styles.grid2}>
          {canEdit ? (
            <>
              <TextField
                className={styles.full}
                label={t('settings.general.name')}
                value={bizName}
                onChange={(e) => setBizName(e.target.value)}
                error={bizError}
                maxLength={255}
                required
              />
              <div className={styles.full}>
                <TimeZonePicker value={zone} onChange={setZone} hint={t('settings.general.timezoneHint')} />
              </div>
            </>
          ) : (
            // web-58b: quien no puede editar (miembro o cuenta suspendida) ve texto, sin buscador ni selector
            <>
              <ReadOnly className={styles.full} label={t('settings.general.name')} value={org.name} />
              <ReadOnly
                className={styles.full}
                label={t('settings.general.timezone')}
                value={formatTimeZone(org.settings?.timezone || 'UTC', language, new Date())}
                hint={t('settings.general.timezoneHint')}
              />
            </>
          )}
        </div>
        {!perms.editBusiness && <p className={styles.small}>{t('settings.common.onlyManagers')}</p>}
        {perms.editBusiness && isSuspended && <p className={styles.small}>{t('settings.common.suspended')}</p>}
        {perms.editBusiness && (
          <div className={styles.actions}>
            <AppButton type="submit" size="sm" loading={savingBiz} disabled={!canEdit || !bizDirty}>
              {t('settings.general.saveBusiness')}
            </AppButton>
          </div>
        )}
      </form>

      <section className={styles.card} aria-labelledby="settings-plan">
        <div className={styles.cardHead}>
          <div className={styles.cardTitleBox}>
            <h2 id="settings-plan" className={styles.cardTitle}>
              {t('settings.general.plan')}
            </h2>
            <p className={styles.hint}>{planLabel(org.plan)}</p>
          </div>
          <Link href="/dashboard/billing" className={styles.link}>
            {t('settings.general.planLink')}
          </Link>
        </div>
      </section>

      <form className={styles.card} onSubmit={saveProfile} noValidate>
        <div className={styles.cardHead}>
          <div className={styles.cardTitleBox}>
            <h2 className={styles.cardTitle}>{t('settings.general.profile')}</h2>
            <p className={styles.hint}>{t('settings.general.profileHint')}</p>
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.avatar} aria-hidden="true">
            {initials(user.name)}
          </span>
          <div className={styles.rowMain}>
            <span className={styles.rowTitle}>{user.name}</span>
            <span className={styles.rowSub}>{t(roleKey(user.role))}</span>
          </div>
        </div>
        <div className={styles.grid2}>
          <TextField
            label={t('settings.general.yourName')}
            help={t('settings.general.yourNameHint')}
            value={myName}
            onChange={(e) => setMyName(e.target.value)}
            error={nameError}
            maxLength={255}
            autoComplete="name"
            required
          />
          <div className={styles.field}>
            <label className={styles.label} htmlFor="settings-lang">
              {t('settings.general.language')}
            </label>
            <select id="settings-lang" className={styles.select} value={myLang} onChange={(e) => setMyLang(e.target.value as SupportedLanguage)}>
              <option value="es">Español</option>
              <option value="en">English</option>
            </select>
          </div>
          <div className={`${styles.field} ${styles.full}`}>
            <span className={styles.label} id="settings-email">
              {t('settings.general.email')}
            </span>
            <div className={styles.readonly} aria-labelledby="settings-email">
              {user.email}
            </div>
            <p className={styles.small}>{t('settings.general.emailHint')}</p>
          </div>
        </div>
        <div className={styles.actions}>
          <AppButton type="submit" size="sm" loading={savingProfile} disabled={!profileDirty}>
            {t('settings.general.saveProfile')}
          </AppButton>
        </div>
      </form>

      <InboxToast toast={toast} onDismiss={() => setToast(null)} />
    </>
  );
}

function ReadOnly({ label, value, hint, className }: { label: string; value: string; hint?: string; className?: string }) {
  return (
    <div className={`${styles.field} ${className ?? ''}`}>
      <span className={styles.label}>{label}</span>
      <div className={styles.readonly}>{value}</div>
      {hint && <p className={styles.small}>{hint}</p>}
    </div>
  );
}
