'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowLeft, Building2, LayoutDashboard, LogOut, Mail, Plug, SlidersHorizontal } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import ShellThemeButton from '@/components/app/AppShell/ShellThemeButton';
import styles from './AdminShell.module.css';

export const ADMIN_NAV = [
  { id: 'dashboard', href: '/admin/dashboard', icon: LayoutDashboard },
  { id: 'organizations', href: '/admin/organizations', icon: Building2 },
  { id: 'newsletter', href: '/admin/newsletter', icon: Mail },
  { id: 'settings', href: '/admin/settings', icon: SlidersHorizontal },
  { id: 'mcp', href: '/admin/mcp-providers', icon: Plug },
] as const;

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join('');
}

export interface AdminRailProps {
  active: string | null;
  userName: string;
  onLogout: () => void;
  /** En el cajón: se cierra al navegar. */
  onNavigate?: () => void;
}

/** El riel de Admin (248 px desde 1080 px; también es el contenido del cajón en el teléfono). */
export default function AdminRail({ active, userName, onLogout, onNavigate }: AdminRailProps) {
  const { t } = useTranslation();
  return (
    <div className={styles.rail}>
      <div className={styles.brand}>
        <Link href="/admin/dashboard" className={styles.logo} aria-label={t('admin.shell.home')} onClick={onNavigate}>
          <span aria-hidden="true">
            <span className={styles.gen}>Gen</span>
            <span className={styles.smart}>Smart</span>
          </span>
        </Link>
        <span className={styles.badge}>{t('admin.shell.brand')}</span>
      </div>
      <nav className={styles.nav} aria-label={t('admin.shell.navLabel')}>
        <ul className={styles.list}>
          {ADMIN_NAV.map((item) => {
            const Icon = item.icon;
            const isActive = item.id === active;
            return (
              <li key={item.id}>
                <Link
                  href={item.href}
                  className={`${styles.item} ${isActive ? styles.active : ''}`}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={onNavigate}
                >
                  <Icon size={17} className={styles.icon} aria-hidden="true" />
                  <span>{t(`admin.shell.nav.${item.id}`)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <Link href="/dashboard" className={styles.back}>
        <ArrowLeft size={15} aria-hidden="true" />
        {t('admin.shell.back')}
      </Link>
      <div className={styles.foot}>
        <span className={styles.avatar} aria-hidden="true">
          {initials(userName)}
        </span>
        <span className={styles.who}>
          <b className={styles.whoName}>{userName}</b>
          <span className={styles.whoTeam}>{t('admin.shell.team')}</span>
        </span>
        <ShellThemeButton />
        <button
          type="button"
          className={styles.logout}
          onClick={onLogout}
          aria-label={t('admin.shell.logout')}
          title={t('admin.shell.logout')}
        >
          <LogOut size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
