/**
 * web-67: consentimiento de cookies (Consent Mode v2) y carga de Google Tag Manager.
 *
 * Funciones puras (sin `window`) para poder probarlas; el estado vivo está en `lib/consent-store.ts`.
 *
 * - Cookie de primera parte `gs_consent` con la versión de la política, por 180 días. Si la versión
 *   guardada no es `CONSENT_POLICY_VERSION`, se vuelve a preguntar.
 * - `NEXT_PUBLIC_GTM_ID` vacía = no se carga nada (ni banner).
 * - `NEXT_PUBLIC_CONSENT_MODE`: `basic` (por defecto, GTM solo después de aceptar) o `advanced` (GTM con
 *   todo denegado; Google manda pings sin cookies).
 */

/**
 * Versión de la Política de cookies que acepta la persona. Es la fecha de "Última actualización" de
 * `content/legal/{es,en}` (lo comprueba lib/consent.test.ts): al cambiar la política, cambia aquí y el
 * banner vuelve a salir.
 */
export const CONSENT_POLICY_VERSION = '2026-12-10';

export const CONSENT_COOKIE = 'gs_consent';
export const CONSENT_MAX_AGE_DAYS = 180;

export type ConsentMode = 'basic' | 'advanced';

/** Lo que eligió la persona. Las necesarias no se guardan: siempre están encendidas. */
export interface ConsentChoice {
  analytics: boolean;
  ads: boolean;
}

export interface StoredConsent extends ConsentChoice {
  version: string;
}

const GTM_ID_RE = /^GTM-[A-Z0-9]{4,12}$/;

/** Id del contenedor si tiene el formato `GTM-XXXX`; si no (o vacío), null: no se carga nada. */
export function parseGtmId(raw: string | undefined): string | null {
  const id = raw?.trim().toUpperCase() ?? '';
  return GTM_ID_RE.test(id) ? id : null;
}

export function parseConsentMode(raw: string | undefined): ConsentMode {
  return raw?.trim().toLowerCase() === 'advanced' ? 'advanced' : 'basic';
}

/** `v=2026-12-05&a=1&m=0` (a = analítica, m = publicidad / marketing). */
export function serializeConsent(c: StoredConsent): string {
  return `v=${c.version}&a=${c.analytics ? 1 : 0}&m=${c.ads ? 1 : 0}`;
}

/** Lee `gs_consent` de un `document.cookie`. Null si no está, está dañada o es de otra versión. */
export function readConsent(cookieHeader: string, version: string = CONSENT_POLICY_VERSION): StoredConsent | null {
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0 || part.slice(0, eq).trim() !== CONSENT_COOKIE) continue;
    let raw: string;
    try {
      raw = decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      return null;
    }
    const p = new URLSearchParams(raw);
    const v = p.get('v');
    const a = p.get('a');
    const m = p.get('m');
    if (v !== version || (a !== '0' && a !== '1') || (m !== '0' && m !== '1')) return null;
    return { version: v, analytics: a === '1', ads: m === '1' };
  }
  return null;
}

/** Cookie de 180 días, `SameSite=Lax`, `Secure` en https. Sin `Domain`: solo este host. */
export function consentCookie(c: StoredConsent, secure: boolean): string {
  const maxAge = CONSENT_MAX_AGE_DAYS * 24 * 60 * 60;
  return `${CONSENT_COOKIE}=${encodeURIComponent(serializeConsent(c))}; Max-Age=${maxAge}; Path=/; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export type ConsentValue = 'granted' | 'denied';

/** Parámetros de `gtag('consent', 'update', …)` para lo elegido (Consent Mode v2). */
export function consentUpdate(c: ConsentChoice): Record<'ad_storage' | 'ad_user_data' | 'ad_personalization' | 'analytics_storage', ConsentValue> {
  const ads: ConsentValue = c.ads ? 'granted' : 'denied';
  return {
    ad_storage: ads,
    ad_user_data: ads,
    ad_personalization: ads,
    analytics_storage: c.analytics ? 'granted' : 'denied',
  };
}

/** Cookies de cada categoría en este sitio, por nombre exacto o prefijo (`_ga_` = `_ga_<id>`). */
export const ANALYTICS_COOKIE_PREFIXES: readonly string[] = ['_ga', '_ga_'];
/** `_gcl_` cubre `_gcl_au`, `_gcl_aw` y `_gcl_dc` (Google Ads); `_fbp` y `_fbc` son del píxel de Meta. */
export const ADS_COOKIE_PREFIXES: readonly string[] = ['_gcl_', '_fbp', '_fbc'];

/** ¿El nombre es uno de la lista? Un elemento que termina en `_` es prefijo; si no, nombre exacto. */
export function cookieMatches(name: string, prefixes: readonly string[]): boolean {
  return prefixes.some((p) => (p.endsWith('_') ? name.startsWith(p) : name === p));
}

/** Qué borrar al guardar: solo lo de la categoría que se retiró (aceptar no borra nada). */
export function prefixesToClear(prev: ConsentChoice | null, next: ConsentChoice): string[] {
  const out: string[] = [];
  if (prev?.analytics && !next.analytics) out.push(...ANALYTICS_COOKIE_PREFIXES);
  if (prev?.ads && !next.ads) out.push(...ADS_COOKIE_PREFIXES);
  return out;
}

/** ¿Se puede cargar GTM? En `advanced` siempre (con lo denegado); en `basic`, solo con algo aceptado. */
export function shouldLoadGtm(mode: ConsentMode, c: ConsentChoice | null): boolean {
  if (mode === 'advanced') return true;
  return !!c && (c.analytics || c.ads);
}

/**
 * Rutas donde no va nada de esto: el widget (iframe en sitios de terceros) y el admin. Lo usa el script
 * en línea del layout de la plataforma, que también cubre esas rutas.
 */
export const NO_CONSENT_PATH_RE = /^\/(widget|admin)(\/|$)/;

/**
 * URLs que llevan un secreto (enlaces de un solo uso): mientras la página tenga una, GTM no se carga,
 * para que GA4 no reciba el token en `page_location`. Las páginas que los usan limpian la URL después
 * (`markUrlClean` en lib/consent-store.ts).
 */
export function urlHasSecret(pathname: string, search: string): boolean {
  if (/^\/(reset-password|org-access)\//.test(pathname)) return true;
  const p = new URLSearchParams(search);
  return p.has('token') || p.has('t') || p.has('session_id');
}

/**
 * Script en línea, antes de cualquier etiqueta: valores por defecto de Consent Mode v2 con
 * `dataLayer.push(arguments)` (como pide Google). No hace ninguna petición. La CSP ya permite scripts
 * en línea (`'unsafe-inline'` en `script-src`), así que no necesita nonce ni hash.
 */
export const CONSENT_DEFAULT_SCRIPT = `(function(){if(${NO_CONSENT_PATH_RE.toString()}.test(location.pathname))return;window.dataLayer=window.dataLayer||[];window.gtag=window.gtag||function(){window.dataLayer.push(arguments);};if(window.__gsConsentDefault)return;window.__gsConsentDefault=1;window.gtag('consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',analytics_storage:'denied',functionality_storage:'granted',security_storage:'granted',wait_for_update:500});})();`;
