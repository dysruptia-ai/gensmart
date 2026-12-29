'use client';

import { useId, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
// Mismo diseño (`.builder`) que "Tu agente, en tres pasos" del home
import builder from '../../home/HowItWorksSection/StepBuilder.module.css';
import { useRovingTabs } from '../../solutions/useRovingTabs';
import styles from './Feature.module.css';

export type TabPanel =
  | {
      /** Filas de dato y valor (textos en `p<n>k<i>` y `p<n>v<i>`). */
      rows: number;
      /** Filas con marca de verificación. */
      checks?: readonly number[];
      /** Barra de progreso decorativa. */
      bar?: boolean;
    }
  | { node: ReactNode };

interface FeatureTabsProps {
  /** Grupo de textos: `s<n>`, `s<n>Desc`, `app` y los de cada panel. */
  k: string;
  /** Nombre accesible de las pestañas. */
  label: string;
  panels: readonly TabPanel[];
  /** Valores largos: van debajo de su dato. */
  stacked?: boolean;
}

/** Pasos en pestañas con su vista en la plataforma. Los paneles inactivos salen del servidor con `hidden`. */
export default function FeatureTabs({ k, label, panels, stacked = false }: FeatureTabsProps) {
  const { t } = useSiteTranslation();
  const uid = useId().replace(/:/g, '');
  const { active, select, listRef, tabRef, onKeyDown } = useRovingTabs(panels.length);
  return (
    <div className={builder.builder}>
      <div
        ref={listRef}
        className={builder.tabs}
        role="tablist"
        aria-orientation="vertical"
        aria-label={label}
        onKeyDown={onKeyDown}
      >
        {panels.map((_, i) => (
          <button
            key={i}
            ref={tabRef(i)}
            type="button"
            role="tab"
            id={`${uid}-tab-${i}`}
            aria-selected={i === active}
            aria-controls={`${uid}-panel-${i}`}
            tabIndex={i === active ? 0 : -1}
            className={i === active ? `${builder.tab} ${builder.tabActive}` : builder.tab}
            onClick={() => select(i)}
          >
            <b className={builder.tabTitle}>{t(`${k}.s${i + 1}`)}</b>
            <span className={builder.tabDesc}>{t(`${k}.s${i + 1}Desc`)}</span>
          </button>
        ))}
      </div>
      <div className={builder.app}>
        <div className={builder.appBar}>
          <i className={builder.dot} />
          <i className={builder.dot} />
          <i className={builder.dot} />
          <em className={builder.appTitle}>{t(`${k}.app`)}</em>
        </div>
        <div className={builder.body}>
          {panels.map((panel, i) => {
            const p = `${k}.p${i + 1}`;
            return (
              <div
                key={i}
                role="tabpanel"
                id={`${uid}-panel-${i}`}
                aria-labelledby={`${uid}-tab-${i}`}
                hidden={i !== active}
                className={builder.panel}
              >
                {'node' in panel ? (
                  panel.node
                ) : (
                  <>
                    <h3 className={builder.h4}>{t(`${p}Title`)}</h3>
                    <div className={stacked ? `${builder.kv} ${styles.kvStacked}` : builder.kv}>
                      {Array.from({ length: panel.rows }, (_, r) => (
                        <div key={r}>
                          <span>{t(`${p}k${r + 1}`)}</span>
                          <b>
                            {panel.checks?.includes(r + 1) ? (
                              <Check size="1em" strokeWidth={3} aria-hidden="true" className={builder.kvCheck} />
                            ) : null}
                            {t(`${p}v${r + 1}`)}
                          </b>
                        </div>
                      ))}
                    </div>
                    {panel.bar ? (
                      <div className={builder.bar} aria-hidden="true">
                        <i className={builder.barFill} />
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
