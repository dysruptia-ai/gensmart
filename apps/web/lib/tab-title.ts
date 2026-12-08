import { useEffect, useSyncExternalStore } from 'react';

/**
 * web-50b: una pantalla puede anteponer algo al título de la pestaña ("Ventas · Mis agentes | GenSmart").
 * El shell (AppShell) es el único que escribe `document.title`; aquí solo se guarda el prefijo.
 */
let prefix: string | null = null;
const listeners = new Set<() => void>();

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function setTabTitlePrefix(next: string | null): void {
  const value = next?.trim() || null;
  if (value === prefix) return;
  prefix = value;
  listeners.forEach((cb) => cb());
}

export function useTabTitlePrefix(): string | null {
  return useSyncExternalStore(subscribe, () => prefix, () => null);
}

/** Pone el prefijo mientras la pantalla está montada. */
export function useTabTitle(value: string | null | undefined): void {
  useEffect(() => {
    setTabTitlePrefix(value ?? null);
  }, [value]);
  useEffect(() => () => setTabTitlePrefix(null), []);
}
