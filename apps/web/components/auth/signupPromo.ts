/**
 * web-77: el código promocional del registro (`?code=` o escrito a mano) solo se valida al crear la
 * cuenta (`findValidPromo` en la API). No hay endpoint público para validarlo antes (fuerza bruta).
 * Antes de crear la cuenta el chip dice "Código del enlace"; después, la respuesta `promoApplied` de
 * la API decide entre el aviso de éxito y el de "no es válido o ya venció".
 */

/** Largo máximo del código que se muestra en el aviso de código inválido. */
export const PROMO_NOTICE_MAX = 40;

export type PromoOutcome = 'none' | 'applied' | 'invalid';

/** Qué pasó con el código escrito o del enlace, según la API. */
export function promoOutcome(code: string | undefined | null, promoApplied: boolean | undefined): PromoOutcome {
  const c = (code ?? '').trim();
  if (!c) return 'none';
  return promoApplied === true ? 'applied' : 'invalid';
}

/** El código recortado para el aviso. React escapa el texto al pintarlo; aquí solo se recorta. */
export function promoCodeForNotice(code: string): string {
  const c = code.trim();
  return c.length > PROMO_NOTICE_MAX ? `${c.slice(0, PROMO_NOTICE_MAX)}…` : c;
}

/** `promo: 'yes'` en `sign_up` solo si la API confirmó el código, o con el `?promo=` de Navidad ya aceptado. */
export function signupPromoFlag(outcome: PromoOutcome, checkoutPromo: string | null | undefined): boolean {
  return outcome === 'applied' || Boolean(checkoutPromo);
}
