'use client';

import React from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { TRAINING_PERIODS, type TrainingPeriodKey } from './types';
import styles from '../Reports/PeriodSwitch.module.css';

export interface TrainingPeriodSwitchProps {
  value: TrainingPeriodKey;
  onChange: (period: TrainingPeriodKey) => void;
}

/** 7 · 30 · 90 días, con el mismo control segmentado de Informes. */
export default function TrainingPeriodSwitch({ value, onChange }: TrainingPeriodSwitchProps) {
  const { t } = useTranslation();
  return (
    <div className={styles.switch} role="group" aria-label={t('training.period.label')}>
      {TRAINING_PERIODS.map((p) => (
        <button key={p} type="button" aria-pressed={value === p} onClick={() => onChange(p)}>
          {t(`training.period.${p}`)}
        </button>
      ))}
    </div>
  );
}
