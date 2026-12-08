'use client';

import React from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { statusChip } from './whatsappTemplates';
import styles from './WhatsAppTemplates.module.css';

/** El chip de estado de una plantilla (la tabla, la lista del teléfono y el detalle). */
export default function TemplateStatusChip({ status }: { status: string }) {
  const { t } = useTranslation();
  const chip = statusChip(status);
  return <span className={`${styles.status} ${styles[`tone_${chip.tone}`]}`}>{t(`inbox.waTemplates.status.${chip.key}`)}</span>;
}
