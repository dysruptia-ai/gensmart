'use client';

import React, { useId, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import styles from './Finance.module.css';

export interface FinanceHelpProps {
  /** Cómo se calcula (texto corto). */
  text: string;
  /** Nombre del número, para el lector de pantalla. */
  label: string;
}

/** Ayuda corta de un número: se abre al pasar el puntero, con el foco o al tocar. */
export default function FinanceHelp({ text, label }: FinanceHelpProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<'start' | 'end'>('start');
  const ref = useRef<HTMLButtonElement>(null);
  // Se abre hacia el lado con más espacio (no se sale de la pantalla)
  const place = () => {
    const r = ref.current?.getBoundingClientRect();
    if (r) setSide(r.left > window.innerWidth / 2 ? 'end' : 'start');
  };
  return (
    <span className={styles.help} data-open={open || undefined} data-side={side} onMouseEnter={place}>
      <button
        ref={ref}
        type="button"
        className={styles.helpBtn}
        aria-label={label}
        aria-describedby={id}
        aria-expanded={open}
        onFocus={place}
        onClick={() => setOpen((o) => !o)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
        }}
      >
        <Info size={13} aria-hidden="true" />
      </button>
      <span id={id} role="tooltip" className={styles.helpTip}>
        {text}
      </span>
    </span>
  );
}
