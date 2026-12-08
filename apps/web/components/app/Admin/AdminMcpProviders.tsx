'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { EyeOff, Pencil, Plus } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useToast } from '@/components/ui/Toast';
import { useTranslation } from '@/hooks/useTranslation';
import Spinner from '@/components/ui/Spinner';
import PageHeader from '@/components/app/PageHeader/PageHeader';
import AppButton from '@/components/app/AppButton/AppButton';
import InboxDialog from '@/components/app/Inbox/InboxDialog';
import McpProviderPanel from './McpProviderPanel';
import type { ProviderProfile } from './mcpForm';
import styles from './Admin.module.css';

export default function AdminMcpProviders() {
  const { t } = useTranslation();
  const toast = useToast();
  const [providers, setProviders] = useState<ProviderProfile[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  // undefined: cerrado; null: nuevo; un perfil: editar
  const [editing, setEditing] = useState<ProviderProfile | null | undefined>(undefined);
  const [hiding, setHiding] = useState<ProviderProfile | null>(null);
  const [hideBusy, setHideBusy] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  const hideTextId = 'mcp-hide-text';

  const load = useCallback(async () => {
    try {
      const data = await api.get<{ providers: ProviderProfile[] }>('/api/admin/mcp-providers');
      setProviders(data.providers);
      setState('ready');
    } catch {
      setState('error');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function confirmHide() {
    if (!hiding) return;
    setHideBusy(true);
    try {
      await api.delete(`/api/admin/mcp-providers/${hiding.id}`);
      toast.success(t('admin.mcp.hidden_ok'));
      setHiding(null);
      setEditing(undefined);
      await load();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('admin.mcp.hideError'));
    } finally {
      setHideBusy(false);
    }
  }

  const visible = providers.filter((p) => p.is_active).length;

  return (
    <>
      <PageHeader
        title={t('admin.mcp.title')}
        subtitle={state === 'ready' ? t('admin.mcp.subtitle', { total: providers.length, visible }) : undefined}
        actions={
          <AppButton ref={addRef} size="sm" fullWidth={false} onClick={() => setEditing(null)}>
            <Plus size={15} aria-hidden="true" /> {t('admin.mcp.add')}
          </AppButton>
        }
      />
      <div className={styles.body}>
        <p className={styles.legend}>{t('admin.mcp.intro')}</p>
        <section className={`${styles.card} ${styles.cardFlush}`} aria-label={t('admin.mcp.title')}>
          {state === 'loading' ? (
            <div className={styles.center}>
              <Spinner size="md" />
            </div>
          ) : state === 'error' ? (
            <div className={styles.empty} role="alert">
              <p>{t('admin.common.loadError')}</p>
              <AppButton size="sm" variant="secondary" fullWidth={false} onClick={() => void load()}>
                {t('admin.common.retry')}
              </AppButton>
            </div>
          ) : providers.length === 0 ? (
            <p className={styles.empty}>{t('admin.mcp.empty')}</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">{t('admin.mcp.colProvider')}</th>
                    <th scope="col">{t('admin.mcp.colMatch')}</th>
                    <th scope="col">{t('admin.mcp.colHow')}</th>
                    <th scope="col">{t('admin.mcp.colState')}</th>
                    <th scope="col">
                      <span className="gsSr">{t('admin.mcp.edit', { name: '' })}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {providers.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <b>{p.name}</b>
                        <code className={`${styles.sub} ${styles.mono}`}>{p.id}</code>
                      </td>
                      <td className={styles.mono}>{p.match_url_pattern}</td>
                      <td>{t(`admin.mcp.strategies.${p.match_strategy}`)}</td>
                      <td>
                        <span className={`${styles.pill} ${p.is_active ? styles.tone_ok : styles.tone_neutral}`}>
                          {p.is_active ? t('admin.mcp.inCatalog') : t('admin.mcp.hidden')}
                        </span>
                      </td>
                      <td>
                        <span className={styles.settingControl}>
                          <button type="button" className={styles.iconBtn} onClick={() => setEditing(p)} aria-label={t('admin.mcp.edit', { name: p.name })}>
                            <Pencil size={14} aria-hidden="true" />
                          </button>
                          {p.is_active && (
                            <button
                              type="button"
                              className={styles.iconBtn}
                              onClick={() => setHiding(p)}
                              aria-label={`${t('admin.mcp.hide')}: ${p.name}`}
                              title={t('admin.mcp.hide')}
                            >
                              <EyeOff size={14} aria-hidden="true" />
                            </button>
                          )}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {editing !== undefined && (
        <McpProviderPanel
          key={editing?.id ?? 'new'}
          profile={editing}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            setEditing(undefined);
            void load();
          }}
          onHide={(p) => setHiding(p)}
          returnFocusRef={addRef}
        />
      )}

      {hiding && (
        <InboxDialog
          role="alertdialog"
          describedBy={hideTextId}
          title={t('admin.mcp.hideDialog', { name: hiding.name })}
          onClose={() => {
            if (!hideBusy) setHiding(null);
          }}
          returnFocusRef={addRef}
          footer={
            <div className={styles.footer}>
              <AppButton size="sm" variant="secondary" fullWidth={false} onClick={() => setHiding(null)} disabled={hideBusy} data-autofocus>
                {t('admin.common.cancel')}
              </AppButton>
              <button type="button" className={`${styles.dangerBtn} ${styles.dangerSolid}`} disabled={hideBusy} onClick={() => void confirmHide()}>
                <EyeOff size={14} aria-hidden="true" />
                {t('admin.mcp.hide')}
              </button>
            </div>
          }
        >
          <p id={hideTextId} className={styles.dialogText}>
            {t('admin.mcp.hideText')}
          </p>
        </InboxDialog>
      )}
    </>
  );
}
