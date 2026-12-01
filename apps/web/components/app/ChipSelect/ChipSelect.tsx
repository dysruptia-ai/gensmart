'use client';

import React from 'react';
import { ChevronDown } from 'lucide-react';
import ActionMenu from '../ActionMenu/ActionMenu';
import styles from './ChipSelect.module.css';

export interface ChipSelectOption {
  value: string;
  label: string;
}

export interface ChipSelectProps {
  /** "Estado", "Canal"… */
  label: string;
  /** Texto de la opción "todos" (valor `null`). */
  allLabel: string;
  options: ChipSelectOption[];
  value: string | null;
  onChange: (value: string | null) => void;
}

/**
 * Filtro en chip (web-49, como la barra del mockup): "Estado · Todos ▾". Abre un menú de opciones
 * (menuitemradio) con "Todos" primero. Con un valor elegido, el chip se marca.
 */
export default function ChipSelect({ label, allLabel, options, value, onChange }: ChipSelectProps) {
  const current = options.find((o) => o.value === value) ?? null;
  return (
    <ActionMenu
      kind="radio"
      align="start"
      label={label}
      triggerClassName={`${styles.chip} ${current ? styles.on : ''}`}
      trigger={
        <>
          <span>{label}</span>
          <span aria-hidden="true">·</span>
          <b className={styles.value}>{current?.label ?? allLabel}</b>
          <ChevronDown size={14} aria-hidden="true" />
        </>
      }
      items={[
        { key: '__all', label: allLabel, checked: value === null, onSelect: () => onChange(null) },
        ...options.map((o) => ({ key: o.value, label: o.label, checked: o.value === value, onSelect: () => onChange(o.value) })),
      ]}
    />
  );
}
