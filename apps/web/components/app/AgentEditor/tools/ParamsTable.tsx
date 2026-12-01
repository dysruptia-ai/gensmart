'use client';

import React from 'react';
import { Plus, X } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import TextButton from '../../TextButton/TextButton';
import f from '../editorForm.module.css';
import styles from './Tools.module.css';

export interface ParamRow {
  name: string;
  type: string;
  required: boolean;
  description?: string;
}

export interface ParamsTableProps<T extends ParamRow> {
  label: string;
  rows: T[];
  onChange: (rows: T[]) => void;
  blank: T;
  /** Con columna de descripción (avisos por correo). */
  withDescription?: boolean;
}

/** Parámetros que el agente completa: nombre, tipo, obligatorio (+ descripción) y «+ Agregar parámetro». */
export default function ParamsTable<T extends ParamRow>({ label, rows, onChange, blank, withDescription }: ParamsTableProps<T>) {
  const { t } = useTranslation();
  const set = (i: number, patch: Partial<T>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className={f.field}>
      <span className={f.label}>{label}</span>
      {rows.length > 0 && (
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">{t('agentEditor.tools.params.name')}</th>
              <th scope="col">{t('agentEditor.tools.params.type')}</th>
              {withDescription && <th scope="col">{t('agentEditor.tools.params.description')}</th>}
              <th scope="col" className={styles.center}>
                {t('agentEditor.tools.params.required')}
              </th>
              <th scope="col">
                <span className="gsSr">{t('agentEditor.tools.params.actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>
                  <input
                    className={`${f.input} ${f.mono} ${styles.cellInput}`}
                    value={r.name}
                    placeholder="producto"
                    aria-label={t('agentEditor.tools.params.nameOf', { n: i + 1 })}
                    onChange={(e) => set(i, { name: e.target.value.replace(/\s+/g, '_') } as Partial<T>)}
                  />
                </td>
                <td>
                  <select
                    className={`${f.select} ${styles.cellInput}`}
                    value={r.type}
                    aria-label={t('agentEditor.tools.params.typeOf', { n: i + 1 })}
                    onChange={(e) => set(i, { type: e.target.value } as Partial<T>)}
                  >
                    <option value="string">{t('agentEditor.tools.params.types.string')}</option>
                    <option value="number">{t('agentEditor.tools.params.types.number')}</option>
                    <option value="boolean">{t('agentEditor.tools.params.types.boolean')}</option>
                  </select>
                </td>
                {withDescription && (
                  <td>
                    <input
                      className={`${f.input} ${styles.cellInput}`}
                      value={r.description ?? ''}
                      aria-label={t('agentEditor.tools.params.descriptionOf', { n: i + 1 })}
                      onChange={(e) => set(i, { description: e.target.value } as Partial<T>)}
                    />
                  </td>
                )}
                <td className={styles.center}>
                  <input
                    type="checkbox"
                    checked={r.required}
                    aria-label={t('agentEditor.tools.params.requiredOf', { n: i + 1 })}
                    onChange={(e) => set(i, { required: e.target.checked } as Partial<T>)}
                  />
                </td>
                <td>
                  <button
                    type="button"
                    className={styles.iconBtn}
                    aria-label={t('agentEditor.tools.params.remove', { name: r.name || String(i + 1) })}
                    onClick={() => onChange(rows.filter((_, j) => j !== i))}
                  >
                    <X size={15} aria-hidden="true" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <TextButton className={styles.addLink} onClick={() => onChange([...rows, { ...blank }])}>
        <Plus size={13} aria-hidden="true" /> {t('agentEditor.tools.params.add')}
      </TextButton>
    </div>
  );
}
