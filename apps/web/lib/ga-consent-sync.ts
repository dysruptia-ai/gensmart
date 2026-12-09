'use client';

/**
 * web-73b: con sesión, el `client_id` de GA4 guardado en la organización sigue al consentimiento.
 * - Al retirar o rechazar la analítica en el panel de cookies → DELETE /api/organization/analytics-id.
 * - Al cargar la app con sesión, si la analítica no está aceptada → GET (solo dice si hay uno) y, si lo
 *   hay, DELETE. Cubre también a quien la retiró en el sitio público, que no tiene sesión.
 * Sin `client_id` la API no manda ningún `purchase`. Los errores se ignoran: se reintenta en la próxima carga.
 */
import { useEffect } from 'react';
import { api } from './api';
import { readConsent, type StoredConsent } from './consent';
import { getConsentSnapshot, subscribeConsent } from './consent-store';

const PATH = '/api/organization/analytics-id';

/** Hay que borrar: se acaba de guardar una elección (objeto nuevo) sin analítica. Pura, para las pruebas. */
export function consentWithdrawn(prev: StoredConsent | null, next: StoredConsent | null): boolean {
  return !!next && next !== prev && !next.analytics;
}

/** Al cargar: si la analítica no está aceptada (sin elegir, rechazada o de otra versión) se revisa. */
export function needsLoadCheck(cookieHeader: string): boolean {
  return readConsent(cookieHeader)?.analytics !== true;
}

async function clearRemote(): Promise<void> {
  await api.delete(PATH).catch(() => undefined);
}

async function checkAndClear(): Promise<void> {
  try {
    const { hasGaClientId } = await api.get<{ hasGaClientId: boolean }>(PATH);
    if (hasGaClientId) await clearRemote();
  } catch {
    // sin red o sin sesión: se revisa en la próxima carga
  }
}

/** `orgId` de la sesión (null = sin sesión: no hace nada). Cambiar de organización vuelve a revisar. */
export function useGaClientIdSync(orgId: string | null): void {
  useEffect(() => {
    if (!orgId) return;
    if (needsLoadCheck(document.cookie)) void checkAndClear();
    let prev = getConsentSnapshot().consent;
    return subscribeConsent(() => {
      const next = getConsentSnapshot().consent;
      if (consentWithdrawn(prev, next)) void clearRemote();
      prev = next;
    });
  }, [orgId]);
}
