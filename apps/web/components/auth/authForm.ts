import { ApiError } from '@/lib/api';

/** El mismo criterio que el prototipo: algo@algo.tld (la API valida con Zod). */
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Límite de intentos: el de la cuenta (TOO_MANY_ATTEMPTS) o el del limitador por IP (429). */
export function isRateLimited(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    (err.status === 429 || err.code === 'TOO_MANY_ATTEMPTS' || err.code === 'RATE_LIMIT_EXCEEDED')
  );
}

/** Falló la conexión (no hubo respuesta de la API). */
export function isNetworkError(err: unknown): boolean {
  return !(err instanceof ApiError);
}

/** web-65: a dónde va un socio que entra sin un `from` propio (0b y 0c). */
export const PARTNER_HOME = '/dashboard/partners';

/**
 * Destino después de ingresar: si le toca el cuestionario de bienvenida va a `/welcome`
 * (aunque haya un `from`, que se conserva para volver al terminar). web-65: el socio que la API marca
 * con `partner.home` (aprobado o en revisión, sin plan pagado o registrado desde /partners) va directo a
 * Socios cuando no pidió otra página.
 */
export function afterLoginHref(from: string, welcomeSurvey: string | undefined, partner?: { home: boolean } | null): string {
  if (partner?.home && from === '/dashboard') return PARTNER_HOME;
  if (welcomeSurvey !== 'pending') return from;
  return from === '/dashboard' ? '/welcome' : `/welcome?from=${encodeURIComponent(from)}`;
}

/** `from` solo acepta rutas internas: nunca una URL absoluta, `//host` ni `/\host`. */
export function safeFrom(raw: string | null): string {
  return raw && /^\/(?!\/|\\)[^\s]*$/.test(raw) ? raw : '/dashboard';
}
