'use client';

import { useEffect, useState } from 'react';
import styles from './InvitationPage.module.css';

/**
 * Barra fija en el teléfono (≤900 px): aparece cuando ni el formulario ni el cierre están a la vista y ya se
 * bajó un poco. Lleva al formulario (`#crear`).
 */
export default function InviteStickyBar({ label }: { label: string }) {
  const [on, setOn] = useState(false);

  useEffect(() => {
    const form = document.getElementById('crear');
    const close = document.querySelector('[data-invite-close]');
    if (!form || !close || !('IntersectionObserver' in window)) return;
    const vis = { form: true, close: false };
    const update = () => setOn(!vis.form && !vis.close && window.scrollY > 300);
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.target === form) vis.form = e.isIntersecting;
        else vis.close = e.isIntersecting;
      }
      update();
    });
    io.observe(form);
    io.observe(close);
    window.addEventListener('scroll', update, { passive: true });
    return () => {
      io.disconnect();
      window.removeEventListener('scroll', update);
    };
  }, []);

  return (
    <div className={[styles.sticky, on ? styles.stickyOn : ''].filter(Boolean).join(' ')} aria-hidden={!on}>
      <a className={styles.stickyBtn} href="#crear" tabIndex={on ? 0 : -1}>
        {label}
      </a>
    </div>
  );
}
