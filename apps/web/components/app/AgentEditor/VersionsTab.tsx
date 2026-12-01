'use client';

import React from 'react';
import { RotateCcw } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import { sinceLabel } from '../Inbox/inboxFormat';
import form from './editorForm.module.css';
import styles from './VersionsTab.module.css';

export interface AgentVersion {
  id: string;
  version: number;
  published_at: string;
  publisher_name?: string | null;
  restored_from_version?: number | null;
}

export interface VersionsTabProps {
  versions: AgentVersion[];
  /** Agente activo de antes del historial: responde con lo guardado. */
  publishedWithoutVersions: boolean;
  timeZone: string | undefined;
  now: number;
  readOnly: boolean;
  onRollback: (version: AgentVersion) => void;
}

/** Versiones publicadas (web-50, `Datos.dc.html`, columna derecha). La más nueva es la que está en uso. */
export default function VersionsTab({ versions, publishedWithoutVersions, timeZone, now, readOnly, onRollback }: VersionsTabProps) {
  const { t, language } = useTranslation();
  const latest = versions.reduce<number | null>((max, v) => (max === null || v.version > max ? v.version : max), null);
  return (
    <section className={`${form.section} ${styles.section}`} aria-labelledby="versions-title">
      <div className={form.sectionText}>
        <h2 id="versions-title" className={form.sectionTitle}>
          {t('agentEditor.versions.title')}
        </h2>
        <p className={form.sectionDesc}>{t('agentEditor.versions.description')}</p>
      </div>
      {versions.length === 0 ? (
        <p className={form.empty}>
          {publishedWithoutVersions ? t(readOnly ? 'agentEditor.versions.emptyPublishedMember' : 'agentEditor.versions.emptyPublished') : t(readOnly ? 'agentEditor.versions.emptyMember' : 'agentEditor.versions.empty')}
        </p>
      ) : (
        <ul className={styles.list}>
          {versions.map((v) => (
            <li key={v.id} className={styles.row}>
              <b className={styles.number}>
                v{v.version}
                {v.restored_from_version ? (
                  <span className={styles.restored}>{t('agentEditor.versions.restoredFrom', { version: v.restored_from_version })}</span>
                ) : null}
              </b>
              <span className={styles.meta}>
                <time dateTime={v.published_at}>{sinceLabel(v.published_at, language, t, timeZone, now)}</time>
                {v.publisher_name && <span>{t('agentEditor.versions.by', { name: v.publisher_name })}</span>}
              </span>
              {v.version === latest ? (
                <span className={`${form.chip} ${form.chipOk}`}>{t('agentEditor.versions.inUse')}</span>
              ) : (
                !readOnly && (
                  <InboxButton icon={RotateCcw} onClick={() => onRollback(v)}>
                    {t('agentEditor.versions.rollback')}
                  </InboxButton>
                )
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
