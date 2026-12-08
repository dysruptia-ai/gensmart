/**
 * web-66b: promoción de Navidad, código NAVIDAD25: 25 % en el primer pago de Solo, Starter y Pro. El cupón y el código se crean en Stripe el día del despliegue;
 * aquí solo va lo que comparten el sitio (barra de anuncio) y la API (registro y checkout).
 *
 * - El código NO va en el repositorio: el sitio lo lee de `NEXT_PUBLIC_CHRISTMAS_PROMO_CODE` y la API de
 *   `CHRISTMAS_PROMO_CODE`. Sin código configurado no hay barra y la API no acepta ninguno.
 * - Vigencia (decisión de GenSmart): del 10 de diciembre de 2026 00:00 al 15 de enero de 2027 23:59 en Bogotá
 *   (UTC−5, sin horario de verano). `startsAt` incluido, `endsAt` exclusivo (00:00 del 16). Fuera de esas fechas
 *   no hay barra y la API no guarda ni aplica el código, aunque llegue por la URL.
 */
import { z } from 'zod';

export const CHRISTMAS_PROMO = {
  percent: 25,
  /** Solo el primer pago (cupón `duration: once` en Stripe). */
  firstPaymentOnly: true,
  /** Planes de autoservicio (mensual, trimestral y anual). Enterprise se contrata con ventas. */
  plans: ['solo', 'starter', 'pro'],
  startsAt: '2026-12-10T00:00:00-05:00',
  endsAt: '2027-01-16T00:00:00-05:00',
} as const;

/** ¿La promoción aplica a este plan? */
export function isPromoPlan(plan: string): boolean {
  return (CHRISTMAS_PROMO.plans as readonly string[]).includes(plan);
}

/** Formato de un código de promoción de Stripe (letras, números, guion y guion bajo). */
export const checkoutPromoCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{3,40}$/);

/**
 * ¿Está vigente una promoción entre `startsAt` (incluido) y `endsAt` (exclusivo), ISO con zona? Una fecha
 * inválida cuenta como cerrada.
 */
export function isPromoWindowOpen(startsAt: string, endsAt: string, now: number = Date.now()): boolean {
  const start = Date.parse(startsAt);
  const end = Date.parse(endsAt);
  return Number.isFinite(start) && Number.isFinite(end) && now >= start && now < end;
}

/**
 * El código que llega (URL, registro o checkout) solo vale si hay uno configurado, coincide (sin distinguir
 * mayúsculas, como Stripe) y la promoción está vigente (ni antes del inicio ni después del fin). Devuelve el código configurado tal cual, o `null`.
 */
export function acceptPromoCode(
  raw: string | null | undefined,
  configured: string | null | undefined,
  window: { startsAt: string; endsAt: string } = CHRISTMAS_PROMO,
  now: number = Date.now()
): string | null {
  const conf = configured?.trim();
  if (!conf || !raw) return null;
  const parsed = checkoutPromoCodeSchema.safeParse(raw);
  if (!parsed.success) return null;
  if (parsed.data.toUpperCase() !== conf.toUpperCase()) return null;
  return isPromoWindowOpen(window.startsAt, window.endsAt, now) ? conf : null;
}
