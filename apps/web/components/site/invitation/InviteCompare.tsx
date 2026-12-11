'use client';

import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from '../useReducedMotion';
import styles from './InvitationPage.module.css';

interface Side {
  label: string;
  big: string;
  text: string;
  from: string;
  to: string;
}

/** "El mismo mensaje, con y sin agente": las barras se llenan al entrar en pantalla (sin animar con movimiento reducido). */
export default function InviteCompare({ no, yes }: { no: Side; yes: Side }) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || reduced || !('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setSeen(true);
          io.disconnect();
        }
      },
      { threshold: 0.4 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [reduced]);

  const on = seen || reduced;
  const side = (s: Side, kind: 'no' | 'yes') => (
    <div className={styles[kind]}>
      <small>{s.label}</small>
      <span className={styles.big}>{s.big}</span>
      <p>{s.text}</p>
      <div className={styles.bar} aria-hidden="true"><i /></div>
      <div className={styles.tl}>
        <span>{s.from}</span>
        <span>{s.to}</span>
      </div>
    </div>
  );
  return (
    <div ref={ref} className={[styles.vs, on ? styles.vsOn : '', reduced ? styles.vsStatic : ''].filter(Boolean).join(' ')}>
      {side(no, 'no')}
      {side(yes, 'yes')}
    </div>
  );
}
