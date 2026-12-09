/**
 * web-73: `client_id` de GA4 para el evento `purchase` que manda la API cuando Stripe cobra
 * (Measurement Protocol). Se lee de la cookie `_ga` (`GA1.1.<a>.<b>` → `<a>.<b>`) al registrarse y al
 * iniciar el checkout, y SOLO si la persona aceptó la analítica (`gs_consent`, lib/consent.ts). Sin
 * consentimiento no se lee la cookie ni se envía nada. No se usa nada más de la cookie.
 */
import { readConsent } from './consent';

/** Formato que acepta la API (packages/shared `gaClientIdSchema`). */
export const GA_CLIENT_ID_RE = /^\d{1,20}\.\d{1,20}$/;

/** `<a>.<b>` de la cookie `_ga` de un `document.cookie`, o null si no está o no tiene el formato. */
export function parseGaClientId(cookieHeader: string): string | null {
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0 || part.slice(0, eq).trim() !== '_ga') continue;
    const m = /^GA\d+\.\d+\.(\d{1,20}\.\d{1,20})$/.exec(part.slice(eq + 1).trim());
    return m && GA_CLIENT_ID_RE.test(m[1]!) ? m[1]! : null;
  }
  return null;
}

/** El `client_id` solo con consentimiento de analítica vigente; si no, null (sin leer `_ga`). */
export function gaClientIdWithConsent(cookieHeader: string): string | null {
  if (!readConsent(cookieHeader)?.analytics) return null;
  return parseGaClientId(cookieHeader);
}

/** `{ gaClientId }` para el cuerpo de la petición, o `{}` (en el servidor, sin consentimiento o sin cookie). */
export function withGaClientId(): { gaClientId?: string } {
  if (typeof document === 'undefined') return {};
  const id = gaClientIdWithConsent(document.cookie);
  return id ? { gaClientId: id } : {};
}
