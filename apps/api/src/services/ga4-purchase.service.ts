/**
 * web-73: evento `purchase` de GA4 desde el servidor (Measurement Protocol) cuando Stripe cobra el plan.
 *
 * GTM marca `start_trial` al volver de Stripe; el cobro real llega después por el webhook
 * `invoice.payment_succeeded`. Aquí se manda ese cobro a GA4 con el `client_id` que la web guardó en la
 * organización (organizations.ga_client_id: cookie `_ga`, solo con consentimiento de analítica).
 *
 * Qué se envía: solo "facturas del plan" (`planInvoiceFacts`: suscripción + alta o renovación + cobro > 0).
 * Con la prueba de GenSmart el alta es de 0 USD, así que en la práctica cuentan el primer cobro después de
 * la prueba y cada renovación. No van: facturas de 0 USD, prorrateos al cambiar de plan
 * (`subscription_update`) ni paquetes de mensajes (se cobran con Checkout `mode: 'payment'`, sin factura).
 *
 * Reglas:
 * - Sin `GA4_MEASUREMENT_ID` y `GA4_API_SECRET` no se envía nada.
 * - Idempotente por factura: `ga4_purchase_events` (clave primaria = id de la factura) se reclama ANTES
 *   de enviar; un reintento de Stripe no la manda dos veces.
 * - Nunca hace fallar el webhook: timeout corto y todo error queda solo en el log, sin datos personales
 *   (ni `client_id` ni correo: el id de la factura y el motivo).
 */
import type Stripe from 'stripe';
import { query as dbQuery } from '../config/database';
import { env } from '../config/env';
import { planInvoiceFacts } from './partner-commissions.service';

export const GA4_MP_ENDPOINT = 'https://www.google-analytics.com/mp/collect';
const DEFAULT_TIMEOUT_MS = 3000;
const CLIENT_ID_RE = /^\d{1,20}\.\d{1,20}$/;

type QueryFn = <T>(text: string, params?: unknown[]) => Promise<{ rows: T[]; rowCount: number | null }>;

export interface Ga4PurchaseDeps {
  measurementId: string;
  apiSecret: string;
  fetchImpl: typeof fetch;
  query: QueryFn;
  timeoutMs: number;
  log: (message: string) => void;
}

export type Ga4PurchaseOutcome =
  | 'disabled'
  | 'not_plan_invoice'
  | 'no_client_id'
  | 'duplicate'
  | 'sent'
  | 'failed';

export interface Ga4PurchaseItem {
  item_id: string;
  item_name: string;
  item_category: 'subscription';
  item_variant?: string;
  price: number;
  quantity: 1;
}

export interface Ga4PurchaseBody {
  client_id: string;
  non_personalized_ads: true;
  events: Array<{
    name: 'purchase';
    params: {
      transaction_id: string;
      value: number;
      currency: string;
      items: Ga4PurchaseItem[];
    };
  }>;
}

/**
 * Monedas sin decimales en Stripe: el importe ya viene en la unidad (1000 CLP = `amount_paid: 1000`),
 * así que no se divide entre 100. Lista de https://docs.stripe.com/currencies#zero-decimal
 */
export const STRIPE_ZERO_DECIMAL_CURRENCIES: ReadonlySet<string> = new Set([
  'BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF',
]);

/** Importe de Stripe (unidad mínima) a valor de GA4 en la moneda de la factura. */
export function stripeAmountToValue(amount: number, currency: string): number {
  const rounded = Math.round(amount);
  return STRIPE_ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase()) ? rounded : rounded / 100;
}

const PLAN_LABELS: Record<string, string> = { solo: 'Solo', starter: 'Starter', pro: 'Pro', enterprise: 'Enterprise' };

/** Cuerpo del Measurement Protocol para una factura del plan. Pura (la usan las pruebas). */
export function buildGa4PurchaseBody(invoice: Stripe.Invoice, clientId: string): Ga4PurchaseBody {
  const facts = planInvoiceFacts(invoice);
  const currency = (invoice.currency ?? 'usd').toUpperCase();
  const value = stripeAmountToValue(facts.amountPaidCents, currency);
  const plan = facts.plan && PLAN_LABELS[facts.plan] ? facts.plan : 'subscription';
  const item: Ga4PurchaseItem = {
    item_id: plan,
    item_name: `GenSmart ${PLAN_LABELS[plan] ?? 'plan'}`,
    item_category: 'subscription',
    ...(facts.interval ? { item_variant: facts.interval } : {}),
    price: value,
    quantity: 1,
  };
  return {
    client_id: clientId,
    // Solo medición: GA4 no usa este evento para personalizar anuncios
    non_personalized_ads: true,
    events: [
      {
        name: 'purchase',
        params: {
          transaction_id: facts.invoiceId,
          value,
          currency,
          items: [item],
        },
      },
    ],
  };
}

function defaultDeps(): Ga4PurchaseDeps {
  return {
    measurementId: env.GA4_MEASUREMENT_ID,
    apiSecret: env.GA4_API_SECRET,
    fetchImpl: fetch,
    query: dbQuery as QueryFn,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    log: (m) => console.warn(m),
  };
}

/**
 * Manda la compra a GA4 si corresponde. Nunca lanza: devuelve qué pasó (para pruebas y el log).
 * `orgId` es la organización que paga (ya resuelta por el webhook desde `stripe_customer_id`).
 */
export async function sendGa4Purchase(
  invoice: Stripe.Invoice,
  orgId: string,
  overrides: Partial<Ga4PurchaseDeps> = {}
): Promise<Ga4PurchaseOutcome> {
  const deps = { ...defaultDeps(), ...overrides };
  const invoiceId = invoice.id ?? '';
  try {
    if (!deps.measurementId || !deps.apiSecret) return 'disabled';
    const facts = planInvoiceFacts(invoice);
    if (!facts.countsAsPlanInvoice || !invoiceId) return 'not_plan_invoice';

    const org = await deps.query<{ ga_client_id: string | null }>(
      'SELECT ga_client_id FROM organizations WHERE id = $1',
      [orgId]
    );
    const clientId = org.rows[0]?.ga_client_id ?? null;
    if (!clientId || !CLIENT_ID_RE.test(clientId)) return 'no_client_id';

    // Se reclama la factura antes de enviar: un reintento (o dos entregas a la vez) no la manda otra vez
    const claim = await deps.query<{ stripe_invoice_id: string }>(
      `INSERT INTO ga4_purchase_events (stripe_invoice_id, organization_id)
       VALUES ($1, $2)
       ON CONFLICT (stripe_invoice_id) DO NOTHING
       RETURNING stripe_invoice_id`,
      [invoiceId, orgId]
    );
    if (claim.rows.length === 0) return 'duplicate';

    let ok = false;
    try {
      const url = `${GA4_MP_ENDPOINT}?measurement_id=${encodeURIComponent(deps.measurementId)}&api_secret=${encodeURIComponent(deps.apiSecret)}`;
      const res = await deps.fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildGa4PurchaseBody(invoice, clientId)),
        signal: AbortSignal.timeout(deps.timeoutMs),
      });
      ok = res.ok;
      if (!ok) deps.log(`[ga4] purchase for invoice ${invoiceId} not accepted (HTTP ${res.status})`);
    } catch (err) {
      const reason = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError') ? 'timeout' : 'network error';
      deps.log(`[ga4] purchase for invoice ${invoiceId} not sent (${reason})`);
    }

    await deps
      .query('UPDATE ga4_purchase_events SET status = $2, updated_at = NOW() WHERE stripe_invoice_id = $1', [
        invoiceId,
        ok ? 'sent' : 'failed',
      ])
      .catch(() => undefined);
    return ok ? 'sent' : 'failed';
  } catch {
    // Error de base de datos u otro inesperado: solo el id de la factura
    deps.log(`[ga4] purchase for invoice ${invoiceId || 'unknown'} skipped (internal error)`);
    return 'failed';
  }
}

/** web-73: el `client_id` que manda la web (ya validado por `gaClientIdSchema`). Vacío = no cambia nada. */
export async function saveGaClientId(
  orgId: string,
  clientId: string | undefined,
  query: (text: string, params: unknown[]) => Promise<unknown> = dbQuery
): Promise<void> {
  if (!clientId || !CLIENT_ID_RE.test(clientId)) return;
  await query('UPDATE organizations SET ga_client_id = $2 WHERE id = $1', [orgId, clientId]);
}

/** web-73b: ¿la organización tiene `client_id` de GA4? Solo sí/no: el valor no sale de la API. */
export async function hasGaClientId(orgId: string, query: QueryFn = dbQuery as QueryFn): Promise<boolean> {
  const r = await query<{ has: boolean }>('SELECT ga_client_id IS NOT NULL AS has FROM organizations WHERE id = $1', [orgId]);
  return r.rows[0]?.has === true;
}

/**
 * web-73b: borra el `client_id` (se retiró o rechazó la analítica). Idempotente. Sin él no se envía
 * ningún `purchase` (sendGa4Purchase devuelve `no_client_id`).
 */
export async function clearGaClientId(orgId: string, query: QueryFn = dbQuery as QueryFn): Promise<void> {
  await query('UPDATE organizations SET ga_client_id = NULL WHERE id = $1 AND ga_client_id IS NOT NULL', [orgId]);
}
