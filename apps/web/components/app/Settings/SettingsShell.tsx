'use client';

import React, { useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Building2, Database, Key, Settings, Shield, Users, type LucideIcon } from 'lucide-react';
import { PLAN_LIMITS } from '@gensmart/shared';
import { useTranslation } from '@/hooks/useTranslation';
import PageHeader from '../PageHeader/PageHeader';
import { SettingsProvider, useSettingsOrg } from './SettingsContext';
import styles from './SettingsShell.module.css';

interface NavEntry {
  key: string;
  href: string;
  icon: LucideIcon;
  exact?: boolean;
}

const BASE = '/dashboard/settings';
const NAV: NavEntry[] = [
  { key: 'general', href: BASE, icon: Settings, exact: true },
  { key: 'team', href: `${BASE}/team`, icon: Users },
  { key: 'subAccounts', href: `${BASE}/sub-accounts`, icon: Building2 },
  { key: 'security', href: `${BASE}/security`, icon: Shield },
  { key: 'data', href: `${BASE}/data`, icon: Database },
];
const API_KEYS: NavEntry = { key: 'apiKeys', href: `${BASE}/api-keys`, icon: Key };

/** Ajustes (web-58): cabecera, menú propio (lateral en escritorio, pestañas con scroll en el teléfono) y la pantalla. */
export default function SettingsShell({ children }: { children: React.ReactNode }) {
  return (
    <SettingsProvider>
      <Shell>{children}</Shell>
    </SettingsProvider>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  const pathname = usePathname();
  const { org } = useSettingsOrg();
  const plan = org?.plan as keyof typeof PLAN_LIMITS | undefined;
  const enterprise = !!plan && !!PLAN_LIMITS[plan]?.byoApiKey;
  const items = enterprise ? [...NAV, API_KEYS] : NAV;
  const activeRef = useRef<HTMLAnchorElement>(null);

  const isActive = (e: NavEntry) => (e.exact ? pathname === e.href : pathname.startsWith(e.href));

  // En el teléfono las pestañas se desplazan solas: la actual queda a la vista (sin mover la página).
  useEffect(() => {
    const el = activeRef.current;
    const list = el?.parentElement?.parentElement;
    if (!el || !list || list.scrollWidth <= list.clientWidth) return;
    list.scrollLeft = el.parentElement!.offsetLeft - (list.clientWidth - el.offsetWidth) / 2;
  }, [pathname, enterprise]);

  return (
    <div className={styles.page}>
      <PageHeader title={t('settings.title')} subtitle={t('settings.subtitle')} />
      <div className={styles.layout}>
        <nav className={styles.nav} aria-label={t('settings.navLabel')}>
          <ul className={styles.list}>
            {items.map((e) => {
              const Icon = e.icon;
              const active = isActive(e);
              return (
                <li key={e.key} className={styles.li}>
                  <Link
                    ref={active ? activeRef : undefined}
                    href={e.href}
                    className={`${styles.item} ${active ? styles.active : ''}`}
                    aria-current={active ? 'page' : undefined}
                  >
                    <Icon size={16} aria-hidden="true" />
                    {t(`settings.nav.${e.key}`)}
                  </Link>
                </li>
              );
            })}
          </ul>
          {org && !enterprise && (
            <Link href="/dashboard/billing" className={styles.upsell}>
              <Key size={14} aria-hidden="true" />
              {t('settings.nav.apiKeysUpsell')}
            </Link>
          )}
        </nav>
        <div className={styles.content}>{children}</div>
      </div>
    </div>
  );
}
