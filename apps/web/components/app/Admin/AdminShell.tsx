'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Menu, X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslation } from '@/hooks/useTranslation';
import { trapTab } from '@/lib/focus-trap';
import Spinner from '@/components/ui/Spinner';
import { useIsDesktop } from '@/components/app/AppShell/useShellData';
import AdminRail, { ADMIN_NAV } from './AdminRail';
import styles from './AdminShell.module.css';

function activeId(pathname: string): string | null {
  if (pathname === '/admin') return 'dashboard';
  return ADMIN_NAV.find((i) => pathname === i.href || pathname.startsWith(`${i.href}/`))?.id ?? null;
}

/**
 * Shell de Admin (web-61): menú propio con los tokens de la plataforma (`--app-*`), fuera de gsLegacy.
 * El permiso real lo decide `admin/layout.tsx` en el servidor (session-check) y la API (requireSuperAdmin).
 */
export default function AdminShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, isLoading, isAuthenticated, logout } = useAuth();
  const { t } = useTranslation();
  const isDesktop = useIsDesktop();
  const [drawerAt, setDrawerAt] = useState<string | null>(null);
  const drawerOpen = drawerAt === pathname;
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const drawerCloseRef = useRef<HTMLButtonElement>(null);
  const active = activeId(pathname);

  // Defensa extra: la puerta real es el servidor
  useEffect(() => {
    if (!isLoading && !isAuthenticated) router.replace('/login');
    else if (!isLoading && isAuthenticated && !user?.isSuperAdmin) router.replace('/dashboard');
  }, [isLoading, isAuthenticated, user, router]);

  // Título de la pestaña en el idioma activo ("Organizaciones · Admin | GenSmart")
  const tabTitle = active ? `${t(`admin.shell.nav.${active}`)} · Admin | GenSmart` : 'Admin | GenSmart';
  useEffect(() => {
    const apply = () => {
      if (document.title !== tabTitle) document.title = tabTitle;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [tabTitle]);

  const closeDrawer = useCallback(() => {
    setDrawerAt(null);
    menuButtonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!drawerOpen) return;
    drawerCloseRef.current?.focus();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [drawerOpen]);

  const handleLogout = useCallback(async () => {
    await logout();
    router.replace('/login');
  }, [logout, router]);

  if (isLoading) {
    return (
      <div className={`gsApp ${styles.loading}`}>
        <Spinner size="lg" />
      </div>
    );
  }
  if (!isAuthenticated || !user?.isSuperAdmin) return null;

  const railProps = { active, userName: user.name, onLogout: () => void handleLogout() };

  return (
    <div className={`gsApp gsShell ${styles.shell}`}>
      {isDesktop ? (
        <aside className={styles.railCol}>
          <AdminRail {...railProps} />
        </aside>
      ) : (
        <header className={styles.topBar}>
          <button
            ref={menuButtonRef}
            type="button"
            className={styles.barButton}
            onClick={() => setDrawerAt(pathname)}
            aria-label={t('admin.shell.openMenu')}
            aria-expanded={drawerOpen}
            aria-haspopup="dialog"
          >
            <Menu size={22} aria-hidden="true" />
          </button>
          <Link href="/admin/dashboard" className={`${styles.logo} ${styles.logoSm}`} aria-label={t('admin.shell.home')}>
            <span aria-hidden="true">
              <span className={styles.gen}>Gen</span>
              <span className={styles.smart}>Smart</span>
            </span>
          </Link>
          <span className={styles.badge}>{t('admin.shell.brand')}</span>
        </header>
      )}

      <main id="main" className={styles.content}>
        {children}
      </main>

      {!isDesktop && drawerOpen && (
        <div
          className={styles.drawerScrim}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closeDrawer();
          }}
        >
          <div
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label={t('admin.shell.navLabel')}
            className={styles.drawer}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                closeDrawer();
              } else {
                trapTab(e, drawerRef.current);
              }
            }}
          >
            <AdminRail {...railProps} onNavigate={closeDrawer} />
            <button
              ref={drawerCloseRef}
              type="button"
              className={styles.drawerClose}
              onClick={closeDrawer}
              aria-label={t('admin.shell.closeMenu')}
            >
              <X size={22} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
