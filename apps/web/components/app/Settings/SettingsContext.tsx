'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';

export interface SettingsOrg {
  id: string;
  name: string;
  plan: string;
  settings: { timezone?: string; [key: string]: unknown };
  created_at: string;
  parent: { id: string; name: string } | null;
}

interface SettingsContextValue {
  org: SettingsOrg | null;
  failed: boolean;
  setOrg: (org: SettingsOrg) => void;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

/**
 * La organización para todas las pestañas de Ajustes (web-58): una sola petición a `/api/organization`
 * al entrar a Ajustes, no una por pantalla. General la reemplaza al guardar.
 */
export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const [org, setOrgState] = useState<SettingsOrg | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .get<SettingsOrg>('/api/organization')
      .then((o) => {
        if (alive) setOrgState({ ...o, settings: o.settings ?? {}, parent: o.parent ?? null });
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const setOrg = useCallback((o: SettingsOrg) => setOrgState(o), []);
  const value = useMemo(() => ({ org, failed, setOrg }), [org, failed, setOrg]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettingsOrg(): SettingsContextValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useSettingsOrg must be used inside SettingsProvider');
  return ctx;
}
