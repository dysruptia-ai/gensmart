'use client';

import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { EyeOff, Plus, Trash2, X } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useToast } from '@/components/ui/Toast';
import { useTranslation } from '@/hooks/useTranslation';
import { trapTab } from '@/lib/focus-trap';
import AppButton from '@/components/app/AppButton/AppButton';
import {
  EMPTY_AUTO_ROW,
  EMPTY_FORM,
  EMPTY_USER_ROW,
  MATCH_STRATEGIES,
  fromForm,
  providerSchema,
  toForm,
  type AutoHeaderRow,
  type ProviderForm,
  type ProviderProfile,
  type UserHeaderRow,
} from './mcpForm';
import styles from './Admin.module.css';

interface Props {
  /** `null`: proveedor nuevo. */
  profile: ProviderProfile | null;
  onClose: () => void;
  onSaved: () => void;
  onHide: (p: ProviderProfile) => void;
  returnFocusRef: React.RefObject<HTMLElement | null>;
}

/** Panel lateral para crear y editar un proveedor: atrapa el foco, Esc cierra y devuelve el foco. */
export default function McpProviderPanel({ profile, onClose, onSaved, onHide, returnFocusRef }: Props) {
  const { t } = useTranslation();
  const toast = useToast();
  const [form, setForm] = useState<ProviderForm>(profile ? toForm(profile) : EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const uid = useId();
  const editing = profile !== null;

  const openerRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!openerRef.current) openerRef.current = document.activeElement as HTMLElement | null;
  }, []);
  useEffect(() => {
    panelRef.current?.querySelector<HTMLElement>('input:not([readonly]), select, textarea')?.focus();
    const ret = returnFocusRef;
    return () => {
      const opener = openerRef.current;
      const target = opener && opener.isConnected ? opener : ret.current;
      requestAnimationFrame(() => target?.focus());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al abrir y cerrar
  }, []);

  // Esc cierra aunque el foco todavía no haya entrado al panel. Un diálogo encima (Ocultar) frena su
  // propio Escape con stopPropagation, así que aquí solo llega si el panel está arriba.
  const closeRef = useRef(onClose);
  const savingRef = useRef(saving);
  useLayoutEffect(() => {
    closeRef.current = onClose;
    savingRef.current = saving;
  });
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      if (!savingRef.current) closeRef.current();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const set = <K extends keyof ProviderForm>(k: K, v: ProviderForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setAuto = (i: number, patch: Partial<AutoHeaderRow>) =>
    setForm((f) => ({ ...f, autoHeaders: f.autoHeaders.map((h, j) => (j === i ? { ...h, ...patch } : h)) }));
  const setUser = (i: number, patch: Partial<UserHeaderRow>) =>
    setForm((f) => ({ ...f, userHeaders: f.userHeaders.map((h, j) => (j === i ? { ...h, ...patch } : h)) }));

  async function save() {
    const parsed = providerSchema.safeParse(fromForm(form));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(t('admin.mcp.invalid', { field: issue?.path.join(' › ') ?? '', message: issue?.message ?? '' }));
      return;
    }
    setError(null);
    setSaving(true);
    try {
      if (editing) {
        const { id: _id, ...body } = parsed.data;
        void _id;
        await api.put(`/api/admin/mcp-providers/${profile.id}`, body);
        toast.success(t('admin.mcp.updated'));
      } else {
        await api.post('/api/admin/mcp-providers', parsed.data);
        toast.success(t('admin.mcp.created'));
      }
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('admin.mcp.saveError'));
    } finally {
      setSaving(false);
    }
  }

  const f = (name: string) => `${uid}-${name}`;

  return (
    <div
      className={styles.panelScrim}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div
        ref={panelRef}
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') trapTab(e, panelRef.current);
        }}
      >
        <header className={styles.panelHead}>
          <h2 id={titleId} className={styles.panelTitle}>
            {editing ? profile.name : t('admin.mcp.newTitle')}
          </h2>
          <button type="button" className={styles.iconBtn} onClick={onClose} aria-label={t('admin.common.close')}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className={styles.panelBody}>
          <label className={styles.field}>
            {t('admin.mcp.id')}
            <input
              className={styles.input}
              value={form.id}
              readOnly={editing}
              onChange={(e) => set('id', e.target.value)}
              placeholder="mastershop"
              aria-describedby={f('id-help')}
            />
            <span id={f('id-help')} className={styles.fieldHelp}>
              {t('admin.mcp.idHelp')}
            </span>
          </label>
          <label className={styles.field}>
            {t('admin.mcp.name')}
            <input className={styles.input} value={form.name} onChange={(e) => set('name', e.target.value)} />
          </label>
          <label className={styles.field}>
            {t('admin.mcp.description')}
            <textarea className={styles.input} rows={2} value={form.description} onChange={(e) => set('description', e.target.value)} />
          </label>
          <label className={styles.field}>
            {t('admin.mcp.logo')}
            <input className={styles.input} value={form.logo_url} onChange={(e) => set('logo_url', e.target.value)} aria-describedby={f('logo-help')} />
            <span id={f('logo-help')} className={styles.fieldHelp}>
              {t('admin.mcp.logoHelp')}
            </span>
          </label>
          <div className={styles.grid2}>
            <label className={styles.field}>
              {t('admin.mcp.match')}
              <input className={styles.input} value={form.match_url_pattern} onChange={(e) => set('match_url_pattern', e.target.value)} placeholder="mcp.example.com" />
            </label>
            <label className={styles.field}>
              {t('admin.mcp.how')}
              <select className={styles.select} value={form.match_strategy} onChange={(e) => set('match_strategy', e.target.value as ProviderForm['match_strategy'])}>
                {MATCH_STRATEGIES.map((s) => (
                  <option key={s} value={s}>
                    {t(`admin.mcp.strategies.${s}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className={styles.grid2}>
            <label className={styles.field}>
              {t('admin.mcp.transport')}
              <select className={styles.select} value={form.default_transport} onChange={(e) => set('default_transport', e.target.value as ProviderForm['default_transport'])}>
                <option value="streamable-http">Streamable HTTP</option>
                <option value="sse">SSE</option>
              </select>
            </label>
            <label className={styles.field}>
              {t('admin.mcp.serverUrl')}
              <input className={styles.input} value={form.default_server_url} onChange={(e) => set('default_server_url', e.target.value)} placeholder="https://mcp.example.com/mcp" />
            </label>
          </div>

          <fieldset className={styles.group}>
            <legend>{t('admin.mcp.autoHeaders')}</legend>
            <p className={styles.fieldHelp}>{t('admin.mcp.autoHelp')}</p>
            {form.autoHeaders.map((h, i) => (
              <div key={i} className={styles.headerRow}>
                <label className={styles.field}>
                  {t('admin.mcp.header')}
                  <input className={styles.input} value={h.key} onChange={(e) => setAuto(i, { key: e.target.value })} placeholder="X-MCP-API-Key" />
                </label>
                <label className={styles.field}>
                  {t('admin.mcp.source')}
                  <select className={styles.select} value={h.source} onChange={(e) => setAuto(i, { source: e.target.value as AutoHeaderRow['source'] })}>
                    <option value="platform_setting">{t('admin.mcp.fromSetting')}</option>
                    <option value="fixed">{t('admin.mcp.fixed')}</option>
                  </select>
                </label>
                <label className={styles.field}>
                  {t('admin.mcp.value')}
                  <input
                    className={styles.input}
                    value={h.value}
                    onChange={(e) => setAuto(i, { value: e.target.value })}
                    placeholder={h.source === 'platform_setting' ? 'mastershop_mcp_api_key' : ''}
                  />
                </label>
                <button
                  type="button"
                  className={styles.iconBtn}
                  aria-label={`${t('admin.mcp.remove')} ${h.key}`.trim()}
                  onClick={() => setForm((x) => ({ ...x, autoHeaders: x.autoHeaders.filter((_, j) => j !== i) }))}
                >
                  <Trash2 size={15} aria-hidden="true" />
                </button>
                <label className={`${styles.field} ${styles.fullRow}`}>
                  {t('admin.mcp.headerDesc')}
                  <input className={styles.input} value={h.description} onChange={(e) => setAuto(i, { description: e.target.value })} />
                </label>
              </div>
            ))}
            <button
              type="button"
              className={`${styles.ghostBtn} ${styles.addBtn}`}
              disabled={form.autoHeaders.length >= 20}
              onClick={() => setForm((x) => ({ ...x, autoHeaders: [...x.autoHeaders, { ...EMPTY_AUTO_ROW }] }))}
            >
              <Plus size={14} aria-hidden="true" />
              {t('admin.mcp.addHeader')}
            </button>
          </fieldset>

          <fieldset className={styles.group}>
            <legend>{t('admin.mcp.userHeaders')}</legend>
            <p className={styles.fieldHelp}>{t('admin.mcp.userHelp')}</p>
            {form.userHeaders.map((h, i) => (
              <div key={i} className={styles.userField}>
                <div className={styles.grid2}>
                  <label className={styles.field}>
                    {t('admin.mcp.header')}
                    <input className={styles.input} value={h.key} onChange={(e) => setUser(i, { key: e.target.value })} placeholder="X-Customer-Api-Key" />
                  </label>
                  <label className={styles.field}>
                    {t('admin.mcp.minLength')}
                    <input className={styles.input} type="number" min={1} max={1000} value={h.min_length} onChange={(e) => setUser(i, { min_length: e.target.value })} />
                  </label>
                  <label className={styles.field}>
                    {t('admin.mcp.labelEs')}
                    <input className={styles.input} value={h.label_es} onChange={(e) => setUser(i, { label_es: e.target.value })} />
                  </label>
                  <label className={styles.field}>
                    {t('admin.mcp.labelEn')}
                    <input className={styles.input} value={h.label_en} onChange={(e) => setUser(i, { label_en: e.target.value })} />
                  </label>
                  <label className={styles.field}>
                    {t('admin.mcp.helpEs')}
                    <input className={styles.input} value={h.help_text_es} onChange={(e) => setUser(i, { help_text_es: e.target.value })} />
                  </label>
                  <label className={styles.field}>
                    {t('admin.mcp.helpEn')}
                    <input className={styles.input} value={h.help_text_en} onChange={(e) => setUser(i, { help_text_en: e.target.value })} />
                  </label>
                </div>
                <label className={styles.field}>
                  {t('admin.mcp.helpUrl')}
                  <input className={styles.input} value={h.help_url} onChange={(e) => setUser(i, { help_url: e.target.value })} placeholder="https://" />
                </label>
                <div className={styles.settingControl}>
                  <label className={styles.check}>
                    <input type="checkbox" checked={h.required} onChange={(e) => setUser(i, { required: e.target.checked })} />
                    {t('admin.mcp.required')}
                  </label>
                  <span className={styles.spacer} />
                  <button
                    type="button"
                    className={styles.ghostBtn}
                    onClick={() => setForm((x) => ({ ...x, userHeaders: x.userHeaders.filter((_, j) => j !== i) }))}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    {t('admin.mcp.remove')}
                  </button>
                </div>
              </div>
            ))}
            <button
              type="button"
              className={`${styles.ghostBtn} ${styles.addBtn}`}
              disabled={form.userHeaders.length >= 20}
              onClick={() => setForm((x) => ({ ...x, userHeaders: [...x.userHeaders, { ...EMPTY_USER_ROW }] }))}
            >
              <Plus size={14} aria-hidden="true" />
              {t('admin.mcp.addField')}
            </button>
          </fieldset>

          <label className={styles.field}>
            {t('admin.mcp.events')}
            <input className={styles.input} value={form.events} onChange={(e) => set('events', e.target.value)} placeholder="order.created, order.shipped" aria-describedby={f('ev-help')} />
            <span id={f('ev-help')} className={styles.fieldHelp}>
              {t('admin.mcp.eventsHelp')}
            </span>
          </label>
          <label className={styles.check}>
            <input type="checkbox" checked={form.is_active} onChange={(e) => set('is_active', e.target.checked)} />
            {t('admin.mcp.visible')}
          </label>
          {error && (
            <p className={styles.fieldError} role="alert">
              {error}
            </p>
          )}
        </div>

        <footer className={styles.panelFoot}>
          {editing && profile.is_active && (
            <button type="button" className={styles.dangerBtn} onClick={() => onHide(profile)} disabled={saving}>
              <EyeOff size={14} aria-hidden="true" />
              {t('admin.mcp.hide')}
            </button>
          )}
          <span className={styles.spacer} />
          <AppButton size="sm" variant="secondary" fullWidth={false} onClick={onClose} disabled={saving}>
            {t('admin.common.cancel')}
          </AppButton>
          <AppButton size="sm" fullWidth={false} loading={saving} onClick={() => void save()}>
            {t('admin.common.save')}
          </AppButton>
        </footer>
      </div>
    </div>
  );
}
