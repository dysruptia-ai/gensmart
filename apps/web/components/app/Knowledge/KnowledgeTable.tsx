'use client';

import React from 'react';
import Link from 'next/link';
import { ExternalLink, File, FileText, Globe, RefreshCw, Trash2 } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import ActionMenu, { type ActionMenuItem } from '../ActionMenu/ActionMenu';
import { relativeTime } from '../Inbox/inboxFormat';
import { formatBytes, isKnownType, pageLabel, safeExternalUrl, type KnowledgeSource } from './knowledgeFormat';
import styles from './KnowledgeScreen.module.css';

export interface KnowledgeTableProps {
  sources: KnowledgeSource[];
  canEdit: boolean;
  timeZone: string | undefined;
  now: number;
  onReprocess: (source: KnowledgeSource) => void;
  onDelete: (source: KnowledgeSource) => void;
  /** Sin la columna Agente (el gestor de un solo agente en el editor, web-51c). */
  showAgent?: boolean;
}

function TypeIcon({ type }: { type: string }) {
  const Icon = type === 'web' ? Globe : type === 'pdf' || type === 'docx' ? FileText : File;
  return (
    <span className={`${styles.typeIcon} ${type === 'web' ? styles.typeWeb : ''}`} aria-hidden="true">
      <Icon size={15} />
    </span>
  );
}

/** Tabla de fuentes (web-49); en el teléfono, una lista de tarjetas con nombre, agente, estado y menú. */
export default function KnowledgeTable({ sources, canEdit, timeZone, now, onReprocess, onDelete, showAgent = true }: KnowledgeTableProps) {
  const { t, language } = useTranslation();
  const fullDate = (iso: string) =>
    new Intl.DateTimeFormat(language === 'es' ? 'es' : 'en', {
      dateStyle: 'long',
      timeStyle: 'short',
      ...(timeZone ? { timeZone } : {}),
    }).format(new Date(iso));

  const label = (s: KnowledgeSource) => (s.type === 'web' ? pageLabel(s.sourceUrl, s.name) : s.name);
  const typeName = (s: KnowledgeSource) => (isKnownType(s.type) ? t(`knowledge.types.${s.type}`) : s.type.toUpperCase());

  const nameCell = (s: KnowledgeSource) => {
    const href = s.type === 'web' ? safeExternalUrl(s.sourceUrl) : null;
    return (
      <span className={styles.name}>
        <TypeIcon type={s.type} />
        {href ? (
          <a className={styles.nameLink} href={href} target="_blank" rel="noopener noreferrer">
            {label(s)}
            <ExternalLink size={12} aria-hidden="true" />
            <span className={styles.srOnly}>{t('knowledge.table.opensNew')}</span>
          </a>
        ) : (
          <span className={styles.nameText}>{label(s)}</span>
        )}
      </span>
    );
  };

  const statusCell = (s: KnowledgeSource) => (
    <span className={styles.status}>
      <span className={`${styles.badge} ${styles[`badge_${s.status}`] ?? ''}`}>
        {s.status === 'processing' && <span className={styles.pulse} aria-hidden="true" />}
        {s.status === 'ready' || s.status === 'processing' || s.status === 'error' ? t(`knowledge.status.${s.status}`) : s.status}
      </span>
      {s.status === 'error' && s.errorMessage && <span className={styles.errorText}>{s.errorMessage}</span>}
    </span>
  );

  const menu = (s: KnowledgeSource) => {
    if (!canEdit) return null;
    const items: ActionMenuItem[] = [
      { key: 'reprocess', label: t('knowledge.menu.reprocess'), icon: RefreshCw, onSelect: () => onReprocess(s), disabled: s.status === 'processing' },
      { key: 'delete', label: t('knowledge.menu.delete'), icon: Trash2, danger: true, dividerBefore: true, onSelect: () => onDelete(s) },
    ];
    return <ActionMenu label={t('knowledge.menu.label', { name: label(s) })} items={items} />;
  };

  const agentLink = (s: KnowledgeSource) => (
    <Link className={styles.agentLink} href={`/dashboard/agents/${s.agentId}`}>
      {s.agentName}
    </Link>
  );

  return (
    <>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">{t('knowledge.table.name')}</th>
              {showAgent && <th scope="col">{t('knowledge.table.agent')}</th>}
              <th scope="col">{t('knowledge.table.type')}</th>
              <th scope="col" className={styles.num}>
                {t('knowledge.table.size')}
              </th>
              <th scope="col" className={styles.num}>
                {t('knowledge.table.chunks')}
              </th>
              <th scope="col">{t('knowledge.table.status')}</th>
              <th scope="col">{t('knowledge.table.uploaded')}</th>
              <th scope="col">
                <span className={styles.srOnly}>{t('knowledge.table.actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {sources.map((s) => (
              <tr key={s.id}>
                <td>{nameCell(s)}</td>
                {showAgent && <td>{agentLink(s)}</td>}
                <td>{typeName(s)}</td>
                <td className={styles.num}>{formatBytes(s.size, language)}</td>
                <td className={styles.num}>{s.status === 'ready' ? s.chunks : '—'}</td>
                <td>{statusCell(s)}</td>
                <td title={fullDate(s.createdAt)}>{relativeTime(s.createdAt, language, now)}</td>
                <td className={styles.actionsCell}>{menu(s)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className={styles.mobileList}>
        {sources.map((s) => (
          <li key={s.id} className={styles.mobileItem}>
            <div className={styles.mobileMain}>
              {nameCell(s)}
              <span className={styles.mobileMeta}>
                {showAgent && <>{agentLink(s)} · </>}
                {typeName(s)}
                {s.status === 'ready' && <> · {t('knowledge.chunksCount', { count: s.chunks })}</>}
                {s.size !== null && <> · {formatBytes(s.size, language)}</>}
              </span>
              {statusCell(s)}
            </div>
            {menu(s)}
          </li>
        ))}
      </ul>
    </>
  );
}
