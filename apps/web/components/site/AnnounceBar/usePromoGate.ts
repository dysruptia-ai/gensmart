'use client';

import { useMemo, useSyncExternalStore } from 'react';
import {
  isAnnouncementActive,
  shouldPrerenderAnnouncement,
  type SiteAnnouncement,
} from '@/lib/site-announcement';

/** setTimeout no admite más de ~24,8 días: más allá, basta con la revisión al cargar. */
const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * web-66b: ¿se pinta algo de la promoción (la barra, la línea de Precios)?
 *
 * - Al compilar (servidor): si hay código y no terminó (`shouldPrerenderAnnouncement`), aunque no haya empezado.
 *   El script de `promoGateScript` lo oculta antes del primer pintado mientras no esté vigente.
 * - Al hidratar: lo que trae el HTML (el elemento `elementId` existe o no), para que no haya diferencias.
 * - Después: la fecha del navegador (`isAnnouncementActive`); se vuelve a revisar al empezar y al terminar.
 */
export function usePromoGate(announcement: SiteAnnouncement, elementId: string): boolean {
  const subscribe = useMemo(
    () => (notify: () => void) => {
      const ids: number[] = [];
      for (const at of [announcement.startsAt, announcement.endsAt]) {
        const ms = Date.parse(at) - Date.now();
        if (ms > 0 && ms <= MAX_TIMEOUT_MS) ids.push(window.setTimeout(notify, ms));
      }
      return () => ids.forEach((id) => window.clearTimeout(id));
    },
    [announcement]
  );
  return useSyncExternalStore(
    subscribe,
    () => isAnnouncementActive(announcement),
    () => (typeof document === 'undefined' ? shouldPrerenderAnnouncement(announcement) : document.getElementById(elementId) !== null)
  );
}
