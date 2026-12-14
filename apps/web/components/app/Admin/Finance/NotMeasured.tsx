'use client';

import React from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import styles from './Finance.module.css';

/** "No medido" con su razón: lo que hoy no se puede calcular nunca se muestra como 0. */
export default function NotMeasured({ reason }: { reason: string }) {
  const { t } = useTranslation();
  return (
    <span className={styles.notMeasured}>
      <b>{t('admin.finance.notMeasured')}</b>
      <span>{t(`admin.finance.notMeasuredReason.${reason}`)}</span>
    </span>
  );
}
