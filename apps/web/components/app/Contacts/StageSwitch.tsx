'use client';

import React, { useRef } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { FUNNEL_STAGES, type FunnelStage } from './types';
import styles from './StageSwitch.module.css';

export interface StageSwitchProps {
  value: string;
  onChange: (stage: FunnelStage) => void;
  disabled?: boolean;
}

/**
 * La etapa como control segmentado (radiogroup): Lead, Oportunidad, Cliente. Flechas para moverse; cambiar
 * de etapa usa la misma llamada de producción (la hace quien lo usa).
 */
export default function StageSwitch({ value, onChange, disabled }: StageSwitchProps) {
  const { t } = useTranslation();
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const current = Math.max(0, FUNNEL_STAGES.indexOf(value as FunnelStage));

  function onKey(e: React.KeyboardEvent, i: number) {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + FUNNEL_STAGES.length) % FUNNEL_STAGES.length;
    refs.current[next]?.focus();
    onChange(FUNNEL_STAGES[next]!);
  }

  return (
    <div className={styles.switch} role="radiogroup" aria-label={t('contactDetail.stage.label')} aria-disabled={disabled || undefined}>
      {FUNNEL_STAGES.map((s, i) => (
        <button
          key={s}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={value === s}
          tabIndex={i === current ? 0 : -1}
          disabled={disabled}
          className={`${styles.option} ${styles[s]}`}
          onClick={() => value !== s && onChange(s)}
          onKeyDown={(e) => onKey(e, i)}
        >
          {t(`contacts.stages.${s}`)}
        </button>
      ))}
    </div>
  );
}
