'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, Copy, PowerOff, Wifi } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useToast } from '@/components/ui/Toast';
import { useTranslation } from '@/hooks/useTranslation';
import Spinner from '@/components/ui/Spinner';
import PageHeader from '@/components/app/PageHeader/PageHeader';
import InboxDialog from '@/components/app/Inbox/InboxDialog';
import InboxSwitch from '@/components/app/Inbox/InboxSwitch';
import AppButton from '@/components/app/AppButton/AppButton';
import {
  PROACTIVE_OBJECTIVES,
  parseAdminPresets,
  validateAdminPresets,
  type ProactiveCadence,
  type ProactiveObjective,
} from '@gensmart/shared';
import CadenceEditor from '@/components/app/AgentEditor/CadenceEditor';
import { parseTrialDays } from './adminFormat';
import styles from './Admin.module.css';

type SettingCategory = 'whatsapp' | 'mastershop' | 'dropi' | 'zendrop' | 'synchroteam' | 'features' | 'other';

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

const CATEGORY_ORDER: SettingCategory[] = ['features', 'whatsapp', 'mastershop', 'dropi', 'zendrop', 'synchroteam', 'other'];
const READ_ONLY_KEYS = new Set<string>(['whatsapp_webhook_url']);
const TRIAL_KEY = 'trial_duration_days';
/** web-99: interruptor global del seguimiento proactivo ('true' / 'false'; sin valor = apagado). */
const PROACTIVE_KEY = 'proactive_followups_enabled';
/** web-99b: tiempos por objetivo (JSON validado con validateCadence; vacío = los del código). */
const PRESETS_KEY = 'proactive_presets';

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
  const [confirmProactiveOff, setConfirmProactiveOff] = useState(false);
  const proactiveTextId = useId();
  const proactiveSwitchRef = useRef<HTMLButtonElement | null>(null);
  const [presets, setPresets] = useState<Record<ProactiveObjective, ProactiveCadence> | null>(null);
  // Cambia al cargar o restaurar, para que los campos de cada editor vuelvan a los valores guardados
  const [presetsVersion, setPresetsVersion] = useState(0);

  const loadSettings = useCallback(async () => {
    try {
      const data = await api.get<SettingMeta[]>('/api/admin/settings/all');
      setSettings(data);
      const values: Record<string, string> = {};
      for (const s of data) values[s.key] = s.is_encrypted ? '' : (s.value ?? '');
      setEditValues(values);
      setPresets(parseAdminPresets(data.find((s) => s.key === PRESETS_KEY)?.value ?? null));
      setPresetsVersion((v) => v + 1);
      setState('ready');
    } catch {
      setState('error');
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const grouped = useMemo(() => {
    const acc: Record<SettingCategory, SettingMeta[]> = { whatsapp: [], mastershop: [], dropi: [], zendrop: [], synchroteam: [], features: [], other: [] };
    for (const s of settings) if (s.key !== TRIAL_KEY) (acc[s.category] ?? acc.other).push(s);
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

  /** web-99: el interruptor se guarda al cambiarlo (apagar pide confirmación). */
  async function saveProactive(next: boolean) {
    setSaving((prev) => ({ ...prev, [PROACTIVE_KEY]: true }));
    try {
      await api.put(`/api/admin/settings/${PROACTIVE_KEY}`, { value: next ? 'true' : 'false' });
      toast.success(next ? t('admin.settings.proactiveOnToast') : t('admin.settings.proactiveOffToast'));
      setConfirmProactiveOff(false);
      await loadSettings();
    } catch {
      toast.error(t('admin.settings.saveError'));
    } finally {
      setSaving((prev) => ({ ...prev, [PROACTIVE_KEY]: false }));
    }
  }

  /** web-99b: guarda los tiempos por objetivo, o los restaura (valor vacío = los del código). */
  async function savePresets(restore: boolean) {
    if (!restore && presets && validateAdminPresets(presets).length) {
      toast.error(t('admin.settings.presetsInvalid'));
      return;
    }
    setSaving((prev) => ({ ...prev, [PRESETS_KEY]: true }));
    try {
      await api.put(`/api/admin/settings/${PRESETS_KEY}`, { value: restore ? '' : JSON.stringify(presets) });
      toast.success(restore ? t('admin.settings.presetsRestored') : t('admin.settings.presetsSaved'));
      await loadSettings();
    } catch (err) {
      toast.error(err instanceof ApiError && err.code === 'INVALID_CADENCE' ? t('admin.settings.presetsInvalid') : t('admin.settings.presetsError'));
    } finally {
      setSaving((prev) => ({ ...prev, [PRESETS_KEY]: false }));
    }
  }

  function presetsRow(s: SettingMeta) {
    if (!presets) return null;
    const invalid = validateAdminPresets(presets).length > 0;
    return (
      <div className={`${styles.settingRow} ${styles.presetsRow}`} key={s.key}>
        <div className={styles.settingName}>
          <span>{t('admin.settings.presetsLabel')}</span>
          <span className={styles.settingHelp}>{t('admin.settings.presetsHelp')}</span>
        </div>
        <div className={styles.presetsGrid}>
          {PROACTIVE_OBJECTIVES.map((obj) => (
            <fieldset key={`${obj}-${presetsVersion}`} className={styles.presetsGroup}>
              <legend className={styles.presetsLegend}>{t(`agentEditor.proactive.objectives.${obj}`)}</legend>
              <CadenceEditor
                compact
                idPrefix={`preset-${obj}`}
                value={presets[obj]}
                onChange={(c) => setPresets((prev) => (prev ? { ...prev, [obj]: c } : prev))}
              />
            </fieldset>
          ))}
          <div className={styles.presetsActions}>
            <AppButton size="sm" fullWidth={false} loading={saving[PRESETS_KEY] ?? false} disabled={invalid} onClick={() => void savePresets(false)}>
              {t('admin.settings.presetsSave')}
            </AppButton>
            <AppButton size="sm" variant="secondary" fullWidth={false} disabled={saving[PRESETS_KEY] ?? false} onClick={() => void savePresets(true)}>
              {t('admin.settings.presetsRestore')}
            </AppButton>
          </div>
        </div>
      </div>
    );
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

  function proactiveRow(s: SettingMeta) {
    const on = (s.value ?? '').trim() === 'true';
    const helpId = 'setting-proactive-help';
    return (
      <div className={styles.settingRow} key={s.key}>
        <div className={styles.settingName}>
          <span id="setting-proactive-label">{t('admin.settings.proactiveLabel')}</span>
          <span id={helpId} className={styles.settingHelp}>
            {t('admin.settings.proactiveHelp')}
          </span>
        </div>
        <div className={styles.settingControl}>
          <span
            ref={(el) => {
              proactiveSwitchRef.current = el?.querySelector('button') ?? null;
            }}
          >
            <InboxSwitch
              id="setting-proactive"
              checked={on}
              label={t('admin.settings.proactiveLabel')}
              describedBy={helpId}
              disabled={saving[PROACTIVE_KEY] ?? false}
              onChange={(next) => {
                if (next) void saveProactive(true);
                else setConfirmProactiveOff(true);
              }}
            />
          </span>
          <span className={`${styles.pill} ${on ? styles.tone_ok : styles.tone_neutral}`}>
            {on ? t('admin.settings.proactiveOn') : t('admin.settings.proactiveOff')}
          </span>
        </div>
      </div>
    );
  }

  function row(s: SettingMeta) {
    if (s.key === PROACTIVE_KEY) return proactiveRow(s);
    if (s.key === PRESETS_KEY) return presetsRow(s);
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

      {confirmProactiveOff && (
        <InboxDialog
          role="alertdialog"
          describedBy={proactiveTextId}
          title={t('admin.settings.proactiveOffTitle')}
          onClose={() => {
            if (!saving[PROACTIVE_KEY]) setConfirmProactiveOff(false);
          }}
          returnFocusRef={proactiveSwitchRef}
          footer={
            <div className={styles.footer}>
              <AppButton
                size="sm"
                variant="secondary"
                fullWidth={false}
                onClick={() => setConfirmProactiveOff(false)}
                disabled={saving[PROACTIVE_KEY] ?? false}
                data-autofocus
              >
                {t('admin.common.cancel')}
              </AppButton>
              <button
                type="button"
                className={`${styles.dangerBtn} ${styles.dangerSolid}`}
                disabled={saving[PROACTIVE_KEY] ?? false}
                onClick={() => void saveProactive(false)}
              >
                <PowerOff size={14} aria-hidden="true" />
                {t('admin.settings.proactiveOffConfirm')}
              </button>
            </div>
          }
        >
          <p id={proactiveTextId} className={styles.dialogText}>
            {t('admin.settings.proactiveOffText')}
          </p>
        </InboxDialog>
      )}
    </>
  );
}
