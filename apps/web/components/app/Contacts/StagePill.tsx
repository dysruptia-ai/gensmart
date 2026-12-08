'use client';

import React from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import styles from './StagePill.module.css';

/** La etapa del embudo (Lead, Oportunidad, Cliente) con su color. */
export default function StagePill({ stage }: { stage: string }) {
  const { t } = useTranslation();
  return <span className={`${styles.pill} ${styles[stage] ?? ''}`}>{t(`contacts.stages.${stage}`)}</span>;
}
