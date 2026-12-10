/**
 * web-76: qué evento sale del navegador al volver de Stripe Checkout de un plan (`?success=1…`).
 * La API agrega `trial=1` si la sesión difiere el cobro (lleva `trial_end`) y `trial=0` si Stripe cobra
 * de inmediato. Solo `trial=1` es un inicio de prueba: con `trial=0` el `purchase` llega por el webhook
 * (Measurement Protocol) y sin el parámetro (una URL vieja) no se sabe, así que no se manda nada.
 */
import { checkoutValue, isInterval, isPlanName, type Interval, type PlanName } from './billingFormat';

export interface StartTrialParams {
  plan: PlanName;
  interval: Interval;
  value: number;
  currency: 'USD';
  transaction_id: string;
}

export function startTrialFromReturn(search: string): StartTrialParams | null {
  const params = new URLSearchParams(search);
  if (params.get('success') !== '1' || params.get('trial') !== '1') return null;
  const plan = params.get('plan');
  const interval = params.get('interval');
  const sessionId = params.get('session_id');
  if (!sessionId || !isPlanName(plan) || !isInterval(interval)) return null;
  return { ...checkoutValue(plan, interval), transaction_id: sessionId };
}
