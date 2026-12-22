/** Respuestas de `/api/billing/*` que usa Plan y facturación (web-57). */
export interface SubscriptionData {
  plan: string;
  status: string;
  /** web-88: cuenta interna de GenSmart (sin cobro); falta en una API anterior. */
  internal?: boolean;
  subscriptionId: string | null;
  customerId: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  /** web-73: fecha en que termina si está cancelada (la misma de Stripe). Null si no lo está. */
  cancelAt?: string | null;
  interval: string | null;
  /** Prueba de GenSmart en curso (null cuando ya hay suscripción de Stripe). */
  trialEndsAt: string | null;
  /** Pagó durante la prueba: Stripe queda en `trialing` hasta este primer cobro. */
  firstChargeAt: string | null;
  /** web-101: algún agente tiene WhatsApp en modo coexistencia (falta en una API anterior). */
  hasCoexistence?: boolean;
  /** web-87: cambio a un plan inferior programado para la fecha de corte (falta en una API anterior). */
  scheduledChange?: { plan: string; interval: string; at: string } | null;
  /** web-87: subida esperando el pago (3-D Secure o tarjeta rechazada). */
  pendingChange?: { plan: string; interval: string; hostedInvoiceUrl: string | null; expiresAt: string } | null;
}

export interface Invoice {
  id: string;
  number: string | null;
  /** Lo pagado, en centavos. */
  amount: number;
  /** Lo que se debe (web-57); falta en una API anterior. */
  amountDue?: number;
  currency: string;
  status: string | null;
  created: number;
  pdfUrl: string | null;
  hostedUrl: string | null;
}
