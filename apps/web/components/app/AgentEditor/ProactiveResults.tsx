'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useTranslation } from '@/hooks/useTranslation';
import { formatDateTime } from '@/lib/formatters';
import { formatMoney, salesText, type ProactiveResults as Results } from '@/lib/proactive-results';
import AppButton from '@/components/app/AppButton/AppButton';
import { getChannelMeta } from '@/components/app/Inbox/channelMeta';
import periodStyles from '@/components/app/Reports/PeriodSwitch.module.css';
import type { SuggestionChange } from '@gensmart/shared';
import { useApiData } from '../useApiData';
import ProactiveBreakdown from './ProactiveBreakdown';
import ProactiveSuggestions from './ProactiveSuggestions';
import form from './editorForm.module.css';
import tab from './ProactiveTab.module.css';
import styles from './ProactiveResults.module.css';

const PERIODS = [30, 90] as const;
const T = 'agentEditor.proactive.results';

export interface ProactiveResultsProps {
  agentId: string;
  /** Cambia al guardar la configuración: el valor estimado se vuelve a calcular. */
  version: number;
  /** Datos ya cargados (pruebas): no se piden a la API. */
  preload?: Results | null;
  /** web-103: "Aplicar" en una sugerencia (carga el formulario, no guarda). */
  onApply: (change: SuggestionChange) => void;
  notify: (text: string) => void;
}

/** Resultados (web-102: conversaciones, citas, pedidos y dinero; lo real y lo estimado, separados), "Qué funciona" y sugerencias (web-103). */
export default function ProactiveResults({ agentId, version, preload, onApply, notify }: ProactiveResultsProps) {
  const { t, language } = useTranslation();
  const [days, setDays] = useState<30 | 90>(30);
  const loaded = useApiData<Results>(preload === undefined ? `/api/agents/${agentId}/proactive/results?days=${days}&v=${version}` : null);
  const data = preload === undefined ? loaded.data : preload;
  const est = data?.estimated ?? null;
  // Con más de una moneda a la vista, cada cifra lleva su código
  const mixed = !!data && new Set([...data.sales.map((s) => s.currency), ...(est ? [est.currency] : [])]).size > 1;

  const cells: Array<[string, string | number]> = data
    ? [
        ['recovered', data.recovered],
        ['advanced', data.advanced],
        ['appointments', data.appointments],
        ['orders', data.orders],
        ['sales', data.sales.length ? salesText(data.sales, language, est ? [est.currency] : []) : '—'],
      ]
    : [];
  const breakdown = est
    ? [
        est.appointmentValue !== null &&
          t(`${T}.estimatedAppointments`, { count: est.appointments, value: formatMoney({ currency: est.currency, total: est.appointmentValue }, language) }),
        est.leadValue !== null && t(`${T}.estimatedLeads`, { count: est.leads, value: formatMoney({ currency: est.currency, total: est.leadValue }, language) }),
      ].filter((x): x is string => !!x)
    : [];

  return (
    <>
      <section className={form.section} aria-labelledby="proactive-results-title" aria-busy={loaded.loading || undefined}>
        <div className={styles.head}>
          <div className={form.sectionText}>
            <h2 id="proactive-results-title" className={form.sectionTitle}>
              {t(`${T}.title`, { days })}
            </h2>
            <p className={form.sectionDesc}>{t(`${T}.reading`)}</p>
          </div>
          <div className={periodStyles.switch} role="group" aria-label={t(`${T}.period`)}>
            {PERIODS.map((p) => (
              <button key={p} type="button" aria-pressed={days === p} onClick={() => setDays(p)}>
                {t(`${T}.days`, { days: p })}
              </button>
            ))}
          </div>
        </div>

        {loaded.error ? (
          <div className={form.inline}>
            <span className={form.help}>{t(`${T}.error`)}</span>
            <AppButton size="sm" variant="secondary" fullWidth={false} onClick={loaded.reload}>
              {t('agentEditor.proactive.retry')}
            </AppButton>
          </div>
        ) : !data ? (
          <span className={form.help}>{t('agentEditor.proactive.loading')}</span>
        ) : (
          <>
            <dl className={`${tab.metrics} ${styles.metrics}`}>
              {cells.map(([key, value]) => (
                <div key={key} className={tab.metric}>
                  <dt>{t(`${T}.${key}`)}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            {est && (
              <div className={styles.estimate}>
                <p>
                  {t(`${T}.estimated`)} <strong>{formatMoney(est, language, mixed)}</strong> {t(`${T}.estimatedNote`)}
                </p>
                <p className={form.help}>
                  {breakdown.join(' + ')}. {t(`${T}.estimatedOnce`)}
                </p>
              </div>
            )}
            {data.storeSalesNotCounted && <p className={form.help}>{t(`${T}.storeNote`)}</p>}

            {data.conversations.length === 0 ? (
              <p className={form.help}>{t(`${T}.empty`)}</p>
            ) : (
              <div>
                <h3 className={form.label}>{t(`${T}.listTitle`)}</h3>
                <ul className={styles.list}>
                  {data.conversations.map((c) => (
                    <li key={c.conversationId}>
                      <Link href={`/dashboard/conversations/${c.conversationId}`} className={styles.item}>
                        <span className={styles.name}>{c.contactName ?? t('agentEditor.proactive.noName')}</span>
                        <span className={styles.meta}>
                          {getChannelMeta(c.channel).label} · {t(`${T}.attempt`, { attempt: c.attempt })} · {formatDateTime(c.at, language)}
                        </span>
                        <span className={styles.result}>{t(`${T}.kinds.${c.result}`)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </section>
      {data?.breakdown && <ProactiveBreakdown breakdown={data.breakdown} days={data.days} />}
      {data?.suggestions && (
        <ProactiveSuggestions agentId={agentId} suggestions={data.suggestions} onApply={onApply} onDismissed={loaded.reload} notify={notify} />
      )}
    </>
  );
}
