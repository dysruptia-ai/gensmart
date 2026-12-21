'use client';

import React, { useId, useState } from 'react';
import { validateCadence, type CadenceError, type ProactiveCadence } from '@gensmart/shared';
import { useTranslation } from '@/hooks/useTranslation';
import { ATTEMPT_UNITS, minutesToUnit, unitToMinutes, type CadenceUnit } from './proactiveFormat';
import form from './editorForm.module.css';
import styles from './ProactiveTab.module.css';

export interface CadenceEditorProps {
  value: ProactiveCadence;
  onChange: (next: ProactiveCadence) => void;
  disabled?: boolean;
  /** Admin muestra las filas compactas, sin la explicación de cada límite. */
  compact?: boolean;
  /** Prefijo para los ids (varias tablas en la misma página). */
  idPrefix?: string;
}

type Attempt = 1 | 2 | 3;

/** Los errores de un intento, con el texto de la regla (la misma `validateCadence` de la API y el motor). */
export function cadenceErrorsFor(errors: CadenceError[], attempt: Attempt | 'cadence'): CadenceError[] {
  return errors.filter((e) => e.field === (attempt === 'cadence' ? 'cadence' : `attempt${attempt}`));
}

/** Tres filas: número + unidad, casilla para desactivar el 2 o el 3, el límite y los errores en vivo. */
export default function CadenceEditor({ value, onChange, disabled, compact, idPrefix }: CadenceEditorProps) {
  const { t } = useTranslation();
  const uid = useId();
  const base = idPrefix ?? uid;
  // Lo escrito se guarda tal cual (para poder borrar y escribir); la cadencia lleva los minutos
  const initial = (a: Attempt) => {
    const min = a === 1 ? value.attempt1.afterAgentReplyMin : a === 2 ? value.attempt2?.afterCustomerMin : value.attempt3?.afterCustomerMin;
    const p = minutesToUnit(min ?? (a === 2 ? 20 * 60 : 3 * 1440), a);
    return { text: String(p.value), unit: p.unit };
  };
  const [fields, setFields] = useState<Record<Attempt, { text: string; unit: CadenceUnit }>>({ 1: initial(1), 2: initial(2), 3: initial(3) });
  const errors = validateCadence(value);

  const build = (next: Record<Attempt, { text: string; unit: CadenceUnit }>, on2: boolean, on3: boolean): ProactiveCadence => ({
    attempt1: { afterAgentReplyMin: unitToMinutes(next[1].text, next[1].unit) },
    attempt2: on2 ? { afterCustomerMin: unitToMinutes(next[2].text, next[2].unit) } : null,
    attempt3: on3 ? { afterCustomerMin: unitToMinutes(next[3].text, next[3].unit) } : null,
  });
  const on2 = value.attempt2 !== null;
  const on3 = value.attempt3 !== null;
  const update = (a: Attempt, p: Partial<{ text: string; unit: CadenceUnit }>) => {
    const next = { ...fields, [a]: { ...fields[a], ...p } };
    setFields(next);
    onChange(build(next, on2, on3));
  };
  const toggle = (a: 2 | 3, on: boolean) => onChange(build(fields, a === 2 ? on : on2, a === 3 ? on : on3));

  const row = (a: Attempt) => {
    const enabled = a === 1 || (a === 2 ? on2 : on3);
    const errs = cadenceErrorsFor(errors, a);
    const errId = `${base}-a${a}-err`;
    return (
      <div key={a} className={styles.cadenceRow}>
        <div className={styles.cadenceHead}>
          <span className={form.label}>{t(`agentEditor.proactive.custom.attempt${a}`)}</span>
          {a !== 1 && (
            <label className={styles.cadenceToggle}>
              <input type="checkbox" checked={enabled} disabled={disabled} onChange={(e) => toggle(a, e.target.checked)} />
              {t('agentEditor.proactive.custom.enabled')}
            </label>
          )}
        </div>
        {enabled && (
          <div className={form.inline}>
            <input
              id={`${base}-a${a}`}
              type="number"
              inputMode="decimal"
              min={0}
              className={`${form.input} ${styles.cadenceInput}`}
              value={fields[a].text}
              disabled={disabled}
              aria-label={t(`agentEditor.proactive.custom.attempt${a}`)}
              aria-invalid={errs.length > 0}
              aria-describedby={errs.length ? errId : undefined}
              onChange={(e) => update(a, { text: e.target.value })}
            />
            <select
              className={form.select}
              value={fields[a].unit}
              disabled={disabled || ATTEMPT_UNITS[a].length === 1}
              aria-label={t('agentEditor.proactive.custom.unit')}
              onChange={(e) => update(a, { unit: e.target.value as CadenceUnit })}
            >
              {ATTEMPT_UNITS[a].map((u) => (
                <option key={u} value={u}>
                  {t(`agentEditor.proactive.custom.units.${u}`)}
                </option>
              ))}
            </select>
            <span className={form.suffix}>{t(a === 1 ? 'agentEditor.proactive.custom.fromAgent' : 'agentEditor.proactive.custom.fromCustomer')}</span>
          </div>
        )}
        {!compact && <span className={form.help}>{t(`agentEditor.proactive.custom.limit${a}`)}</span>}
        {enabled &&
          errs.map((e) => (
            <span key={e.code} id={errId} className={styles.cadenceError} role="alert">
              {t(`agentEditor.proactive.cadenceErrors.${e.code}`)}
            </span>
          ))}
      </div>
    );
  };

  return (
    <div className={styles.cadenceEditor}>
      {row(1)}
      {row(2)}
      {row(3)}
      {!compact && <span className={form.help}>{t('agentEditor.proactive.custom.noThirdOnMeta')}</span>}
    </div>
  );
}
