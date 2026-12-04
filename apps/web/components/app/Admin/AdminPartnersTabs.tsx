'use client';

import React from 'react';
import Link from 'next/link';
import { useTranslation } from '@/hooks/useTranslation';
import styles from './AdminPartners.module.css';

const TABS = [
  { id: 'list', href: '/admin/partners' },
  { id: 'payouts', href: '/admin/partners/payouts' },
  { id: 'directory', href: '/admin/partners/directory' },
] as const;

/** web-65: las tres pantallas de Admin › Socios. */
export default function AdminPartnersTabs({ active }: { active: (typeof TABS)[number]['id'] }) {
  const { t } = useTranslation();
  return (
    <nav className={styles.tabs} aria-label={t('admin.partners.tabsLabel')}>
      {TABS.map((tab) => (
        <Link key={tab.id} href={tab.href} className={styles.tab} aria-current={tab.id === active ? 'page' : undefined}>
          {t(`admin.partners.tabs.${tab.id}`)}
        </Link>
      ))}
    </nav>
  );
}
