-- Up Migration
-- web-64: programa de socios (núcleo). Solo aditiva: tres tablas nuevas y dos columnas en
-- organizations. `organizations.signup_ref_code` (076) no se toca: sigue guardando el código tal cual llegó.
-- Las tablas son del usuario (no de la organización): el panel se lee por `partners.user_id`.

CREATE TABLE partners (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  -- Legible: nombre en letras y sufijo sin 0/O ni 1/I (p. ej. GENNER-4K7). Siempre en mayúsculas.
  code TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z]{2,12}-[A-HJ-NP-Z2-9]{3,4}$'),
  status TEXT NOT NULL DEFAULT 'applied' CHECK (status IN ('applied', 'approved', 'rejected', 'suspended')),
  tier TEXT NOT NULL DEFAULT 'referral' CHECK (tier IN ('referral', 'expert', 'elite')),
  -- NULL = los de PARTNER_PROGRAM (packages/shared). Los fija Admin (web-65).
  commission_percent NUMERIC(5,2) NULL CHECK (commission_percent IS NULL OR (commission_percent > 0 AND commission_percent <= 100)),
  commission_invoices INTEGER NULL CHECK (commission_invoices IS NULL OR commission_invoices > 0),
  -- Solicitud
  display_name TEXT NOT NULL,
  country TEXT NOT NULL,
  website TEXT NULL,
  promotion_plan TEXT NOT NULL,
  language TEXT NOT NULL CHECK (language IN ('es', 'en')),
  terms_version TEXT NOT NULL,
  terms_accepted_at TIMESTAMPTZ NOT NULL,
  approved_at TIMESTAMPTZ NULL,
  status_changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_partners_status ON partners (status);

CREATE TABLE partner_clicks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  -- Día UTC del clic: con ip_hash deduplica (un clic por red y día)
  click_day DATE NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC')::date,
  landing_path TEXT NULL,
  -- HMAC de la red (IPv4 o /64), como widget-ip-hash.ts; nunca la IP en claro
  ip_hash TEXT NOT NULL,
  user_agent TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX partner_clicks_dedupe_key ON partner_clicks (partner_id, ip_hash, click_day);
CREATE INDEX idx_partner_clicks_partner_created ON partner_clicks (partner_id, created_at);

-- La organización queda atada a un partner para siempre (no hay ruta que lo cambie)
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS referred_by_partner_id UUID NULL REFERENCES partners(id) ON DELETE SET NULL;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS referred_at TIMESTAMPTZ NULL;
CREATE INDEX IF NOT EXISTS idx_organizations_referred_by_partner ON organizations (referred_by_partner_id) WHERE referred_by_partner_id IS NOT NULL;

CREATE TABLE partner_commissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  organization_id UUID NULL REFERENCES organizations(id) ON DELETE SET NULL,
  -- Nombre de la organización al crear la fila: el panel lo sigue mostrando si la organización se borra
  organization_name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('commission', 'bonus', 'adjustment')),
  stripe_invoice_id TEXT NOT NULL,
  -- En los ajustes: la comisión o el bono pagado que se compensa
  adjusts_commission_id UUID NULL REFERENCES partner_commissions(id) ON DELETE SET NULL,
  invoice_number INTEGER NOT NULL CHECK (invoice_number > 0),
  plan TEXT NOT NULL,
  billing_interval TEXT NOT NULL CHECK (billing_interval IN ('monthly', 'quarterly', 'yearly')),
  list_price_usd NUMERIC(10,2) NOT NULL,
  percent NUMERIC(5,2) NULL,
  -- Negativo solo en los ajustes
  amount_usd NUMERIC(10,2) NOT NULL CHECK ((kind = 'adjustment' AND amount_usd < 0) OR (kind <> 'adjustment' AND amount_usd > 0)),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'paid', 'voided')),
  hold_until TIMESTAMPTZ NOT NULL,
  -- web-65: pago mensual que la incluye
  payout_id UUID NULL,
  void_reason TEXT NULL CHECK (void_reason IS NULL OR void_reason IN ('refunded', 'admin')),
  approved_at TIMESTAMPTZ NULL,
  paid_at TIMESTAMPTZ NULL,
  voided_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Reintentos del webhook: una comisión y un bono por factura. Un ajuste por fila pagada que compensa.
CREATE UNIQUE INDEX partner_commissions_invoice_kind_key ON partner_commissions (stripe_invoice_id, kind) WHERE kind <> 'adjustment';
CREATE UNIQUE INDEX partner_commissions_adjusts_key ON partner_commissions (adjusts_commission_id) WHERE kind = 'adjustment';
-- Un bono por cliente
CREATE UNIQUE INDEX partner_commissions_bonus_org_key ON partner_commissions (partner_id, organization_id) WHERE kind = 'bonus';
CREATE INDEX idx_partner_commissions_partner ON partner_commissions (partner_id, created_at DESC);
CREATE INDEX idx_partner_commissions_due ON partner_commissions (hold_until) WHERE status = 'pending';

-- Down Migration
DROP TABLE IF EXISTS partner_commissions;
DROP INDEX IF EXISTS idx_organizations_referred_by_partner;
ALTER TABLE organizations DROP COLUMN IF EXISTS referred_at;
ALTER TABLE organizations DROP COLUMN IF EXISTS referred_by_partner_id;
DROP TABLE IF EXISTS partner_clicks;
DROP TABLE IF EXISTS partners;
