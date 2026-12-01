'use client';

import React from 'react';
import { RefreshCw } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from './InboxButton';
import { relativeTime } from './inboxFormat';
import { numberLabel, type TemplateNumber } from './whatsappTemplates';
import settingsStyles from './InboxSettings.module.css';
import styles from './WhatsAppTemplates.module.css';

export interface TemplateNumberPickerProps {
  numbers: TemplateNumber[];
  number: TemplateNumber;
  onPick: (agentId: string) => void;
  lastSyncedAt: string | null;
  refreshing: boolean;
  onRefresh?: () => void;
}

/** "Número" (uno por agente con WhatsApp), con quién comparte el WABA, la última sincronización y "Actualizar". */
export default function TemplateNumberPicker({ numbers, number, onPick, lastSyncedAt, refreshing, onRefresh }: TemplateNumberPickerProps) {
  const { t, language } = useTranslation();
  return (
    <div className={styles.picker}>
      <label className={styles.pickerField}>
        <span className={styles.pickerLabel}>{t('inbox.waTemplates.number')}</span>
        <select className={styles.select} value={number.agentId} onChange={(e) => onPick(e.target.value)}>
          {numbers.map((n) => (
            <option key={n.agentId} value={n.agentId}>
              {numberLabel(n)}
            </option>
          ))}
        </select>
      </label>
      <div className={styles.pickerMeta}>
        <span className={settingsStyles.help}>
          {number.sharesWabaWith.length > 0
            ? t('inbox.waTemplates.shares', { names: number.sharesWabaWith.join(', ') })
            : t('inbox.waTemplates.numberHelp')}
        </span>
        <span className={styles.syncRow}>
          <span className={settingsStyles.help}>
            {lastSyncedAt ? t('inbox.waTemplates.synced', { when: relativeTime(lastSyncedAt, language) }) : t('inbox.waTemplates.neverSynced')}
          </span>
          {onRefresh && (
            <InboxButton variant="ghost" icon={RefreshCw} onClick={onRefresh} loading={refreshing}>
              {t('inbox.waTemplates.refresh')}
            </InboxButton>
          )}
        </span>
      </div>
    </div>
  );
}
