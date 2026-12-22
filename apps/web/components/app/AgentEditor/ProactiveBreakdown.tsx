'use client';

import React from 'react';
import { INSIGHT_MIN_CUT, type ProactiveBreakdown as Breakdown, type ProactiveCut } from '@gensmart/shared';
import { useTranslation } from '@/hooks/useTranslation';
import { rateText } from '@/lib/proactive-results';
import { getChannelMeta } from '@/components/app/Inbox/channelMeta';
import form from './editorForm.module.css';
import styles from './ProactiveInsights.module.css';

const T = 'agentEditor.proactive.insights';

export interface ProactiveBreakdownProps {
  breakdown: Breakdown;
  days: 30 | 90;
}

/** web-103, "Qué funciona": enviados, % que respondió y citas + pedidos, por intento, hora, canal y tipo de mensaje. */
export default function ProactiveBreakdown({ breakdown, days }: ProactiveBreakdownProps) {
  const { t, language } = useTranslation();
  const groups: Array<{ key: keyof Breakdown; cuts: ProactiveCut[]; label: (key: string) => string }> = [
    { key: 'attempts', cuts: breakdown.attempts, label: (k) => t(`${T}.attempts.${k}`) },
    { key: 'slots', cuts: breakdown.slots, label: (k) => t(`${T}.slots.${k}`) },
    { key: 'channels', cuts: breakdown.channels, label: (k) => getChannelMeta(k).label },
    { key: 'data', cuts: breakdown.data, label: (k) => t(`${T}.data.${k}`) },
    { key: 'rewrites', cuts: breakdown.rewrites, label: (k) => t(`${T}.rewrites.${k}`) },
  ];

  return (
    <section className={form.section} aria-labelledby="proactive-insights-title">
      <div className={form.sectionText}>
        <h2 id="proactive-insights-title" className={form.sectionTitle}>
          {t(`${T}.title`, { days })}
        </h2>
        <p className={form.sectionDesc}>{t(`${T}.reading`)}</p>
      </div>
      {breakdown.attempts.length === 0 ? (
        <p className={form.help}>{t(`${T}.empty`)}</p>
      ) : (
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">
                <span className="gsSr">{t(`${T}.cut`)}</span>
              </th>
              <th scope="col">{t(`${T}.sent`)}</th>
              <th scope="col">{t(`${T}.replied`)}</th>
              <th scope="col">{t(`${T}.outcomes`)}</th>
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.key}>
              <tr className={styles.group}>
                <th scope="rowgroup" colSpan={4}>
                  {t(`${T}.groups.${g.key}`)}
                </th>
              </tr>
              {g.cuts.map((c) => (
                <tr key={c.key}>
                  <th scope="row">{g.label(c.key)}</th>
                  <td>{c.sent}</td>
                  <td className={styles.rate}>
                    {c.sent < INSIGHT_MIN_CUT ? (
                      <span className={styles.few}>{t(`${T}.few`)}</span>
                    ) : (
                      <>
                        <span className={styles.track} aria-hidden="true">
                          <span className={styles.fill} style={{ width: `${(c.replied / c.sent) * 100}%` }} />
                        </span>
                        <strong>{rateText(c, language)}</strong>
                      </>
                    )}
                  </td>
                  <td>{c.results}</td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      )}
    </section>
  );
}
