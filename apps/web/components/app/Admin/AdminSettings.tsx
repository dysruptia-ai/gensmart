'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Copy, Wifi } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useToast } from '@/components/ui/Toast';
import { useTranslation } from '@/hooks/useTranslation';
import Spinner from '@/components/ui/Spinner';
import PageHeader from '@/components/app/PageHeader/PageHeader';
import AppButton from '@/components/app/AppButton/AppButton';
import { parseTrialDays } from './adminFormat';
import styles from './Admin.module.css';

type SettingCategory = 'whatsapp' | 'mastershop' | 'dropi' | 'zendrop' | 'synchroteam' | 'other';

interface SettingMeta {
  key: string;
  description: string | null;
  is_encrypted: boolean;
  has_value: boolean;
  value: string | null;
  category: SettingCategory;
  updated_at: string;
}

interface TokenTestResult {
  valid: boolean;
  appId?: string;
  expiresAt?: string;
  error?: string;
}

const CATEGORY_ORDER: SettingCategory[] = ['whatsapp', 'mastershop', 'dropi', 'zendrop', 'synchroteam', 'other'];
const READ_ONLY_KEYS = new Set<string>(['whatsapp_webhook_url']);
const TRIAL_KEY = 'trial_duration_days';

const ACRONYMS: Record<string, string> = { mcp: 'MCP', api: 'API', id: 'ID', url: 'URL', whatsapp: 'WhatsApp', oauth: 'OAuth' };

function humanizeKey(key: string): string {
  return key
    .split('_')
    .map((part) => {
      const lower = part.toLowerCase();
      return ACRONYMS[lower] ?? lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

export default function AdminSettings() {
  const toast = useToast();
  const { t } = useTranslation();
  const [settings, setSettings] = useState<SettingMeta[]>([]);
  const [editValues, setEditValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [tokenTest, setTokenTest] = useState<TokenTestResult | null>(null);
  const [testing, setTesting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [trialError, setTrialError] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    try {
      const data = await api.get<SettingMeta[]>('/api/admin/settings/all');
      setSettings(data);
      const values: Record<string, string> = {};
      for (const s of data) values[s.key] = s.is_encrypted ? '' : (s.value ?? '');
      setEditValues(values);
      setState('ready');
    } catch {
      setState('error');
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const grouped = useMemo(() => {
    const acc: Record<SettingCategory, SettingMeta[]> = { whatsapp: [], mastershop: [], dropi: [], zendrop: [], synchroteam: [], other: [] };
    for (const s of settings) if (s.key !== TRIAL_KEY) acc[s.category].push(s);
    return acc;
  }, [settings]);
  const trial = settings.find((s) => s.key === TRIAL_KEY);

  async function handleSave(key: string) {
    let value = editValues[key] ?? '';
    if (key === TRIAL_KEY) {
      const days = parseTrialDays(value);
      if (days === null) {
        setTrialError(t('admin.settings.trialInvalid'));
        return;
      }
      setTrialError(null);
      value = String(days);
    } else if (!value) {
      toast.warning(t('admin.settings.emptyValueWarning'));
      return;
    }
    setSaving((prev) => ({ ...prev, [key]: true }));
    try {
      await api.put(`/api/admin/settings/${key}`, { value });
      toast.success(t('admin.settings.saved'));
      await loadSettings();
    } catch (err) {
      if (key === TRIAL_KEY && err instanceof ApiError && err.status === 400) setTrialError(t('admin.settings.trialInvalid'));
      else toast.error(t('admin.settings.saveError'));
    } finally {
      setSaving((prev) => ({ ...prev, [key]: false }));
    }
  }

  async function handleTestToken() {
    setTesting(true);
    setTokenTest(null);
    try {
      setTokenTest(await api.post<TokenTestResult>('/api/admin/settings/test-whatsapp'));
    } catch {
      setTokenTest({ valid: false, error: t('admin.settings.testFailed') });
    } finally {
      setTesting(false);
    }
  }

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* sin permiso: el campo sigue seleccionable */
    }
  }

  const header = <PageHeader title={t('admin.settings.title')} subtitle={t('admin.settings.subtitle')} />;
  if (state !== 'ready') {
    return (
      <>
        {header}
        <div className={styles.body}>
          {state === 'loading' ? (
            <div className={styles.center}>
              <Spinner size="lg" />
            </div>
          ) : (
            <div className={styles.card} role="alert">
              <p className={styles.muted}>{t('admin.settings.loadError')}</p>
              <AppButton size="sm" variant="secondary" fullWidth={false} onClick={() => void loadSettings()}>
                {t('admin.common.retry')}
              </AppButton>
            </div>
          )}
        </div>
      </>
    );
  }

  function row(s: SettingMeta) {
    const readOnly = READ_ONLY_KEYS.has(s.key);
    const encrypted = s.is_encrypted;
    const inputId = `setting-${s.key}`;
    const helpId = `${inputId}-help`;
    return (
      <div className={styles.settingRow} key={s.key}>
        <label className={styles.settingName} htmlFor={inputId}>
          {humanizeKey(s.key)}
          <span id={helpId} className={styles.settingHelp}>
            {readOnly ? t('admin.settings.readOnly') : encrypted ? t('admin.settings.encryptedHelp') : s.description}
          </span>
        </label>
        <div className={styles.settingControl}>
          <input
            id={inputId}
            className={styles.input}
            type={encrypted ? 'password' : 'text'}
            value={editValues[s.key] ?? ''}
            readOnly={readOnly}
            autoComplete="off"
            aria-describedby={helpId}
            placeholder={encrypted ? (s.has_value ? t('admin.settings.configuredPlaceholder') : t('admin.settings.newValuePlaceholder')) : undefined}
            onChange={(e) => setEditValues((prev) => ({ ...prev, [s.key]: e.target.value }))}
          />
          {encrypted && (
            <span className={`${styles.pill} ${s.has_value ? styles.tone_ok : styles.tone_neutral}`}>
              {s.has_value ? t('admin.settings.stored') : t('admin.settings.empty')}
            </span>
          )}
          {readOnly ? (
            <button type="button" className={styles.ghostBtn} onClick={() => void copy(editValues[s.key] ?? '')}>
              {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
              {copied ? t('admin.common.copied') : t('admin.settings.copyUrl')}
            </button>
          ) : (
            <AppButton size="sm" variant="secondary" fullWidth={false} loading={saving[s.key] ?? false} onClick={() => void handleSave(s.key)}>
              {t('admin.settings.save')}
            </AppButton>
          )}
        </div>
      </div>
    );
  }

  return (
    <>
      {header}
      <div className={styles.body}>
        {CATEGORY_ORDER.map((category) => {
          const items = grouped[category];
          if (items.length === 0) return null;
          const headingId = `cat-${category}`;
          return (
            <React.Fragment key={category}>
              <section className={styles.card} aria-labelledby={headingId}>
                <div>
                  <h2 id={headingId} className={styles.cardTitle}>
                    {t(`admin.settings.categories.${category}`)}
                  </h2>
                  <p className={styles.cardHelp}>{t(`admin.settings.catDesc.${category}`)}</p>
                </div>
                <div>{items.map(row)}</div>
                {category === 'whatsapp' && (
                  <div className={styles.settingControl}>
                    <button type="button" className={styles.ghostBtn} disabled={testing} onClick={() => void handleTestToken()}>
                      <Wifi size={14} aria-hidden="true" />
                      {testing ? t('admin.settings.testing') : t('admin.settings.testToken')}
                    </button>
                    <span className={styles.testResult} role="status">
                      {tokenTest && (
                        <span className={`${styles.pill} ${tokenTest.valid ? styles.tone_ok : styles.tone_err}`}>
                          {tokenTest.valid
                            ? t('admin.settings.testValid', { appId: tokenTest.appId ?? '', expiresAt: tokenTest.expiresAt ?? '' })
                            : (tokenTest.error ?? t('admin.settings.testInvalid'))}
                        </span>
                      )}
                    </span>
                  </div>
                )}
              </section>

              {category === 'whatsapp' && trial && (
                <section className={styles.card} aria-labelledby="cat-trial">
                  <h2 id="cat-trial" className={styles.cardTitle}>
                    {t('admin.settings.trialTitle')}
                  </h2>
                  <div className={styles.settingRow}>
                    <label className={styles.settingName} htmlFor="setting-trial">
                      {t('admin.settings.trialLabel')}
                      <span id="setting-trial-help" className={styles.settingHelp}>
                        {t('admin.settings.trialHelp')}
                      </span>
                    </label>
                    <div className={styles.settingControl}>
                      <input
                        id="setting-trial"
                        className={`${styles.input} ${styles.daysInput}`}
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={90}
                        step={1}
                        value={editValues[TRIAL_KEY] ?? ''}
                        aria-describedby={trialError ? 'setting-trial-help setting-trial-error' : 'setting-trial-help'}
                        aria-invalid={trialError ? true : undefined}
                        onChange={(e) => {
                          setTrialError(null);
                          setEditValues((prev) => ({ ...prev, [TRIAL_KEY]: e.target.value }));
                        }}
                      />
                      <span className={styles.muted}>{t('admin.settings.trialUnit')}</span>
                      <AppButton size="sm" variant="secondary" fullWidth={false} loading={saving[TRIAL_KEY] ?? false} onClick={() => void handleSave(TRIAL_KEY)}>
                        {t('admin.settings.save')}
                      </AppButton>
                      {trialError && (
                        <span id="setting-trial-error" className={styles.fieldError} role="alert">
                          {trialError}
                        </span>
                      )}
                    </div>
                  </div>
                </section>
              )}
            </React.Fragment>
          );
        })}
      </div>
    </>
  );
}
