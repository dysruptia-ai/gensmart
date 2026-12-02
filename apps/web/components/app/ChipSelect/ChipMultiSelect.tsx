'use client';

import React, { useEffect, useRef } from 'react';
import { ChevronDown } from 'lucide-react';
import ActionMenu from '../ActionMenu/ActionMenu';
import type { ChipSelectOption } from './ChipSelect';
import styles from './ChipSelect.module.css';

export interface ChipMultiSelectProps {
  /** "Etapa"… */
  label: string;
  /** Texto con nada elegido ("Todas"); también es la opción que limpia. */
  allLabel: string;
  options: ChipSelectOption[];
  value: readonly string[];
  onChange: (value: string[]) => void;
  /** "2" en el teléfono, en vez de la lista de nombres. */
  compact?: boolean;
}

/**
 * Filtro en chip con varias opciones (web-55, "Etapa · Lead, Oportunidad ▾"). El menú usa casillas
 * (menuitemcheckbox) y no se cierra al marcar; "Todas" primero limpia la selección.
 */
export default function ChipMultiSelect({ label, allLabel, options, value, onChange, compact }: ChipMultiSelectProps) {
  // La selección más reciente: dos clics seguidos no esperan a que vuelva `value` (p. ej. desde la URL)
  const latest = useRef<readonly string[]>(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);
  const chosen = options.filter((o) => value.includes(o.value));
  const toggle = (v: string) => {
    const cur = latest.current;
    const next = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v];
    // En el orden de las opciones, para que la URL no dependa del orden de los clics
    const ordered = options.map((o) => o.value).filter((x) => next.includes(x));
    latest.current = ordered;
    onChange(ordered);
  };
  const text = chosen.length === 0 ? allLabel : chosen.map((o) => o.label).join(', ');
  return (
    <ActionMenu
      kind="check"
      align="start"
      label={label}
      triggerClassName={`${styles.chip} ${chosen.length ? styles.on : ''}`}
      trigger={
        <>
          <span>{label}</span>
          <span aria-hidden="true">·</span>
          {compact && chosen.length > 0 ? (
            <>
              <b className={styles.value} aria-hidden="true">
                {chosen.length}
              </b>
              <span className="gsSr">{text}</span>
            </>
          ) : (
            <b className={styles.value}>{text}</b>
          )}
          <ChevronDown size={14} aria-hidden="true" />
        </>
      }
      items={[
        {
          key: '__all',
          label: allLabel,
          checked: chosen.length === 0,
          onSelect: () => {
            latest.current = [];
            onChange([]);
          },
        },
        ...options.map((o) => ({ key: o.value, label: o.label, checked: value.includes(o.value), onSelect: () => toggle(o.value) })),
      ]}
    />
  );
}
