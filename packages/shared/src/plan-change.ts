/**
 * web-87: si un cambio de plan es subir o bajar.
 *
 * - **Subir** (se cobra el prorrateo en el momento y se aplica solo si el pago pasa): un plan superior
 *   (Solo < Starter < Pro < Enterprise; con los precios de `PRICING` el equivalente mensual de un plan
 *   superior siempre es mayor, en cualquier ciclo) o el mismo plan con un ciclo más largo.
 * - **Bajar** (se aplica en la fecha de corte, sin devolución): un plan inferior (en cualquier ciclo) o el
 *   mismo plan con un ciclo más corto.
 * - Plan superior con ciclo más corto (p. ej. Pro anual → Enterprise mensual): es subir. El precio
 *   normalizado sube, y bajarlo al corte dejaría al cliente esperando hasta un año por el plan que pidió.
 * - Mismo plan y ciclo: `unchanged` (no se llama a Stripe).
 */
import { PRICING } from './constants/index';

export type ChangePlan = keyof typeof PRICING;
export type ChangeInterval = 'monthly' | 'quarterly' | 'yearly';
export type PlanChangeDirection = 'upgrade' | 'downgrade' | 'unchanged';

export const CHANGE_PLAN_ORDER: readonly ChangePlan[] = ['solo', 'starter', 'pro', 'enterprise'];
export const CHANGE_INTERVAL_MONTHS: Record<ChangeInterval, number> = { monthly: 1, quarterly: 3, yearly: 12 };

/** Precio del ciclo dividido entre sus meses (USD, a centavos). */
export function normalizedMonthlyPrice(plan: ChangePlan, interval: ChangeInterval): number {
  return Math.round((PRICING[plan][interval] / CHANGE_INTERVAL_MONTHS[interval]) * 100) / 100;
}

export function planChangeDirection(
  from: { plan: ChangePlan; interval: ChangeInterval },
  to: { plan: ChangePlan; interval: ChangeInterval }
): PlanChangeDirection {
  const rank = (p: ChangePlan) => CHANGE_PLAN_ORDER.indexOf(p);
  if (rank(to.plan) > rank(from.plan)) return 'upgrade';
  if (rank(to.plan) < rank(from.plan)) return 'downgrade';
  const months = CHANGE_INTERVAL_MONTHS[to.interval] - CHANGE_INTERVAL_MONTHS[from.interval];
  if (months > 0) return 'upgrade';
  if (months < 0) return 'downgrade';
  return 'unchanged';
}
