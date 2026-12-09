'use client';

/**
 * web-67: estado del consentimiento en el navegador (un solo store para el sitio y la plataforma, que
 * comparten dominio y cookie). Lo leen el banner (`components/consent/ConsentManager`), el enlace
 * "Preferencias de cookies" del pie y el menú de la cuenta.
 */
import {
  CONSENT_POLICY_VERSION,
  NO_CONSENT_PATH_RE,
  consentCookie,
  consentUpdate,
  cookieMatches,
  parseConsentMode,
  prefixesToClear,
  parseGtmId,
  readConsent,
  shouldLoadGtm,
  urlHasSecret,
  type ConsentChoice,
  type StoredConsent,
} from './consent';

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    __gsConsentDefault?: number;
    __gsGtmLoaded?: number;
  }
}

/** Contenedor y modo, fijados al compilar (`NEXT_PUBLIC_*`). */
export const GTM_ID = parseGtmId(process.env.NEXT_PUBLIC_GTM_ID);
export const CONSENT_MODE = parseConsentMode(process.env.NEXT_PUBLIC_CONSENT_MODE);

export type ConsentPanel = 'banner' | 'settings' | null;

export interface ConsentSnapshot {
  /** `false` hasta leer la cookie en el cliente (en el servidor no se pinta nada). */
  ready: boolean;
  consent: StoredConsent | null;
  panel: ConsentPanel;
  /** Páginas de error montadas: mientras haya una, no sale el aviso solo ni se carga GTM. */
  suppressed: number;
}

const SERVER_SNAPSHOT: ConsentSnapshot = { ready: false, consent: null, panel: null, suppressed: 0 };

let state: ConsentSnapshot = SERVER_SNAPSHOT;
/** Cerró el banner con Esc o la X: no se vuelve a abrir solo hasta recargar la página. */
let dismissed = false;
const listeners = new Set<() => void>();

function set(next: Partial<ConsentSnapshot>) {
  state = { ...state, ...next };
  for (const l of listeners) l();
}

export function subscribeConsent(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const getConsentSnapshot = (): ConsentSnapshot => state;
export const getConsentServerSnapshot = (): ConsentSnapshot => SERVER_SNAPSHOT;

function gtag(...args: unknown[]): void {
  void args;
  // Google pide `dataLayer.push(arguments)`: un objeto `arguments`, no un arreglo
  window.dataLayer = window.dataLayer ?? [];
  // eslint-disable-next-line prefer-rest-params
  window.dataLayer.push(arguments);
}

function loadGtmIfAllowed(): void {
  if (!GTM_ID || window.__gsGtmLoaded || state.suppressed > 0) return;
  if (NO_CONSENT_PATH_RE.test(window.location.pathname)) return;
  if (!shouldLoadGtm(CONSENT_MODE, state.consent)) return;
  // Un token en la URL no debe llegar a GA4: se espera a que la página la limpie (markUrlClean)
  if (urlHasSecret(window.location.pathname, window.location.search)) return;
  window.__gsGtmLoaded = 1;
  window.dataLayer = window.dataLayer ?? [];
  window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
  const s = document.createElement('script');
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(GTM_ID)}`;
  document.head.appendChild(s);
}

/** Lo llama el gestor al montar (una vez por página cargada; las siguientes no hacen nada). */
export function initConsent(): void {
  if (state.ready || !GTM_ID) return;
  const consent = readConsent(document.cookie);
  // Lo mismo que CONSENT_DEFAULT_SCRIPT, por si el script en línea no corrió (sin `eval`: la CSP no lo permite)
  if (!window.__gsConsentDefault) {
    window.dataLayer = window.dataLayer ?? [];
    window.__gsConsentDefault = 1;
    gtag('consent', 'default', {
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
      analytics_storage: 'denied',
      functionality_storage: 'granted',
      security_storage: 'granted',
      wait_for_update: 500,
    });
  }
  if (consent) gtag('consent', 'update', consentUpdate(consent));
  set({ ready: true, consent, panel: consent || dismissed ? null : 'banner' });
  loadGtmIfAllowed();
}

/** Borra las cookies cuyo nombre coincide (lib/consent `cookieMatches`) de este host y del dominio padre. */
function clearCookiesByPrefix(prefixes: readonly string[]): void {
  if (prefixes.length === 0) return;
  const host = window.location.hostname;
  const parts = host.split('.');
  const domains = ['', host, ...parts.slice(1).map((_, i) => `.${parts.slice(i + 1).join('.')}`).filter((d) => d.split('.').length > 2), `.${host}`];
  for (const part of document.cookie.split(';')) {
    const name = part.split('=')[0]?.trim() ?? '';
    if (!cookieMatches(name, prefixes)) continue;
    for (const d of domains) {
      document.cookie = `${name}=; Max-Age=0; Path=/${d ? `; Domain=${d}` : ''}`;
    }
  }
}

/** Guarda lo elegido (cookie + `consent update`) y, si ahora se puede, carga GTM. */
export function saveConsent(choice: ConsentChoice): void {
  const next: StoredConsent = { version: CONSENT_POLICY_VERSION, ...choice };
  const prev = state.consent;
  document.cookie = consentCookie(next, window.location.protocol === 'https:');
  gtag('consent', 'update', consentUpdate(next));
  // Solo lo de la categoría retirada: analítica `_ga`/`_ga_*`; publicidad `_gcl_*`, `_fbp`, `_fbc`
  clearCookiesByPrefix(prefixesToClear(prev, next));
  set({ consent: next, panel: null });
  loadGtmIfAllowed();
}

export const acceptAll = (): void => saveConsent({ analytics: true, ads: true });
export const rejectAll = (): void => saveConsent({ analytics: false, ads: false });

/** "Preferencias de cookies" (pie del sitio y menú de la cuenta): abre la configuración. */
export function openCookiePreferences(): void {
  if (!GTM_ID) return;
  set({ panel: 'settings' });
}

/** Esc o cerrar: sin aceptar nada (todo sigue denegado) y sin guardar. */
export function dismissConsent(): void {
  dismissed = true;
  set({ panel: null });
}

export function showConsentSettings(): void {
  set({ panel: 'settings' });
}

/** Una página quitó el token de la URL (`history.replaceState`): ya se puede cargar GTM. */
export function markUrlClean(): void {
  if (typeof window === 'undefined' || !state.ready) return;
  loadGtmIfAllowed();
}

/** Lo llaman las páginas de error al montar/desmontar: ahí no sale el aviso solo ni se carga GTM. */
export function suppressConsent(): () => void {
  set({ suppressed: state.suppressed + 1 });
  return () => {
    set({ suppressed: Math.max(0, state.suppressed - 1) });
    // Salió de la página de error a otra del sitio (navegación cliente)
    if (state.ready && state.suppressed === 0) loadGtmIfAllowed();
  };
}

/** ¿Está activo el consentimiento en este build? (sin GTM no hay banner ni enlace). */
export const CONSENT_ENABLED = GTM_ID !== null;
