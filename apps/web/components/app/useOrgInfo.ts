'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { validTimeZone } from './Inbox/inboxFormat';

export interface OrgInfo {
  plan: string;
  /** Zona de Ajustes si es válida; `undefined` = la del navegador. */
  timeZone: string | undefined;
}

/** Plan y zona horaria de la organización (`GET /api/organization`), para las pantallas nuevas. */
export function useOrgInfo(): OrgInfo | null {
  const [info, setInfo] = useState<OrgInfo | null>(null);
  useEffect(() => {
    let alive = true;
    api
      .get<{ plan?: string; settings?: { timezone?: unknown } }>('/api/organization')
      .then((org) => {
        if (alive) setInfo({ plan: org.plan ?? 'solo', timeZone: validTimeZone(org.settings?.timezone) });
      })
      .catch(() => {
        if (alive) setInfo({ plan: 'solo', timeZone: undefined });
      });
    return () => {
      alive = false;
    };
  }, []);
  return info;
}
