/**
 * web-64: código del último enlace de socio en la cookie de primera parte `gs_ref`. web-79: la escribe
 * solo la página de invitación del socio (`/invitacion/CODIGO`; `?ref=` ya no hace nada) y la lee el
 * registro (correo y Google). No es httpOnly: el
 * registro la lee en el navegador y la manda como `ref`, porque la API vive en otro subdominio.
 */
import { PARTNER_REF_COOKIE, PARTNER_REF_COOKIE_DAYS, normalizePartnerCode } from '@gensmart/shared';

/** Valor de la cookie en un `document.cookie`; null si no está o no tiene el formato. */
export function readPartnerRef(cookieHeader: string): string | null {
  for (const part of cookieHeader.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === PARTNER_REF_COOKIE) return normalizePartnerCode(decodeURIComponent(rest.join('=')));
  }
  return null;
}

/** Cookie de 400 días, `SameSite=Lax`, `Secure` en https. El último enlace la reemplaza. */
export function partnerRefCookie(code: string, secure: boolean): string {
  const maxAge = PARTNER_REF_COOKIE_DAYS * 24 * 60 * 60;
  return `${PARTNER_REF_COOKIE}=${encodeURIComponent(code)}; Max-Age=${maxAge}; Path=/; SameSite=Lax${secure ? '; Secure' : ''}`;
}
