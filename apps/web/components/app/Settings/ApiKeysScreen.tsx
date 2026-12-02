'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PLAN_LIMITS } from '@gensmart/shared';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslation } from '@/hooks/useTranslation';
import Spinner from '@/components/ui/Spinner';
import AppButton from '../AppButton/AppButton';
import PasswordField from '../PasswordField/PasswordField';
import InboxDialog from '../Inbox/InboxDialog';
import InboxToast, { type ToastData } from '../Inbox/InboxToast';
import { useSettingsOrg } from './SettingsContext';
import { settingsPermissions } from './settingsFormat';
import styles from './Settings.module.css';

interface ApiKeysData {
  openai_key: string | null;
  anthropic_key: string | null;
  hasOpenaiKey: boolean;
  hasAnthropicKey: boolean;
}

type Provider = 'openai' | 'anthropic';
const PROVIDERS: { id: Provider; name: string; placeholder: string }[] = [
  { id: 'openai', name: 'OpenAI', placeholder: 'sk-proj-…' },
  { id: 'anthropic', name: 'Anthropic', placeholder: 'sk-ant-…' },
];

/**
 * Claves de IA propias (web-58, solo Enterprise y owner/admin): una tarjeta por proveedor con la clave
 * enmascarada que da la API (no hay fecha de guardado), Guardar, Probar, Cambiar y Quitar. El resultado de
 * "Probar" vale solo en esta visita (la API no lo guarda).
 */
export default function ApiKeysScreen() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { org } = useSettingsOrg();
  const plan = org?.plan as keyof typeof PLAN_LIMITS | undefined;
  const enterprise = !!plan && !!PLAN_LIMITS[plan]?.byoApiKey;
  const perms = settingsPermissions(user?.role, enterprise);
  const [data, setData] = useState<ApiKeysData | null>(null);
  const [failed, setFailed] = useState(false);
  const [toast, setToast] = useState<ToastData | null>(null);
  const notify = (text: string) => setToast((prev) => ({ id: (prev?.id ?? 0) + 1, text }));

  // Se vuelve a pedir subiendo `version` (después de cada cambio).
  const [version, setVersion] = useState(0);
  const load = useCallback(async () => setVersion((v) => v + 1), []);
  useEffect(() => {
    if (!perms.apiKeys) return;
    let alive = true;
    api
      .get<ApiKeysData>('/api/organization/api-keys')
      .then((result) => {
        if (alive) setData(result);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [version, perms.apiKeys]);

  const head = (
    <div className={styles.cardTitleBox}>
      <h2 className={styles.cardTitle}>{t('settings.apiKeys.title')}</h2>
      <p className={styles.hint}>{t('settings.apiKeys.hint')}</p>
    </div>
  );

  if (!org) {
    return (
      <div className={styles.loading}>
        <Spinner size="md" />
      </div>
    );
  }
  if (!enterprise || !perms.apiKeys) {
    return (
      <section className={styles.card}>
        {head}
        <p className={styles.small}>{enterprise ? t('settings.apiKeys.onlyManagers') : t('settings.nav.apiKeysUpsell')}</p>
      </section>
    );
  }

  return (
    <>
      <section className={styles.card}>{head}</section>
      {failed ? (
        <p className={styles.hint}>{t('settings.common.loadFailed')}</p>
      ) : !data ? (
        <div className={styles.loading}>
          <Spinner size="md" />
        </div>
      ) : (
        PROVIDERS.map((p) => (
          <ProviderCard
            key={p.id}
            provider={p}
            mask={p.id === 'openai' ? data.openai_key : data.anthropic_key}
            stored={p.id === 'openai' ? data.hasOpenaiKey : data.hasAnthropicKey}
            reload={load}
            notify={notify}
          />
        ))
      )}
      <InboxToast toast={toast} onDismiss={() => setToast(null)} />
    </>
  );
}

function ProviderCard({
  provider,
  mask,
  stored,
  reload,
  notify,
}: {
  provider: { id: Provider; name: string; placeholder: string };
  mask: string | null;
  stored: boolean;
  reload: () => Promise<void>;
  notify: (text: string) => void;
}) {
  const { t } = useTranslation();
  const { isSuspended } = useAuth();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<'ok' | 'bad' | null>(null);
  const [removeOpen, setRemoveOpen] = useState(false);
  const showInput = !stored || editing;
  const field = provider.id === 'openai' ? 'openai_key' : 'anthropic_key';

  async function save() {
    if (!value.trim()) {
      notify(t('settings.apiKeys.enterFirst'));
      return;
    }
    setSaving(true);
    try {
      await api.put('/api/organization/api-keys', { [field]: value.trim() });
      setValue('');
      setEditing(false);
      setResult(null);
      notify(t('settings.apiKeys.saved'));
      await reload();
    } catch {
      notify(t('settings.apiKeys.saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  async function test() {
    const key = showInput ? value.trim() : '';
    if (!key && !stored) {
      notify(t('settings.apiKeys.enterFirst'));
      return;
    }
    setTesting(true);
    try {
      await api.post('/api/organization/api-keys/test', { type: provider.id, key: key || undefined });
      setResult('ok');
    } catch {
      setResult('bad');
    } finally {
      setTesting(false);
    }
  }

  async function remove() {
    try {
      await api.put('/api/organization/api-keys', { [field]: '' });
      setRemoveOpen(false);
      setResult(null);
      notify(t('settings.apiKeys.removed'));
      await reload();
    } catch {
      notify(t('settings.apiKeys.removeFailed'));
    }
  }

  return (
    <section className={styles.card} aria-label={provider.name}>
      <div className={styles.cardHead}>
        <h3 className={styles.cardTitle}>{provider.name}</h3>
        <div className={`${styles.actions} ${styles.actionsStart}`}>
          <span className={`${styles.pill} ${stored ? styles.ok : ''}`}>
            {stored ? t('settings.apiKeys.stored', { mask: mask ?? '****' }) : t('settings.apiKeys.none')}
          </span>
          {result && (
            <span className={`${styles.pill} ${result === 'ok' ? styles.ok : styles.bad}`} role="status">
              {result === 'ok' ? t('settings.apiKeys.works') : t('settings.apiKeys.failedTest')}
            </span>
          )}
        </div>
      </div>

      {showInput && (
        <PasswordField
          label={t('settings.apiKeys.key', { provider: provider.name })}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setResult(null);
          }}
          placeholder={provider.placeholder}
          autoComplete="new-password"
          showLabel={t('access.field.show')}
          hideLabel={t('access.field.hide')}
          showAria={t('settings.apiKeys.show')}
          hideAria={t('settings.apiKeys.hide')}
          disabled={isSuspended}
        />
      )}

      <div className={`${styles.actions} ${styles.actionsStart}`}>
        <AppButton size="sm" variant="secondary" onClick={() => void test()} loading={testing}>
          {t('settings.apiKeys.test')}
        </AppButton>
        {showInput ? (
          <>
            <AppButton size="sm" onClick={() => void save()} loading={saving} disabled={isSuspended || !value.trim()}>
              {t('settings.apiKeys.save')}
            </AppButton>
            {editing && (
              <AppButton size="sm" variant="secondary" onClick={() => { setEditing(false); setValue(''); setResult(null); }}>
                {t('settings.common.cancel')}
              </AppButton>
            )}
          </>
        ) : (
          <>
            <AppButton size="sm" variant="secondary" onClick={() => setEditing(true)} disabled={isSuspended}>
              {t('settings.apiKeys.change')}
            </AppButton>
            <AppButton size="sm" variant="secondary" className={styles.dangerBtn} onClick={() => setRemoveOpen(true)} disabled={isSuspended}>
              {t('settings.apiKeys.remove')}
            </AppButton>
          </>
        )}
      </div>
      {isSuspended && <p className={styles.small}>{t('settings.common.suspended')}</p>}

      {removeOpen && (
        <InboxDialog
          title={t('settings.apiKeys.removeTitle', { provider: provider.name })}
          onClose={() => setRemoveOpen(false)}
          role="alertdialog"
          describedBy={`rm-${provider.id}`}
          footer={
            <>
              <AppButton variant="secondary" size="sm" onClick={() => setRemoveOpen(false)} data-autofocus>
                {t('settings.common.cancel')}
              </AppButton>
              <AppButton size="sm" className={styles.dangerBtn} onClick={() => void remove()}>
                {t('settings.apiKeys.remove')}
              </AppButton>
            </>
          }
        >
          <p id={`rm-${provider.id}`} className={styles.hint}>
            {t('settings.apiKeys.removeText', { provider: provider.name })}
          </p>
        </InboxDialog>
      )}
    </section>
  );
}
