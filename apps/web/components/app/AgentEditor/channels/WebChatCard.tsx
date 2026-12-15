'use client';

import React, { useId, useState } from 'react';
import { Check, Copy, Info } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../../Inbox/InboxButton';
import InboxSwitch from '../../Inbox/InboxSwitch';
import { isValidPrivacyUrl, PRIVACY_CONTACT_MAX, PRIVACY_URL_MAX, type WebConfig } from '../editorFormat';
import f from '../editorForm.module.css';
import styles from './Channels.module.css';

const SWATCHES = ['#25D366', '#3d7bd9', '#e0598b', '#f2a33a', '#1d2a33'];

export interface WebChatCardProps {
  agentId: string;
  enabled: boolean;
  readOnly: boolean;
  value: WebConfig;
  onChange: (cfg: WebConfig) => void;
  onToggle: (next: boolean) => void;
  notify: (text: string) => void;
  /** web-65: agente de demo de un socio: "Funciona con GenSmart" siempre encendido. */
  poweredByLocked?: boolean;
  /** web-75: agente de demo de socio: el aviso de IA va siempre encendido. */
  aiNoticeLocked?: boolean;
  /** Agente de tienda Tiendanube: la app instaló el widget; se muestra un aviso en vez del código. */
  autoInstalled?: boolean;
}

/** Texto legible sobre el color de la burbuja (negro o blanco, el de más contraste). */
function inkOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#04170c';
  const n = parseInt(m[1]!, 16);
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const l = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return l > 0.35 ? '#04170c' : '#ffffff';
}

/**
 * Chat en tu sitio web: bienvenida, burbuja, color, posición, «Funciona con GenSmart», el código para pegar y
 * la vista previa. Los cambios van con el Guardar del editor (como antes); el interruptor guarda al momento.
 */
export default function WebChatCard({ agentId, enabled, readOnly, value, onChange, onToggle, notify, poweredByLocked = false, aiNoticeLocked = false, autoInstalled = false }: WebChatCardProps) {
  const { t } = useTranslation();
  const tw = (key: string) => t(`agentEditor.channels.web.${key}`);
  const [copied, setCopied] = useState(false);
  const ids = useId();
  const set = (patch: Partial<WebConfig>) => onChange({ ...value, ...patch });
  const snippet = `<script src="${process.env['NEXT_PUBLIC_APP_URL'] ?? 'https://app.gensmart.co'}/widget.js" data-agent-id="${agentId}"></script>`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      notify(tw('copied'));
      setTimeout(() => setCopied(false), 2000);
    } catch {
      notify(tw('copyFailed'));
    }
  }

  const left = value.position === 'bottom-left';
  const aiNoticeOn = aiNoticeLocked || value.show_ai_notice;
  const privacyUrlInvalid = !isValidPrivacyUrl(value.privacy_url);
  return (
    <section id="channel-web" className={styles.web} aria-labelledby="channel-web-title" tabIndex={-1}>
      <div className={styles.webMain}>
        <div className={styles.cardHead}>
          <i className={styles.dot} style={{ background: 'var(--app-ch-web)' }} aria-hidden="true" />
          <h3 id="channel-web-title" className={styles.cardTitle}>
            {tw('title')}
          </h3>
          <span className={`${styles.chip} ${enabled ? styles.chipOn : styles.chipOff}`}>
            {enabled ? t('agentEditor.channels.state.on') : t('agentEditor.channels.state.paused')}
          </span>
          <InboxSwitch checked={enabled} label={t('agentEditor.channels.respondsIn', { channel: tw('title') })} disabled={readOnly} onChange={onToggle} />
        </div>

        <div className={f.row}>
          <label className={f.field}>
            <span className={f.label}>{tw('welcome')}</span>
            <input className={f.input} value={value.welcome_message} maxLength={200} disabled={readOnly} onChange={(e) => set({ welcome_message: e.target.value })} />
          </label>
          <label className={f.field}>
            <span className={f.label}>{tw('bubble')}</span>
            <input className={f.input} value={value.bubble_text} maxLength={60} disabled={readOnly} onChange={(e) => set({ bubble_text: e.target.value })} />
          </label>
          <div className={f.field} role="group" aria-labelledby={`${ids}-color`}>
            <span id={`${ids}-color`} className={f.label}>
              {tw('color')}
            </span>
            <span className={styles.swatches}>
              {SWATCHES.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={styles.swatch}
                  style={{ background: c }}
                  aria-label={t('agentEditor.channels.web.colorOption', { color: c })}
                  aria-pressed={value.primary_color.toLowerCase() === c.toLowerCase()}
                  disabled={readOnly}
                  onClick={() => set({ primary_color: c })}
                />
              ))}
              <input
                type="color"
                className={styles.colorInput}
                value={/^#[0-9a-f]{6}$/i.test(value.primary_color) ? value.primary_color : '#25D366'}
                aria-label={tw('customColor')}
                disabled={readOnly}
                onChange={(e) => set({ primary_color: e.target.value })}
              />
            </span>
          </div>
          <div className={f.field}>
            <span id={`${ids}-pos`} className={f.label}>
              {tw('position')}
            </span>
            <span className={styles.segmented} role="radiogroup" aria-labelledby={`${ids}-pos`}>
              {(['bottom-right', 'bottom-left'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  role="radio"
                  aria-checked={value.position === p}
                  tabIndex={value.position === p ? 0 : -1}
                  className={styles.segment}
                  disabled={readOnly}
                  onClick={() => set({ position: p })}
                  onKeyDown={(e) => {
                    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
                      e.preventDefault();
                      const next = p === 'bottom-right' ? 'bottom-left' : 'bottom-right';
                      set({ position: next });
                      (e.currentTarget.parentElement?.querySelector(`[data-pos="${next}"]`) as HTMLElement | null)?.focus();
                    }
                  }}
                  data-pos={p}
                >
                  {p === 'bottom-right' ? tw('right') : tw('left')}
                </button>
              ))}
            </span>
          </div>
        </div>

        <div className={f.switchRow}>
          <span>
            {tw('poweredBy')}
            <span className={f.help}> · {poweredByLocked ? tw('poweredByLocked') : tw('poweredByHint')}</span>
          </span>
          <InboxSwitch
            checked={poweredByLocked || value.show_powered_by}
            label={tw('poweredBy')}
            disabled={readOnly || poweredByLocked}
            onChange={(show_powered_by) => set({ show_powered_by })}
          />
        </div>

        {/* web-75: el aviso de IA se puede ocultar (salvo en el agente de demo de socio) */}
        <div className={f.switchRow}>
          <span>
            {tw('aiNoticeToggle')}
            {aiNoticeLocked && <span className={f.help}> · {tw('aiNoticeLocked')}</span>}
          </span>
          <InboxSwitch
            checked={aiNoticeOn}
            label={tw('aiNoticeToggle')}
            disabled={readOnly || aiNoticeLocked}
            onChange={(show_ai_notice) => set({ show_ai_notice })}
          />
        </div>
        {!aiNoticeOn && <p className={f.help}>{tw('aiNoticeOffHint')}</p>}

        {/* web-70: aviso de IA del widget: enlace y contacto opcionales */}
        <div className={f.row}>
          <label className={f.field}>
            <span className={f.label}>{tw('privacyUrl')}</span>
            <input
              className={f.input}
              type="url"
              inputMode="url"
              placeholder="https://"
              value={value.privacy_url}
              maxLength={PRIVACY_URL_MAX}
              disabled={readOnly}
              aria-invalid={privacyUrlInvalid || undefined}
              aria-describedby={privacyUrlInvalid ? `${ids}-privacy-err` : undefined}
              onChange={(e) => set({ privacy_url: e.target.value })}
            />
            {privacyUrlInvalid && (
              <span id={`${ids}-privacy-err`} className={f.error}>
                {tw('privacyUrlInvalid')}
              </span>
            )}
          </label>
          <label className={f.field}>
            <span className={f.label}>{tw('privacyContact')}</span>
            <input
              className={f.input}
              value={value.privacy_contact}
              maxLength={PRIVACY_CONTACT_MAX}
              disabled={readOnly}
              onChange={(e) => set({ privacy_contact: e.target.value })}
            />
          </label>
        </div>
        <p className={f.help}>{tw('aiNoticeHint')}</p>

        {autoInstalled ? (
          <div className={styles.autoInstalled} role="note">
            <Info size={16} className={styles.autoInstalledIcon} aria-hidden="true" />
            <div>
              <p className={styles.autoInstalledTitle}>{tw('nubeTitle')}</p>
              <p className={f.help}>{tw('nubeBody')}</p>
              {!enabled && <p className={f.help}>{tw('offHint')}</p>}
            </div>
          </div>
        ) : (
          <div className={f.field}>
            <span className={f.label}>{tw('snippet')}</span>
            <span className={styles.inlineRow}>
              <code className={styles.code} title={snippet}>
                {snippet}
              </code>
              <InboxButton icon={copied ? Check : Copy} onClick={() => void copy()}>
                {copied ? tw('copiedShort') : tw('copy')}
              </InboxButton>
            </span>
            {!enabled && <span className={f.help}>{tw('offHint')}</span>}
          </div>
        )}
      </div>

      <div className={styles.preview} role="img" aria-label={tw('preview')}>
        <div className={styles.previewLines} aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        <div className={`${styles.previewStack} ${left ? styles.previewLeft : styles.previewRight}`} aria-hidden="true">
          <div className={styles.previewWindow}>
            {aiNoticeOn && <p className={styles.previewNotice}>{tw('previewNotice')}</p>}
            <p className={styles.previewMsg}>{value.welcome_message}</p>
            <p className={styles.previewInput}>{tw('previewInput')}</p>
            {(poweredByLocked || value.show_powered_by) && <p className={styles.previewPowered}>{tw('poweredByText')}</p>}
          </div>
          <span className={styles.previewBubble} style={{ background: value.primary_color, color: inkOn(value.primary_color) }}>
            {value.bubble_text}
          </span>
        </div>
      </div>
    </section>
  );
}
