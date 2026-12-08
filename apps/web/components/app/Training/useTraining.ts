'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { TrainingOverview, TrainingPeriodKey } from './types';

export interface TrainingState {
  /** Lo último cargado (se mantiene mientras carga otro agente o período, para que la pantalla no salte). */
  data: TrainingOverview | null;
  loading: boolean;
  error: boolean;
  reload: () => void;
}

interface Settled {
  key: string;
  data: TrainingOverview | null;
  error: boolean;
}

/** `GET /api/training`. Sin `agentId`, la API elige el agente con más pedidos de ayuda del período. */
export function useTraining(agentId: string | null, period: TrainingPeriodKey): TrainingState {
  const [attempt, setAttempt] = useState(0);
  const key = `${agentId ?? ''}:${period}:${attempt}`;
  const [settled, setSettled] = useState<Settled>({ key: '', data: null, error: false });

  useEffect(() => {
    let alive = true;
    const q = new URLSearchParams({ period });
    if (agentId) q.set('agentId', agentId);
    api
      .get<TrainingOverview>(`/api/training?${q.toString()}`)
      .then((data) => alive && setSettled({ key, data, error: false }))
      .catch(() => alive && setSettled((s) => ({ key, data: s.data, error: true })));
    return () => {
      alive = false;
    };
  }, [agentId, period, key]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const loading = settled.key !== key;
  return { data: settled.data, loading, error: !loading && settled.error, reload };
}
