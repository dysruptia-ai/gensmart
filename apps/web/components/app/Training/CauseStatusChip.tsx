'use client';

import React from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import type { CauseStatus } from './types';
import styles from './CauseStatusChip.module.css';

export interface CauseStatusChipProps {
  status: CauseStatus;
  version: number | null;
}

/** Sin resolver · Publicada en vN · Descartada. */
export default function CauseStatusChip({ status, version }: CauseStatusChipProps) {
  const { t } = useTranslation();
  const label =
    status === 'published'
      ? version
        ? t('training.causes.status.published', { version })
        : t('training.causes.status.publishedNoVersion')
      : t(`training.causes.status.${status}`);
  return <span className={`${styles.chip} ${styles[status]}`}>{label}</span>;
}
