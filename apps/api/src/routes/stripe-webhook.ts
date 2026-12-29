/**
 * Stripe webhook (moved out of index.ts in web-81b so it can be tested). Mounted in index.ts with
 * express.raw() BEFORE express.json(): the signature is computed over the raw body.
 * An invalid or missing signature answers 400 (what Stripe documents) and does nothing else.
 */
import type { Request, Response } from 'express';
import Stripe from 'stripe';
import { stripe } from '../config/stripe';
import { withSystemContext } from '../config/rls-context';
import { handleWebhookEvent } from '../services/stripe.service';

export const stripeWebhookDeps = {
  // web-111: el cliente de Stripe identifica la organización, y el cambio alcanza a sus subcuentas y al socio
  handle: (event: Stripe.Event): Promise<void> => withSystemContext('stripe-webhook', () => handleWebhookEvent(event)),
};

export async function stripeWebhookHandler(req: Request, res: Response): Promise<void> {
  const sig = req.headers['stripe-signature'] as string;
  const secret = process.env['STRIPE_WEBHOOK_SECRET'];

  if (!sig || !secret) {
    res.status(400).json({ error: 'Missing stripe-signature header or STRIPE_WEBHOOK_SECRET' });
    return;
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(req.body as Buffer, sig, secret);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[webhook] Signature verification failed:', msg);
    res.status(400).json({ error: 'Invalid signature' });
    return;
  }

  console.log('[webhook] Event received:', event.type);

  try {
    await stripeWebhookDeps.handle(event);
  } catch (err) {
    console.error(`[webhook] Error handling ${event.type}:`, err);
    // Return 200 — Stripe retries on 5xx, not on 2xx
  }

  res.json({ received: true });
}
