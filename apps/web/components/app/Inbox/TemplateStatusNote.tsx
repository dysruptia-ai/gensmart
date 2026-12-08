'use client';

import React from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import type { InboxTemplate } from './whatsappTemplates';
import styles from './WhatsAppTemplates.module.css';

/** La línea bajo el estado: "Meta suele responder en minutos", "Ver por qué" o la de no compatible. */
export default function TemplateStatusNote({ tpl, onView }: { tpl: InboxTemplate; onView: () => void }) {
  const { t } = useTranslation();
  if (tpl.status === 'PENDING' || tpl.status === 'IN_APPEAL') return <span className={styles.note}>{t('inbox.waTemplates.statusHelp.pending')}</span>;
  if (tpl.status === 'PAUSED') return <span className={styles.note}>{t('inbox.waTemplates.statusHelp.paused')}</span>;
  if (tpl.status === 'DISABLED') return <span className={styles.note}>{t('inbox.waTemplates.statusHelp.disabled')}</span>;
  if (tpl.status === 'REJECTED') {
    return (
      <button type="button" className={styles.why} onClick={onView}>
        {t('inbox.waTemplates.seeWhy')}
      </button>
    );
  }
  if (tpl.status === 'APPROVED' && !tpl.supported) {
    return <span className={`${styles.note} ${styles.noteWarn}`}>{t(`inbox.waTemplates.unsupportedShort.${tpl.unsupportedReason ?? 'other'}`)}</span>;
  }
  return null;
}
