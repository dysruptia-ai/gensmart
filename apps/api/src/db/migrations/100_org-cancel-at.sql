-- Up Migration
-- web-77: fecha en que termina una suscripción con cancelación programada en Stripe
-- (`cancel_at`, o `cancel_at_period_end` + fin del periodo). La llena el webhook
-- `customer.subscription.updated` y se borra al reactivar.
-- Relleno: no hay nada guardado en la base que diga si una suscripción se canceló
-- (billing_events solo guarda plan y estado), así que la migración no rellena nada.
-- Para las cuentas actuales: `npm run backfill:cancel-at --workspace=apps/api` (consulta Stripe, a mano).
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS cancel_at TIMESTAMPTZ;

-- Down Migration
ALTER TABLE organizations DROP COLUMN IF EXISTS cancel_at;
