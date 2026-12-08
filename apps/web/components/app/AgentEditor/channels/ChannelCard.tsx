'use client';

import React from 'react';
import { TriangleAlert, Unplug } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxSwitch from '../../Inbox/InboxSwitch';
import { useNow } from '../../Inbox/useInboxEnv';
import styles from './Channels.module.css';

export type ChannelState = 'on' | 'connected' | 'off' | 'soon' | 'loading';

export interface ChannelIssueLite {
  channel: string;
  kind: 'disconnected' | 'expiring';
  expiresAt?: string;
}

export interface ChannelCardProps {
  id: string;
  /** Color del punto: el token --app-ch-* del canal. */
  colorVar: string;
  name: string;
  state: ChannelState;
  /** Sin interruptor (TikTok). */
  toggle?: {
    checked: boolean;
    /** Solo se enciende si el canal está conectado. */
    canTurnOn: boolean;
    readOnly: boolean;
    onChange: (next: boolean) => void;
  };
  issue?: ChannelIssueLite | null;
  /** «Volver a conectar» del aviso de web-45. */
  onReconnect?: () => void;
  children: React.ReactNode;
}

/** Tarjeta de un canal: punto, nombre, estado y el interruptor «responde aquí». */
export default function ChannelCard({ id, colorVar, name, state, toggle, issue, onReconnect, children }: ChannelCardProps) {
  const { t } = useTranslation();
  const now = useNow(60000);
  const chip =
    state === 'on'
      ? { cls: styles.chipOn, text: t('agentEditor.channels.state.on') }
      : state === 'connected'
        ? { cls: styles.chipConnected, text: t('agentEditor.channels.state.connected') }
        : state === 'soon'
          ? { cls: styles.chipOff, text: t('agentEditor.channels.state.soon') }
          : state === 'loading'
            ? { cls: styles.chipOff, text: t('agentEditor.channels.state.loading') }
            : { cls: styles.chipOff, text: t('agentEditor.channels.state.off') };
  const days = issue?.expiresAt ? Math.max(0, Math.ceil((Date.parse(issue.expiresAt) - now) / 86_400_000)) : 0;
  return (
    <section id={`channel-${id}`} className={styles.card} aria-labelledby={`channel-${id}-title`} tabIndex={-1}>
      <div className={styles.cardHead}>
        <i className={styles.dot} style={{ background: `var(${colorVar})` }} aria-hidden="true" />
        <h3 id={`channel-${id}-title`} className={styles.cardTitle}>
          {name}
        </h3>
        <span className={`${styles.chip} ${chip.cls}`}>{chip.text}</span>
        {toggle && (
          <InboxSwitch
            checked={toggle.checked}
            label={t('agentEditor.channels.respondsIn', { channel: name })}
            disabled={toggle.readOnly || (!toggle.checked && !toggle.canTurnOn)}
            describedBy={!toggle.checked && !toggle.canTurnOn ? `channel-${id}-why` : undefined}
            onChange={toggle.onChange}
          />
        )}
      </div>
      {toggle && !toggle.checked && !toggle.canTurnOn && state !== 'loading' && (
        <span id={`channel-${id}-why`} className="gsSr">
          {t('agentEditor.channels.connectFirst')}
        </span>
      )}
      {issue && (
        <div className={`${styles.issue} ${issue.kind === 'disconnected' ? styles.issueBad : ''}`} role="status">
          {issue.kind === 'disconnected' ? <Unplug size={14} aria-hidden="true" /> : <TriangleAlert size={14} aria-hidden="true" />}
          <span>
            {issue.kind === 'disconnected' ? t('agentEditor.channels.issue.disconnected') : t('agentEditor.channels.issue.expiring', { count: days })}{' '}
            {t('agentEditor.channels.issue.reconnectText')}
            {onReconnect && (
              <>
                {' '}
                <button type="button" className={styles.issueLink} onClick={onReconnect}>
                  {t('agentEditor.channels.issue.reconnect')}
                </button>
              </>
            )}
          </span>
        </div>
      )}
      <div className={styles.cardBody}>{children}</div>
    </section>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <span className={styles.progress} role="status">
      <span className={styles.spinner} aria-hidden="true" />
      {label}
    </span>
  );
}
