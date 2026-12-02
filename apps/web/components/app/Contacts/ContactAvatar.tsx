import React from 'react';
import { initialsOf } from '../Inbox/inboxFormat';
import styles from './ContactAvatar.module.css';

/** Foto del contacto o sus iniciales (decorativa: el nombre va al lado). */
export default function ContactAvatar({ name, src, size = 'sm' }: { name: string; src: string | null; size?: 'sm' | 'lg' }) {
  const cls = `${styles.avatar} ${styles[size]}`;
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element -- foto del canal, servida por la API
    return <img src={src} alt="" className={cls} />;
  }
  return (
    <span className={cls} aria-hidden="true">
      {initialsOf(name) || name.replace(/\s/g, '').slice(0, 2)}
    </span>
  );
}
