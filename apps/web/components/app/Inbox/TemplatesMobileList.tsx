'use client';

import React from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import TemplateStatusChip from './TemplateStatusChip';
import { categoryKey, languageChip, templateLabel, type InboxTemplate } from './whatsappTemplates';
import settingsStyles from './InboxSettings.module.css';
import styles from './WhatsAppTemplates.module.css';

/** Bajo 768 px: filas tocables de al menos 56 px (mockup Movil). */
export default function TemplatesMobileList({ rows, onView }: { rows: InboxTemplate[]; onView: (tpl: InboxTemplate) => void }) {
  const { t } = useTranslation();
  return (
    <ul className={styles.mobileList}>
      {rows.map((tpl) => {
        const cat = categoryKey(tpl.category);
        const sub = [languageChip(tpl.language), cat ? t(cat) : null].filter(Boolean).join(' · ');
        return (
          <li key={tpl.id}>
            <button type="button" className={styles.mobileRow} onClick={() => onView(tpl)}>
              <span className={styles.mobileText}>
                <span className={settingsStyles.strong}>{templateLabel(tpl)}</span>
                <span className={styles.mobileSub}>
                  {tpl.status === 'APPROVED' && !tpl.supported
                    ? t(`inbox.waTemplates.unsupportedShort.${tpl.unsupportedReason ?? 'other'}`)
                    : sub}
                  {tpl.status === 'REJECTED' && ` · ${t('inbox.waTemplates.tapWhy')}`}
                  {tpl.source === 'meta' && tpl.status !== 'REJECTED' && tpl.supported && ` · ${t('inbox.waTemplates.createdInMeta')}`}
                </span>
              </span>
              <TemplateStatusChip status={tpl.status} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
