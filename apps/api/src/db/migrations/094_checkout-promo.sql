-- Up Migration
-- web-66b: código de promoción de Stripe que la organización trae del registro (`?promo=` de la barra de
-- anuncio). El checkout lo aplica mientras siga vigente (expires_at = fin de la promoción), aunque se pague días después.
ALTER TABLE organizations
  ADD COLUMN checkout_promo_code TEXT NULL,
  ADD COLUMN checkout_promo_expires_at TIMESTAMPTZ NULL;

-- Down Migration
ALTER TABLE organizations
  DROP COLUMN IF EXISTS checkout_promo_code,
  DROP COLUMN IF EXISTS checkout_promo_expires_at;
