import React from 'react';
import Link from 'next/link';
import { ISOTIPO_G, ISOTIPO_GROUP_TRANSFORM, ISOTIPO_S, ISOTIPO_VIEWBOX } from './isotipoPaths';
import styles from './ShellLogo.module.css';

export interface ShellLogoProps {
  label: string;
  /** `full`: "GenSmart"; `mark`: el isotipo GS del manual de marca (riel encogido). */
  variant?: 'full' | 'mark';
  size?: 'md' | 'sm';
  onNavigate?: () => void;
}

/**
 * Logo del shell. `full`: texto (Handjet), "Gen" con la tinta del tema y "Smart" en verde. `mark`
 * (web-71d): el isotipo GS con los trazos oficiales; la G con la tinta del tema (claro: "Sobre blanco",
 * noche: "Sobre tinta") y la S con el verde de "Smart". El color lo dan las variables del tema: sin parpadeo.
 */
export default function ShellLogo({ label, variant = 'full', size = 'md', onNavigate }: ShellLogoProps) {
  return (
    <Link
      href="/dashboard"
      aria-label={label}
      className={`${styles.logo} ${size === 'sm' ? styles.sm : ''} ${variant === 'mark' ? styles.markLink : ''}`}
      onClick={onNavigate}
    >
      {variant === 'mark' ? (
        <svg className={styles.mark} viewBox={ISOTIPO_VIEWBOX} aria-hidden="true" focusable="false">
          <g transform={ISOTIPO_GROUP_TRANSFORM}>
            <path className={styles.markG} transform={ISOTIPO_G.transform} d={ISOTIPO_G.d} />
            <path className={styles.markS} transform={ISOTIPO_S.transform} d={ISOTIPO_S.d} />
          </g>
        </svg>
      ) : (
        <span aria-hidden="true">
          <span className={styles.gen}>Gen</span>
          <span className={styles.smart}>Smart</span>
        </span>
      )}
    </Link>
  );
}
