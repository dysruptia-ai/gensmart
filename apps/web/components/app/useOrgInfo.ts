'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { validTimeZone } from './Inbox/inboxFormat';

export interface OrgInfo {
  plan: string;
  /** Zona de Ajustes si es válida; `undefined` = la del navegador. */
  timeZone: string | undefined;
  /** web-53: `organizations.settings.language` (`es` si no hay). */
  language: 'es' | 'en';
  /** web-60: el nombre de la organización y, en una subcuenta, su madre (null si no es subcuenta). */
  name: string;
  parent: { id: string; name: string; canSwitch: boolean } | null;
}

/** Plan y zona horaria de la organización (`GET /api/organization`), para las pantallas nuevas. */
export function useOrgInfo(): OrgInfo | null {
  const [info, setInfo] = useState<OrgInfo | null>(null);
  useEffect(() => {
    let alive = true;
    api
      .get<{
        name?: string;
        plan?: string;
        settings?: { timezone?: unknown; language?: unknown };
        parent?: { id: string; name: string; canSwitch?: boolean } | null;
      }>('/api/organization')
      .then((org) => {
        if (alive)
          setInfo({
            plan: org.plan ?? 'solo',
            timeZone: validTimeZone(org.settings?.timezone),
            language: org.settings?.language === 'en' ? 'en' : 'es',
            name: org.name ?? '',
            parent: org.parent ? { id: org.parent.id, name: org.parent.name, canSwitch: org.parent.canSwitch === true } : null,
          });
      })
      .catch(() => {
        if (alive) setInfo({ plan: 'solo', timeZone: undefined, language: 'es', name: '', parent: null });
      });
    return () => {
      alive = false;
    };
  }, []);
  return info;
}
