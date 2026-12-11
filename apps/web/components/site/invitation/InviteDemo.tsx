'use client';

import { useEffect, useRef, useState } from 'react';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import { useReducedMotion } from '../useReducedMotion';
import styles from './InviteDemo.module.css';

const T = 'site.invite.demo';
/** Pasos de la conversación (ms desde que entra en pantalla), como el diseño. */
const STEPS: Array<[number, number, 'typing' | 'online' | null]> = [
  [500, 1, null],
  [1500, 1, 'typing'],
  [2900, 2, 'online'],
  [4700, 3, null],
  [5600, 3, 'typing'],
  [7200, 4, 'online'],
  [8400, 5, null],
  [9000, 6, null],
];

/**
 * La conversación de las 11:48 p.m. Todo el texto está en el HTML desde el servidor (los mensajes solo
 * aparecen con opacidad): sin saltos de diseño. Con movimiento reducido o sin IntersectionObserver, completa.
 */
export default function InviteDemo() {
  const { t } = useSiteTranslation();
  const reduced = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(0);
  const [status, setStatus] = useState<'online' | 'typing'>('online');

  useEffect(() => {
    const el = ref.current;
    if (!el || reduced || !('IntersectionObserver' in window)) return;
    const timers: number[] = [];
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        for (const [ms, n, st] of STEPS) {
          timers.push(window.setTimeout(() => {
            setShown(n);
            if (st) setStatus(st);
          }, ms));
        }
      },
      { threshold: 0.15 }
    );
    io.observe(el);
    return () => {
      io.disconnect();
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [reduced]);

  const all = reduced ? 6 : shown;
  const on = (n: number) => (all >= n ? styles.on : '');
  return (
    <div ref={ref} className={styles.demo} role="group" aria-label={t(`${T}.label`)}>
      <div className={styles.clock}>
        <div>
          <small>{t(`${T}.clockLabel`)}</small>
          <b>{t(`${T}.clockTime`)}</b>
        </div>
        <span className={`${styles.fast} ${on(6)}`}>{t(`${T}.fast`)}</span>
      </div>
      <div className={styles.chat}>
        <div className={styles.head}>
          <strong>{t(`${T}.chatName`)}</strong>
          <span className={styles.st} aria-hidden="true">{t(`${T}.${reduced ? 'online' : status}`)}</span>
        </div>
        <p className={`${styles.dm} ${styles.c} ${on(1)}`}>{t(`${T}.m1`)}</p>
        <p className={`${styles.dm} ${styles.a} ${on(2)}`}>{t(`${T}.m2`)}</p>
        <p className={`${styles.dm} ${styles.c} ${on(3)}`}>{t(`${T}.m3`)}</p>
        <p className={`${styles.dm} ${styles.a} ${on(4)}`}>
          {t(`${T}.m4`)}
          <span className={styles.pr}>{t(`${T}.m4a`)}</span>
          <span className={styles.pr}>{t(`${T}.m4b`)}</span>
          <span className={styles.ask}>{t(`${T}.m4c`)}</span>
        </p>
        <p className={`${styles.record} ${on(5)}`}>{t(`${T}.record`)}</p>
      </div>
    </div>
  );
}
