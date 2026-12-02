import React from 'react';
import { scoreTone } from '../Today/todayFormat';
import styles from './ScorePill.module.css';

/** El puntaje del contacto (0-10) con el color de producción: 7+ alto, 4-6 medio, 0-3 bajo; sin puntaje, "—". */
export default function ScorePill({ score, label }: { score: number | null; label: string }) {
  const tone = scoreTone(score);
  return (
    <span className={`${styles.pill} ${styles[tone]}`} aria-label={score === null ? undefined : label}>
      {score === null ? '—' : score}
    </span>
  );
}
