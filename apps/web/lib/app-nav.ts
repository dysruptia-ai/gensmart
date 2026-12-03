import {
  BookOpen,
  Bot,
  Calendar,
  CreditCard,
  Filter,
  GraduationCap,
  Handshake,
  Home,
  Inbox,
  LineChart,
  Settings,
  Users,
  type LucideIcon,
} from 'lucide-react';

/**
 * Registro único del menú del dashboard (web-40). Lo usan el riel, el riel encogido de la
 * Bandeja, el cajón en móvil, la paleta Ctrl/Cmd+K y el título de la pestaña.
 */
export type AppNavGroupId = 'operations' | 'agents' | 'business';

export type AppNavItemId =
  | 'today'
  | 'inbox'
  | 'contacts'
  | 'pipeline'
  | 'calendar'
  | 'agents'
  | 'training'
  | 'knowledge'
  | 'reports'
  | 'billing'
  | 'partners'
  | 'settings';

export interface AppNavItem {
  id: AppNavItemId;
  /** Clave de i18n del nombre (i18n/app). */
  labelKey: string;
  /** Clave de i18n del subtítulo, para la cabecera de las pantallas nuevas. */
  subtitleKey: string;
  href: string;
  icon: LucideIcon;
  /**
   * Qué contenedor pinta el shell:
   * - `legacy`: pantalla del dashboard viejo, dentro de `gsLegacy` (platform.css) hasta que llegue su diseño;
   * - `ready`: pantalla del diseño nuevo (`gsApp`, tokens `--app-*`), sin el envoltorio viejo;
   * - `pending`: la ruta existe, pero solo con el estado vacío "viene en camino" (también diseño nuevo).
   */
  status: 'legacy' | 'ready' | 'pending';
  /** Activo solo con la ruta exacta (Hoy); el resto, por prefijo. */
  exact?: boolean;
  /**
   * Subrutas que siguen en `legacy` hasta que llegue su diseño (la ruta y sus hijas).
   * web-53: ya no queda ninguna (el alta pasó al asistente nuevo).
   */
  legacySubpaths?: readonly string[];
}

export interface AppNavGroup {
  id: AppNavGroupId;
  labelKey: string;
  items: AppNavItem[];
}

function item(
  id: AppNavItemId,
  href: string,
  icon: LucideIcon,
  status: AppNavItem['status'] = 'legacy',
  exact = false,
  legacySubpaths: readonly string[] = [],
): AppNavItem {
  return {
    id,
    labelKey: `shell.items.${id}.name`,
    subtitleKey: `shell.items.${id}.subtitle`,
    href,
    icon,
    status,
    ...(exact ? { exact } : {}),
    ...(legacySubpaths.length > 0 ? { legacySubpaths } : {}),
  };
}

export const APP_NAV: readonly AppNavGroup[] = [
  {
    id: 'operations',
    labelKey: 'shell.groups.operations',
    items: [
      item('today', '/dashboard', Home, 'ready', true),
      item('inbox', '/dashboard/conversations', Inbox, 'ready'),
      item('contacts', '/dashboard/contacts', Users, 'ready'),
      item('pipeline', '/dashboard/funnel', Filter, 'ready'),
      item('calendar', '/dashboard/calendar', Calendar, 'ready'),
    ],
  },
  {
    id: 'agents',
    labelKey: 'shell.groups.agents',
    items: [
      item('agents', '/dashboard/agents', Bot, 'ready'),
      item('training', '/dashboard/training', GraduationCap, 'ready'),
      item('knowledge', '/dashboard/knowledge', BookOpen, 'ready'),
    ],
  },
  {
    id: 'business',
    labelKey: 'shell.groups.business',
    items: [
      item('reports', '/dashboard/reports', LineChart, 'ready'),
      item('billing', '/dashboard/billing', CreditCard, 'ready'),
      // web-64: el programa de socios es del usuario; visible para cualquier rol y con la cuenta suspendida
      item('partners', '/dashboard/partners', Handshake, 'ready'),
      item('settings', '/dashboard/settings', Settings, 'ready'),
    ],
  },
];

export const APP_NAV_ITEMS: readonly AppNavItem[] = APP_NAV.flatMap((g) => g.items);

export function getNavItem(id: AppNavItemId): AppNavItem {
  const found = APP_NAV_ITEMS.find((i) => i.id === id);
  if (!found) throw new Error(`Unknown nav item: ${id}`);
  return found;
}

function matches(navItem: AppNavItem, pathname: string): boolean {
  if (navItem.exact) return pathname === navItem.href;
  return pathname === navItem.href || pathname.startsWith(`${navItem.href}/`);
}

/** Ítem activo para una ruta (por prefijo, salvo Hoy). `null` si ninguno coincide. */
export function activeNavItem(pathname: string): AppNavItem | null {
  return APP_NAV_ITEMS.find((i) => matches(i, pathname)) ?? null;
}

/**
 * Contenedor que pinta el shell para una ruta. Una ruta fuera del menú sigue como antes
 * (`legacy`); las rutas de `legacySubpaths` (y sus hijas) siguen en `legacy`.
 */
export function routeStatus(pathname: string): AppNavItem['status'] {
  const navItem = activeNavItem(pathname);
  if (!navItem) return 'legacy';
  if (navItem.legacySubpaths?.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return 'legacy';
  }
  return navItem.status;
}

/** La Bandeja usa el riel encogido. */
export function isInboxRoute(pathname: string): boolean {
  return matches(getNavItem('inbox'), pathname);
}
