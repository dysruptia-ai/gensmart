/** Estados de la banda del newsletter (web-63). Sin imports: se prueba sola. */
export type BandStatus = 'idle' | 'invalid' | 'sending' | 'error' | 'captcha' | 'tooMany' | 'ok';

export const BAND_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Antes de enviar: correo con forma válida y, si hay Turnstile, su token. */
export function bandPrecheck(email: string, captchaRequired: boolean, token: string): BandStatus | null {
  if (!BAND_EMAIL_RE.test(email.trim())) return 'invalid';
  if (captchaRequired && !token) return 'captcha';
  return null;
}

/** Respuesta de la API → estado. 2xx es siempre "revisa tu correo" (la API no revela nada más). */
export function bandStatusFromResponse(httpStatus: number, code: string | undefined): BandStatus {
  if (httpStatus >= 200 && httpStatus < 300) return 'ok';
  if (httpStatus === 429) return 'tooMany';
  if (code === 'CAPTCHA_FAILED') return 'captcha';
  if (code === 'VALIDATION_ERROR') return 'invalid';
  return 'error';
}

/**
 * Clave de i18n del error junto al campo ('' = sin mensaje). web-71b: "ok" ya no es un mensaje: el
 * formulario se reemplaza por la confirmación.
 */
export function bandMessageKey(status: BandStatus): string {
  return status === 'idle' || status === 'sending' || status === 'ok' ? '' : `site.blog.newsletter.${status}`;
}

export function bandIsError(status: BandStatus): boolean {
  return bandMessageKey(status) !== '';
}
