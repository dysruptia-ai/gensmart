'use client';

import React from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { effectChip, localeOf } from './trainingFormat';
import type { VersionEffect } from './types';
import styles from './VersionEffects.module.css';

export interface VersionEffectsProps {
  versions: VersionEffect[];
  timeZone: string;
}

/**
 * "Efecto de tus correcciones": las versiones del agente. Las publicadas desde Entrenamiento llevan, por
 * causa, los pedidos de los 14 días antes y después ("11 → 2", o "Midiendo…"); las demás van atenuadas.
 */
export default function VersionEffects({ versions, timeZone }: VersionEffectsProps) {
  const { t, language } = useTranslation();
  const fmt = new Intl.DateTimeFormat(localeOf(language), { day: 'numeric', month: 'long', timeZone });
  const hasTraining = versions.some((v) => v.causes.length > 0 || (v.removed ?? []).length > 0);

  return (
    <section className={styles.card} aria-labelledby="training-versions-title">
      <div className={styles.head}>
        <h2 id="training-versions-title" className={styles.title}>
          {t('training.versions.title')}
        </h2>
        {hasTraining && <p className={styles.lead}>{t('training.versions.lead')}</p>}
      </div>
      {!hasTraining && <p className={styles.empty}>{t('training.versions.empty')}</p>}
      {versions.length > 0 && (
        <ol className={styles.vers}>
          {versions.map((v, i) => {
            const date = fmt.format(new Date(v.publishedAt));
            const removed = v.removed ?? [];
            const fromTraining = v.causes.length > 0 || removed.length > 0;
            return (
              <li key={v.version} className={[styles.ver, i === 0 && styles.on, !fromTraining && styles.dim].filter(Boolean).join(' ')}>
                <span className={styles.dot} aria-hidden="true" />
                <div>
                  <b>{t('training.versions.version', { version: v.version })}</b>
                  <span className={styles.meta}>
                    {[
                      v.publishedBy ? t('training.versions.by', { date, name: v.publishedBy }) : t('training.versions.on', { date }),
                      v.restoredFromVersion ? t('training.versions.restored', { version: v.restoredFromVersion }) : !fromTraining ? t('training.versions.editor') : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  {removed.map((c) => (
                    <span key={`rm-${c.id}`} className={`${styles.eff} ${styles.removed}`}>
                      {t('training.versions.removedRule', { title: c.title })}
                    </span>
                  ))}
                  {v.causes.map((c) => {
                    const chip = effectChip(c.effect);
                    return (
                      <span
                        key={c.id}
                        className={chip ? styles.eff : `${styles.eff} ${styles.measuring}`}
                        aria-label={chip ? t('training.versions.effectLabel', { title: c.title, before: c.effect.before, after: c.effect.after }) : undefined}
                      >
                        {c.title}: {chip ?? t('training.versions.measuring')}
                      </span>
                    );
                  })}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
