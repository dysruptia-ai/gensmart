'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

export interface ApiData<T> {
  /** Lo último que cargó (se mantiene mientras carga otra ruta, para que la tarjeta no salte). */
  data: T | null;
  loading: boolean;
  error: boolean;
  reload: () => void;
}

interface Settled<T> {
  key: string;
  data: T | null;
  error: boolean;
}

/**
 * Un GET de la API con estado de carga, error y Reintentar (web-55: cada tarjeta de Hoy carga sola).
 * Con `path` null no pide nada.
 */
export function useApiData<T>(path: string | null): ApiData<T> {
  const [attempt, setAttempt] = useState(0);
  const key = path ? `${path}#${attempt}` : '';
  const [settled, setSettled] = useState<Settled<T>>({ key: '', data: null, error: false });

  useEffect(() => {
    if (!path) return;
    let alive = true;
    api
      .get<T>(path)
      .then((data) => alive && setSettled({ key, data, error: false }))
      .catch(() => alive && setSettled((s) => ({ key, data: s.data, error: true })));
    return () => {
      alive = false;
    };
  }, [path, key]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const loading = !!path && settled.key !== key;
  return { data: settled.data, loading, error: !loading && settled.error, reload };
}
