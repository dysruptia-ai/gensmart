'use client';

import React from 'react';
import Link from 'next/link';
import { useTranslation } from '@/hooks/useTranslation';
import styles from './AdminNewsletter.module.css';

/** Suscriptores / Campañas: dos páginas, enlazadas como pestañas (la URL se comparte y Atrás funciona). */
export default function AdminNewsletterNav({ active }: { active: 'subscribers' | 'campaigns' }) {
  const { t } = useTranslation();
  const items = [
    { id: 'subscribers', href: '/admin/newsletter' },
    { id: 'campaigns', href: '/admin/newsletter/campaigns' },
  ] as const;
  return (
    <nav className={styles.subNav} aria-label={t('admin.newsletter.tabs.label')}>
      {items.map((i) => (
        <Link
          key={i.id}
          href={i.href}
          className={styles.subNavLink}
          aria-current={active === i.id ? 'page' : undefined}
        >
          {t(`admin.newsletter.tabs.${i.id}`)}
        </Link>
      ))}
    </nav>
  );
}
