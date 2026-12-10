/**
 * Newsletter del blog (web-63): suscripción con doble opt-in, confirmación, baja en un clic y
 * la limpieza de pendientes. Las campañas viven en `newsletter-campaigns.service.ts`.
 *
 * - `subscribe` responde siempre lo mismo (no revela quién está suscrito).
 * - Tokens: el de confirmación es aleatorio (48 h) y el de baja es un HMAC del id (permanente,
 *   se recalcula al enviar); de los dos solo se guarda el SHA-256.
 */
import { createHash, createHmac, randomBytes, randomUUID } from 'crypto';
import { z } from 'zod';
import { getClient, query } from '../config/database';
import { widgetNetworkKey } from './widget-ip-hash';

export const NEWSLETTER_LANGS = ['es', 'en'] as const;
export type NewsletterLang = (typeof NEWSLETTER_LANGS)[number];
export type SubscriberStatus = 'pending' | 'confirmed' | 'unsubscribed';

/** Versión del texto de consentimiento de la banda (cámbiala si cambia el texto). */
export const CONSENT_TEXT_VERSION = 'blog-newsletter-2026-12-03';
export const CONFIRM_TTL_HOURS = 48;
export const RESEND_CONFIRM_MINUTES = 10;
export const PENDING_RETENTION_DAYS = 30;

/** 5 suscripciones por IP cada 15 minutos. */
export const NEWSLETTER_RATE_LIMIT = { windowSeconds: 15 * 60, maxRequests: 5 } as const;

// web-77: `blog-post-<slug>` y `blog-category-<id>`; se aceptan también los valores viejos con `:`
const SOURCE_RE = /^(blog-index|blog-post[:-][a-z0-9-]{1,120}|blog-category[:-][a-z0-9-]{1,60})$/;

export const subscribeSchema = z.object({
  email: z.string().trim().max(254).email(),
  language: z.enum(NEWSLETTER_LANGS),
  source: z.string().max(140).optional(),
  turnstileToken: z.string().max(4096).optional(),
});

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function normalizeSource(source: string | undefined): string {
  return source && SOURCE_RE.test(source) ? source : 'blog';
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function newConfirmToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Token de baja permanente: HMAC del id del suscriptor con la clave del servidor. */
export function unsubscribeTokenFor(subscriberId: string, secret: string): string {
  return createHmac('sha256', secret).update(`gensmart:newsletter-unsubscribe:v1:${subscriberId}`).digest('base64url');
}

/** HMAC de la red del consentimiento (mismo criterio que `widget-ip-hash.ts`); null si no hay IP. */
export function hashConsentIp(ip: string | undefined, secret: string): string | null {
  const key = ip ? widgetNetworkKey(ip) : null;
  if (!key || !secret) return null;
  return createHmac('sha256', secret).update(`gensmart:newsletter-consent-ip:v1:${key}`).digest('hex');
}

// ── Suscribirse ───────────────────────────────────────────────────────────────

export interface SubscribeDeps {
  secret: string;
  turnstileConfigured: boolean;
  verifyTurnstile: (token: string, ip?: string) => Promise<boolean>;
  sendConfirm: (to: string, lang: NewsletterLang, token: string) => Promise<unknown>;
}

export type SubscribeResult =
  | { status: 202; body: { ok: true } }
  | { status: 400; body: { error: { message: string; code: 'VALIDATION_ERROR' | 'CAPTCHA_FAILED' } } };

/** Qué hizo `subscribe` por dentro (para las pruebas; la respuesta HTTP es siempre la misma). */
export type SubscribeAction = 'created' | 'resubscribed' | 'resent' | 'throttled' | 'already-confirmed';

const ACCEPTED: SubscribeResult = { status: 202, body: { ok: true } };

export async function subscribe(
  body: unknown,
  ip: string | undefined,
  deps: SubscribeDeps,
  onAction?: (a: SubscribeAction) => void
): Promise<SubscribeResult> {
  const parsed = subscribeSchema.safeParse(body);
  if (!parsed.success) {
    return { status: 400, body: { error: { message: 'Invalid form data', code: 'VALIDATION_ERROR' } } };
  }
  const data = parsed.data;
  if (deps.turnstileConfigured) {
    const ok = data.turnstileToken ? await deps.verifyTurnstile(data.turnstileToken, ip) : false;
    if (!ok) {
      return { status: 400, body: { error: { message: 'Captcha verification failed. Please try again.', code: 'CAPTCHA_FAILED' } } };
    }
  }

  const email = normalizeEmail(data.email);
  const source = normalizeSource(data.source);
  const ipHash = hashConsentIp(ip, deps.secret);
  const token = newConfirmToken();
  const tokenHash = hashToken(token);

  let action: SubscribeAction;
  const sendLang: NewsletterLang = data.language;
  const client = await getClient();
  try {
    await client.query('BEGIN');
    // Dos envíos a la vez del mismo correo no crean ni mandan dos veces
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`newsletter:${email}`]);
    const found = await client.query<{ id: string; status: SubscriberStatus; language: NewsletterLang; recent: boolean }>(
      `SELECT id, status, language,
              (confirm_sent_at IS NOT NULL AND confirm_sent_at > NOW() - make_interval(mins => $2)) AS recent
         FROM newsletter_subscribers WHERE email = $1`,
      [email, RESEND_CONFIRM_MINUTES]
    );
    const row = found.rows[0];
    if (!row) {
      const id = randomUUID();
      await client.query(
        `INSERT INTO newsletter_subscribers
           (id, email, language, status, source, confirm_token_hash, confirm_expires_at, confirm_sent_at,
            unsubscribe_token_hash, consent_at, consent_ip_hash, consent_text_version)
         VALUES ($1, $2, $3, 'pending', $4, $5, NOW() + make_interval(hours => $6), NOW(), $7, NOW(), $8, $9)`,
        [id, email, data.language, source, tokenHash, CONFIRM_TTL_HOURS, hashToken(unsubscribeTokenFor(id, deps.secret)), ipHash, CONSENT_TEXT_VERSION]
      );
      action = 'created';
    } else if (row.status === 'confirmed') {
      action = 'already-confirmed';
    } else if (row.status === 'pending' && row.recent) {
      action = 'throttled';
    } else {
      // Dado de baja → vuelve a pendiente; pendiente sin envío reciente → token nuevo y reenvío
      await client.query(
        `UPDATE newsletter_subscribers
            SET status = 'pending', language = $2, source = $3, confirm_token_hash = $4,
                confirm_expires_at = NOW() + make_interval(hours => $5), confirm_sent_at = NOW(),
                consent_at = NOW(), consent_ip_hash = $6, consent_text_version = $7, updated_at = NOW()
          WHERE id = $1`,
        [row.id, data.language, source, tokenHash, CONFIRM_TTL_HOURS, ipHash, CONSENT_TEXT_VERSION]
      );
      action = row.status === 'unsubscribed' ? 'resubscribed' : 'resent';
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  onAction?.(action);
  if (action === 'created' || action === 'resubscribed' || action === 'resent') {
    try {
      await deps.sendConfirm(email, sendLang, token);
    } catch (err) {
      // La respuesta no cambia (no revela nada); se puede volver a pedir pasados 10 minutos
      console.error('[newsletter] Confirmation email failed:', (err as Error).message);
    }
  }
  return ACCEPTED;
}

// ── Confirmar y darse de baja ─────────────────────────────────────────────────

export type ConfirmState = 'confirmed' | 'expired' | 'invalid';

export async function confirmSubscription(token: string): Promise<{ state: ConfirmState; language: NewsletterLang | null }> {
  if (!token || token.length > 200) return { state: 'invalid', language: null };
  const hash = hashToken(token);
  const updated = await query<{ language: NewsletterLang }>(
    `UPDATE newsletter_subscribers
        SET status = 'confirmed', confirmed_at = NOW(), updated_at = NOW()
      WHERE confirm_token_hash = $1 AND status = 'pending' AND confirm_expires_at > NOW()
      RETURNING language`,
    [hash]
  );
  if (updated.rows[0]) return { state: 'confirmed', language: updated.rows[0].language };
  const row = (
    await query<{ status: SubscriberStatus; language: NewsletterLang }>(
      `SELECT status, language FROM newsletter_subscribers WHERE confirm_token_hash = $1`,
      [hash]
    )
  ).rows[0];
  if (!row) return { state: 'invalid', language: null };
  // El mismo enlace otra vez: sigue confirmada (idempotente)
  if (row.status === 'confirmed') return { state: 'confirmed', language: row.language };
  return { state: 'expired', language: row.language };
}

export async function unsubscribeByToken(token: string): Promise<{ state: 'unsubscribed' | 'invalid'; language: NewsletterLang | null }> {
  if (!token || token.length > 200) return { state: 'invalid', language: null };
  const res = await query<{ language: NewsletterLang }>(
    `UPDATE newsletter_subscribers
        SET status = 'unsubscribed',
            unsubscribed_at = CASE WHEN status = 'unsubscribed' THEN unsubscribed_at ELSE NOW() END,
            confirm_token_hash = NULL, confirm_expires_at = NULL, updated_at = NOW()
      WHERE unsubscribe_token_hash = $1
      RETURNING language`,
    [hashToken(token)]
  );
  const row = res.rows[0];
  return row ? { state: 'unsubscribed', language: row.language } : { state: 'invalid', language: null };
}

/** Pendientes que nunca confirmaron: se borran a los 30 días del último pedido. */
export async function purgeStalePending(): Promise<number> {
  const res = await query(
    `DELETE FROM newsletter_subscribers
      WHERE status = 'pending' AND consent_at < NOW() - make_interval(days => $1)`,
    [PENDING_RETENTION_DAYS]
  );
  return res.rowCount ?? 0;
}
