'use client';

import React from 'react';
import { ChevronRight } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import CauseStatusChip from './CauseStatusChip';
import type { CauseListItem } from './types';
import styles from './CauseList.module.css';

export interface CauseListProps {
  causes: CauseListItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

/** "Por qué se detuvo": cantidad en el período, título, una línea y estado. */
export default function CauseList({ causes, selectedId, onSelect }: CauseListProps) {
  const { t } = useTranslation();
  return (
    <ul className={styles.list}>
      {causes.map((c) => (
        <li key={c.id}>
          <button
            type="button"
            className={[styles.cause, c.status === 'dismissed' && styles.dim].filter(Boolean).join(' ')}
            aria-current={selectedId === c.id ? 'true' : undefined}
            onClick={() => onSelect(c.id)}
          >
            <span className={styles.n} aria-hidden="true">
              {c.count}
            </span>
            <span className={styles.tx}>
              <b>{c.title}</b>
              {c.summary && <span>{c.summary}</span>}
              <span className="gsSr">{t('training.causes.count', { count: c.count })}</span>
            </span>
            <CauseStatusChip status={c.status} version={c.publishedVersion} />
            <ChevronRight size={16} aria-hidden="true" className={styles.go} />
          </button>
        </li>
      ))}
    </ul>
  );
}
