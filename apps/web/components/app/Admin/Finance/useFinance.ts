'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

export type LoadState<T> = { state: 'loading' } | { state: 'error' } | { state: 'ready'; data: T };

interface Settled<T> {
  key: string;
  data: T | null;
  error: boolean;
}

/**
 * Carga un endpoint de Finanzas y lo vuelve a pedir cuando cambia la URL (filtros, página, orden).
 * Como `useApiData`: "cargando" se deriva de la clave (ruta + intento), sin setState en el efecto.
 */
export function useFinance<T>(path: string): { result: LoadState<T>; retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const key = `${path}#${attempt}`;
  const [settled, setSettled] = useState<Settled<T>>({ key: '', data: null, error: false });

  useEffect(() => {
    let alive = true;
    api
      .get<T>(path)
      .then((data) => alive && setSettled({ key, data, error: false }))
      .catch(() => alive && setSettled({ key, data: null, error: true }));
    return () => {
      alive = false;
    };
  }, [path, key]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  let result: LoadState<T>;
  if (settled.key !== key) result = { state: 'loading' };
  else if (settled.error || settled.data === null) result = { state: 'error' };
  else result = { state: 'ready', data: settled.data };
  return { result, retry };
}
