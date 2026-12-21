import dotenv from 'dotenv';
import path from 'path';
import {
  assertProductionSecrets,
  DEV_JWT_ACCESS_SECRET,
  DEV_JWT_REFRESH_SECRET,
  DEV_JWT_TEMP_SECRET,
} from './production-secrets';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function optionalEnv(name: string, defaultValue: string): string {
  return process.env[name] ?? defaultValue;
}

const ZERO_ENCRYPTION_KEY = '0'.repeat(64);

// The development fallback key must never encrypt production tokens.
if (
  optionalEnv('NODE_ENV', 'development') === 'production' &&
  (!process.env['ENCRYPTION_KEY'] || process.env['ENCRYPTION_KEY'] === ZERO_ENCRYPTION_KEY)
) {
  throw new Error('ENCRYPTION_KEY must be set to a non-default value when NODE_ENV=production');
}

assertProductionSecrets(process.env);

export const env = {
  NODE_ENV: optionalEnv('NODE_ENV', 'development'),
  PORT: parseInt(optionalEnv('PORT', '4000'), 10),
  DATABASE_URL: optionalEnv('DATABASE_URL', 'postgresql://gensmart:gensmart@localhost:5432/gensmart'),
  REDIS_URL: optionalEnv('REDIS_URL', 'redis://localhost:6379'),
  JWT_ACCESS_SECRET: optionalEnv('JWT_ACCESS_SECRET', DEV_JWT_ACCESS_SECRET),
  JWT_REFRESH_SECRET: optionalEnv('JWT_REFRESH_SECRET', DEV_JWT_REFRESH_SECRET),
  JWT_TEMP_SECRET: optionalEnv('JWT_TEMP_SECRET', DEV_JWT_TEMP_SECRET),
  ENCRYPTION_KEY: optionalEnv('ENCRYPTION_KEY', ZERO_ENCRYPTION_KEY),
  FRONTEND_URL: optionalEnv('FRONTEND_URL', 'http://localhost:3000'),
  API_URL: optionalEnv('API_URL', 'http://localhost:4000'),
  /** De dónde cargan los correos sus imágenes (el logo). Producción por defecto: Gmail no carga `localhost`. */
  EMAIL_ASSETS_URL: optionalEnv('EMAIL_ASSETS_URL', 'https://www.gensmart.co'),
  OPENAI_API_KEY: process.env['OPENAI_API_KEY'] ?? '',
  ANTHROPIC_API_KEY: process.env['ANTHROPIC_API_KEY'] ?? '',
  STRIPE_SECRET_KEY: process.env['STRIPE_SECRET_KEY'] ?? '',
  STRIPE_PUBLISHABLE_KEY: process.env['STRIPE_PUBLISHABLE_KEY'] ?? '',
  STRIPE_WEBHOOK_SECRET: process.env['STRIPE_WEBHOOK_SECRET'] ?? '',
  /** web-66b: código de promoción de Stripe de la barra de Navidad (vacío = no se acepta ninguno). */
  CHRISTMAS_PROMO_CODE: process.env['CHRISTMAS_PROMO_CODE'] ?? '',
  /** web-73: GA4 Measurement Protocol (`purchase` desde el webhook de Stripe). Sin las dos no se envía nada. */
  GA4_MEASUREMENT_ID: (process.env['GA4_MEASUREMENT_ID'] ?? '').trim(),
  GA4_API_SECRET: (process.env['GA4_API_SECRET'] ?? '').trim(),
  STRIPE_PRICE_SOLO_MONTHLY: process.env['STRIPE_PRICE_SOLO_MONTHLY'] ?? '',
  STRIPE_PRICE_SOLO_QUARTERLY: process.env['STRIPE_PRICE_SOLO_QUARTERLY'] ?? '',
  STRIPE_PRICE_SOLO_YEARLY: process.env['STRIPE_PRICE_SOLO_YEARLY'] ?? '',
  STRIPE_PRICE_STARTER_MONTHLY: process.env['STRIPE_PRICE_STARTER_MONTHLY'] ?? '',
  STRIPE_PRICE_STARTER_QUARTERLY: process.env['STRIPE_PRICE_STARTER_QUARTERLY'] ?? '',
  STRIPE_PRICE_STARTER_YEARLY: process.env['STRIPE_PRICE_STARTER_YEARLY'] ?? '',
  STRIPE_PRICE_PRO_MONTHLY: process.env['STRIPE_PRICE_PRO_MONTHLY'] ?? '',
  STRIPE_PRICE_PRO_QUARTERLY: process.env['STRIPE_PRICE_PRO_QUARTERLY'] ?? '',
  STRIPE_PRICE_PRO_YEARLY: process.env['STRIPE_PRICE_PRO_YEARLY'] ?? '',
  STRIPE_PRICE_ENTERPRISE_MONTHLY: process.env['STRIPE_PRICE_ENTERPRISE_MONTHLY'] ?? '',
  STRIPE_PRICE_ENTERPRISE_QUARTERLY: process.env['STRIPE_PRICE_ENTERPRISE_QUARTERLY'] ?? '',
  STRIPE_PRICE_ENTERPRISE_YEARLY: process.env['STRIPE_PRICE_ENTERPRISE_YEARLY'] ?? '',
  STRIPE_PRICE_ADDON_500: process.env['STRIPE_PRICE_ADDON_500'] ?? '',
  STRIPE_PRICE_ADDON_2000: process.env['STRIPE_PRICE_ADDON_2000'] ?? '',
  STRIPE_PRICE_ADDON_5000: process.env['STRIPE_PRICE_ADDON_5000'] ?? '',
  META_APP_SECRET: process.env['META_APP_SECRET'] ?? '',
  META_VERIFY_TOKEN: process.env['META_VERIFY_TOKEN'] ?? '',
  // WhatsApp (alias of META_* for clarity — falls back to META_* if not set)
  WHATSAPP_APP_SECRET: process.env['WHATSAPP_APP_SECRET'] ?? process.env['META_APP_SECRET'] ?? '',
  WHATSAPP_VERIFY_TOKEN: process.env['WHATSAPP_VERIFY_TOKEN'] ?? process.env['META_VERIFY_TOKEN'] ?? '',
  // Local development only: accept unsigned WhatsApp webhooks when no app secret is configured.
  // Never honoured when NODE_ENV=production (see services/whatsapp-webhook-policy.ts).
  WHATSAPP_ALLOW_UNSIGNED_WEBHOOKS: process.env['WHATSAPP_ALLOW_UNSIGNED_WEBHOOKS'] === 'true',
  // web-91: etiqueta HUMAN_AGENT en Messenger/Instagram (respuesta de una persona hasta 7 días).
  // Apagada hasta que Meta apruebe Human Agent. La ruta la lee con isMetaHumanAgentEnabled().
  META_HUMAN_AGENT_ENABLED: process.env['META_HUMAN_AGENT_ENABLED'] === 'true',
  // web-98: interruptor global del seguimiento proactivo. Apagado = no se programa ni se envía nada, aunque un
  // agente lo tenga activado. Se lee en cada uso con isProactiveFollowupsEnabled() (services/proactive-followup).
  PROACTIVE_FOLLOWUPS_ENABLED: process.env['PROACTIVE_FOLLOWUPS_ENABLED'] === 'true',
  // Facebook Embedded Signup
  FACEBOOK_APP_ID: process.env['FACEBOOK_APP_ID'] ?? '',
  FACEBOOK_APP_SECRET: process.env['FACEBOOK_APP_SECRET'] ?? '',
  // Ingreso con Google (web-38). Sin GOOGLE_CLIENT_ID el inicio responde "no disponible".
  GOOGLE_CLIENT_ID: process.env['GOOGLE_CLIENT_ID'] ?? '',
  GOOGLE_CLIENT_SECRET: process.env['GOOGLE_CLIENT_SECRET'] ?? '',
  // Opcional: por defecto `${API_URL}/api/auth/google/callback`
  GOOGLE_REDIRECT_URI: process.env['GOOGLE_REDIRECT_URI'] ?? '',
  // Cloudflare Turnstile (captcha on /register). Empty = registration is refused (verification fails closed)
  TURNSTILE_SECRET_KEY: process.env['TURNSTILE_SECRET_KEY'] ?? '',
  SMTP_HOST: process.env['SMTP_HOST'] ?? '',
  SMTP_PORT: parseInt(optionalEnv('SMTP_PORT', '587'), 10),
  SMTP_USER: process.env['SMTP_USER'] ?? '',
  SMTP_PASS: process.env['SMTP_PASS'] ?? '',
  SMTP_FROM: optionalEnv('SMTP_FROM', 'noreply@gensmart.co'),
  // Newsletter del blog (web-63). Remitente propio (si falta, SMTP_FROM), respuesta opcional,
  // buzón opcional para el mailto de List-Unsubscribe y ritmo de envío (Resend: 2/s por defecto).
  NEWSLETTER_FROM: process.env['NEWSLETTER_FROM'] ?? '',
  NEWSLETTER_REPLY_TO: process.env['NEWSLETTER_REPLY_TO'] ?? '',
  NEWSLETTER_UNSUBSCRIBE_MAILTO: process.env['NEWSLETTER_UNSUBSCRIBE_MAILTO'] ?? '',
  NEWSLETTER_RATE_PER_SECOND: Math.max(1, parseInt(optionalEnv('NEWSLETTER_RATE_PER_SECOND', '2'), 10) || 2),
  // Email channel (Resend Inbound + API). The API key falls back to SMTP_PASS when SMTP is Resend's relay,
  // since that password IS the Resend key. It needs full access (receiving.get is not a sending-only scope).
  RESEND_API_KEY: process.env['RESEND_API_KEY'] ?? (process.env['SMTP_HOST'] === 'smtp.resend.com' ? process.env['SMTP_PASS'] ?? '' : ''),
  RESEND_WEBHOOK_SECRET: process.env['RESEND_WEBHOOK_SECRET'] ?? '',
  EMAIL_INBOUND_DOMAIN: optionalEnv('EMAIL_INBOUND_DOMAIN', 'inbound.gensmart.co').toLowerCase(),
  // web-86: datos de pago de los socios (cifrados) y PDF fiscales (S3 privado). Todo opcional: sin ellos la
  // app arranca y la sección dice "No disponible". La llave es base64 de 32 bytes y distinta de ENCRYPTION_KEY.
  PARTNER_PAYOUT_ENCRYPTION_KEY: (process.env['PARTNER_PAYOUT_ENCRYPTION_KEY'] ?? '').trim(),
  PARTNER_PAYOUT_ENCRYPTION_KEY_VERSION: parseInt(optionalEnv('PARTNER_PAYOUT_ENCRYPTION_KEY_VERSION', '1'), 10) || 1,
  PARTNER_DOCS_BUCKET: (process.env['PARTNER_DOCS_BUCKET'] ?? '').trim(),
  PARTNER_DOCS_AWS_REGION: optionalEnv('PARTNER_DOCS_AWS_REGION', 'us-east-1').trim(),
  PARTNER_DOCS_AWS_ACCESS_KEY_ID: (process.env['PARTNER_DOCS_AWS_ACCESS_KEY_ID'] ?? '').trim(),
  PARTNER_DOCS_AWS_SECRET_ACCESS_KEY: (process.env['PARTNER_DOCS_AWS_SECRET_ACCESS_KEY'] ?? '').trim(),
  /** Opcional: con una llave de KMS el objeto se cifra con SSE-KMS; sin ella, SSE-S3 (AES256). */
  PARTNER_DOCS_KMS_KEY_ID: (process.env['PARTNER_DOCS_KMS_KEY_ID'] ?? '').trim(),
};

// Keep requireEnv available for future use
export { requireEnv };
