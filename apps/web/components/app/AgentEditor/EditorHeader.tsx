'use client';

import React, { useId, useRef } from 'react';
import Link from 'next/link';
import { AlertTriangle, Camera, Play, Rocket, Save } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import { activeChannels, initialsOf } from '../Agents/agentsFormat';
import type { AgentStatusInfo } from './editorFormat';
import styles from './EditorHeader.module.css';

export interface EditorHeaderProps {
  name: string;
  onNameChange: (name: string) => void;
  avatarUrl: string | null;
  avatarInitials?: string | null;
  uploadingAvatar: boolean;
  onAvatarFile: (file: File) => void;
  status: AgentStatusInfo;
  dirty: boolean;
  channels: string[];
  readOnly: boolean;
  /** Cuenta suspendida: no se guarda ni se publica. */
  blocked: boolean;
  saving: boolean;
  publishing: boolean;
  testOpen: boolean;
  onSave: () => void;
  onToggleTest: () => void;
  onPublish: () => void;
  /** web-65: agente de demo de un socio (etiqueta "Demo"). */
  demo?: boolean;
}

/** Cabecera del editor (web-50, `Prompt.dc.html`): avatar, nombre, estado con la versión y acciones. */
export default function EditorHeader(props: EditorHeaderProps) {
  const { t, language } = useTranslation();
  const ids = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const { status, readOnly } = props;
  const channelNames = activeChannels(props.channels).map((c) => t(`myAgents.channels.${c}`));
  const channelText =
    channelNames.length === 0
      ? t('myAgents.card.noChannels')
      : new Intl.ListFormat(language === 'es' ? 'es' : 'en', { type: 'conjunction' }).format(channelNames);
  const statusText =
    status.state === 'draft'
      ? t('agentEditor.header.draft')
      : status.version === null
        ? t(`agentEditor.header.${status.state}NoVersion`)
        : t(`agentEditor.header.${status.state}`, { version: status.version });
  const initials = props.avatarInitials || initialsOf(props.name || '?');

  const avatar = props.avatarUrl ? (
    // eslint-disable-next-line @next/next/no-img-element -- avatar subido (/uploads), tamaño fijo
    <img className={styles.avatarImg} src={props.avatarUrl} alt="" width={44} height={44} />
  ) : (
    <span className={styles.avatarImg} aria-hidden="true">
      {initials}
    </span>
  );

  return (
    <header className={styles.header}>
      {readOnly ? (
        <span className={styles.avatar}>{avatar}</span>
      ) : (
        <>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="gsSr"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) props.onAvatarFile(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className={`${styles.avatar} ${styles.avatarBtn}`}
            onClick={() => fileRef.current?.click()}
            disabled={props.uploadingAvatar}
            aria-label={t('agentEditor.header.changeAvatar')}
            aria-busy={props.uploadingAvatar || undefined}
          >
            {avatar}
            <span className={styles.avatarOverlay} aria-hidden="true">
              {props.uploadingAvatar ? <span className={styles.spinner} /> : <Camera size={14} />}
            </span>
          </button>
        </>
      )}

      <div className={styles.titleBlock}>
        <div className={styles.titleRow}>
          {readOnly ? (
            <h1 className={styles.name}>{props.name}</h1>
          ) : (
            <h1 className={styles.nameWrap}>
              <label htmlFor={`${ids}-name`} className="gsSr">
                {t('agentEditor.header.nameLabel')}
              </label>
              <input
                id={`${ids}-name`}
                className={styles.nameInput}
                value={props.name}
                onChange={(e) => props.onNameChange(e.target.value)}
                maxLength={100}
                size={Math.max(8, Math.min(props.name.length + 1, 40))}
              />
            </h1>
          )}
          <span className={`${styles.status} ${styles[`status_${status.state}`]}`}>{statusText}</span>
          {props.demo && (
            <span className={styles.demo} title={t('agentEditor.header.demoHint')}>
              {t('agents.demoTag')}
            </span>
          )}
          {props.dirty && (
            <span className={styles.dirty} role="status">
              <AlertTriangle size={13} aria-hidden="true" />
              {t('agentEditor.header.unsaved')}
            </span>
          )}
        </div>
        <span className={styles.crumbs}>
          <Link href="/dashboard/agents" className={styles.crumbLink}>
            {t('agentEditor.header.myAgents')}
          </Link>{' '}
          / {props.name || t('agentEditor.header.untitled')} · {channelText}
        </span>
      </div>

      <div className={styles.actions}>
        {!readOnly && (
          <InboxButton icon={Save} onClick={props.onSave} loading={props.saving} disabled={!props.dirty || props.blocked}>
            {t('agentEditor.header.save')}
          </InboxButton>
        )}
        <InboxButton icon={Play} onClick={props.onToggleTest} aria-pressed={props.testOpen}>
          {t('agentEditor.header.test')}
        </InboxButton>
        {!readOnly && (
          <InboxButton variant="primary" icon={Rocket} onClick={props.onPublish} loading={props.publishing} disabled={props.blocked}>
            {t('agentEditor.header.publish')}
          </InboxButton>
        )}
      </div>
    </header>
  );
}
