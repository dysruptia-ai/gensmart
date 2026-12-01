'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { isSocketConnected, useWebSocket } from '@/hooks/useWebSocket';
import {
  OFFLINE_NOTICE_DELAY_MS,
  applyConnection,
  initialConnection,
  isOnline,
  showOfflineNotice,
  type ConnectionEvent,
  type ConnectionState,
} from './connectionState';

export { OFFLINE_NOTICE_DELAY_MS };
import { storageGet, storageSet } from '@/lib/safe-storage';

/** `true` mientras la media query se cumpla (en el servidor, `serverValue`). */
export function useMediaQuery(query: string, serverValue = false): boolean {
  return useSyncExternalStore(
    (listener) => {
      const media = window.matchMedia(query);
      media.addEventListener('change', listener);
      return () => media.removeEventListener('change', listener);
    },
    () => window.matchMedia(query).matches,
    () => serverValue,
  );
}

/** Desde 1180 px: riel de la Bandeja fijo. */
export const WIDE_QUERY = '(min-width: 1180px)';
/** Desde 1600 px: la ficha es una columna fija; por debajo, un panel que se abre con "Detalles". */
export const DETAILS_FIXED_QUERY = '(min-width: 1600px)';
/** Menos de 768 px: una sola columna (lista o hilo). */
export const MOBILE_QUERY = '(max-width: 767.98px)';

/** La hora actual, renovada cada `intervalMs` (para "hace 5 min" y "Espera 12 min"). */
export function useNow(intervalMs = 30000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/**
 * Conexión en tiempo real y de red. `online` es falso si el navegador está sin red o el socket no está
 * conectado (también mientras la primera conexión no llega). `showOffline` es el aviso, después del umbral.
 * `onReconnect` se llama cada vez que vuelve (o conecta por primera vez), para recargar lo que se pudo perder.
 */
export function useConnection(onReconnect: () => void): { online: boolean; showOffline: boolean } {
  const { on, off } = useWebSocket();
  const [state, setState] = useState<ConnectionState>(() =>
    initialConnection(Date.now(), isSocketConnected(), typeof navigator === 'undefined' ? true : navigator.onLine),
  );
  const reconnectRef = useRef(onReconnect);
  useLayoutEffect(() => {
    reconnectRef.current = onReconnect;
  });

  useEffect(() => {
    const handler = (event: ConnectionEvent) => () => setState((s) => applyConnection(s, event, Date.now()));
    const onConnect = handler('connect');
    const onDisconnect = handler('disconnect');
    const onError = handler('connect_error');
    const onNetOn = handler('network-on');
    const onNetOff = handler('network-off');
    on('connect', onConnect);
    on('disconnect', onDisconnect);
    on('connect_error', onError);
    window.addEventListener('online', onNetOn);
    window.addEventListener('offline', onNetOff);
    return () => {
      off('connect', onConnect);
      off('disconnect', onDisconnect);
      off('connect_error', onError);
      window.removeEventListener('online', onNetOn);
      window.removeEventListener('offline', onNetOff);
    };
  }, [on, off]);

  const online = isOnline(state);
  // Recarga al volver; también la primera vez que conecta si empezó sin conexión
  const wasOffline = useRef(!online);
  useEffect(() => {
    if (!online) {
      wasOffline.current = true;
      return;
    }
    if (wasOffline.current) {
      wasOffline.current = false;
      reconnectRef.current();
    }
  }, [online]);

  // El aviso aparece cuando pasa el umbral: un temporizador despierta el render en ese momento
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    if (state.downSince === null) return;
    const wait = Math.max(0, state.downSince + OFFLINE_NOTICE_DELAY_MS - Date.now());
    const id = setTimeout(() => setTick(Date.now()), wait + 50);
    return () => clearTimeout(id);
  }, [state.downSince]);

  return { online, showOffline: showOfflineNotice(state, Math.max(tick, state.downSince ?? 0)) };
}


// ── "Detalles" abierto o cerrado (por debajo de 1600 px), recordado entre visitas ──
const DETAILS_KEY = 'gs.inbox.details';
const detailsListeners = new Set<() => void>();

function subscribeDetails(listener: () => void): () => void {
  detailsListeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    detailsListeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

/** `[abierto, cambiar]`. Por defecto cerrado; si el navegador bloquea el almacenamiento, dura lo que dure la página. */
export function useDetailsPreference(): [boolean, (open: boolean) => void] {
  const [fallback, setFallback] = useState<boolean | null>(null);
  const stored = useSyncExternalStore(
    subscribeDetails,
    () => storageGet(DETAILS_KEY),
    () => null,
  );
  const open = fallback ?? stored === 'open';
  const set = useCallback((next: boolean) => {
    storageSet(DETAILS_KEY, next ? 'open' : 'closed');
    // Si no se pudo guardar, se recuerda en memoria
    setFallback(storageGet(DETAILS_KEY) === null ? next : null);
    detailsListeners.forEach((l) => l());
  }, []);
  return [open, set];
}
