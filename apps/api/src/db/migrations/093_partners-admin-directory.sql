-- Up Migration
-- web-65: socios (2 de 2). Solo aditiva: pagos manuales, fichas del directorio (con las dos actuales),
-- agente de demo del socio, alertas de reembolso parcial y ajustes manuales de Admin.

-- ── Pagos manuales (transferencia) ───────────────────────────────────────────
CREATE TABLE partner_payouts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  amount_usd NUMERIC(10,2) NOT NULL CHECK (amount_usd > 0),
  paid_at DATE NOT NULL,
  reference TEXT NOT NULL,
  note TEXT NULL,
  created_by UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_partner_payouts_partner ON partner_payouts (partner_id, paid_at DESC);

ALTER TABLE partner_commissions
  ADD CONSTRAINT partner_commissions_payout_fkey FOREIGN KEY (payout_id) REFERENCES partner_payouts(id) ON DELETE SET NULL;

-- ── Ajustes manuales y anulación por Admin ───────────────────────────────────
-- Un ajuste manual no viene de una factura: sin factura, número, plan ni precio; puede sumar o restar.
ALTER TABLE partner_commissions ALTER COLUMN stripe_invoice_id DROP NOT NULL;
ALTER TABLE partner_commissions ALTER COLUMN invoice_number DROP NOT NULL;
ALTER TABLE partner_commissions ALTER COLUMN plan DROP NOT NULL;
ALTER TABLE partner_commissions ALTER COLUMN billing_interval DROP NOT NULL;
ALTER TABLE partner_commissions ALTER COLUMN list_price_usd DROP NOT NULL;
-- El CHECK de la 092 no tiene nombre: Postgres lo llamó partner_commissions_check
ALTER TABLE partner_commissions DROP CONSTRAINT IF EXISTS partner_commissions_check;
ALTER TABLE partner_commissions ADD CONSTRAINT partner_commissions_amount_usd_check CHECK (
  (kind = 'adjustment' AND amount_usd <> 0)
  OR (kind <> 'adjustment' AND amount_usd > 0)
);
-- Las filas de factura siguen exigiendo sus datos
ALTER TABLE partner_commissions ADD CONSTRAINT partner_commissions_invoice_fields_check CHECK (
  kind = 'adjustment'
  OR (stripe_invoice_id IS NOT NULL AND invoice_number IS NOT NULL AND plan IS NOT NULL
      AND billing_interval IS NOT NULL AND list_price_usd IS NOT NULL)
);
-- Motivo escrito por Admin (anulación o ajuste manual) y quién lo hizo
ALTER TABLE partner_commissions ADD COLUMN IF NOT EXISTS admin_note TEXT NULL;
ALTER TABLE partner_commissions ADD COLUMN IF NOT EXISTS created_by UUID NULL REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_partner_commissions_payable ON partner_commissions (partner_id) WHERE status = 'approved';

-- Motivo del rechazo (se manda por correo) y cambio de estado por Admin
ALTER TABLE partners ADD COLUMN IF NOT EXISTS status_reason TEXT NULL;

-- ── Reembolsos parciales: alerta hasta que Admin marca "Revisado" ────────────
CREATE TABLE partner_refund_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  organization_id UUID NULL REFERENCES organizations(id) ON DELETE SET NULL,
  organization_name TEXT NOT NULL,
  stripe_invoice_id TEXT NOT NULL,
  stripe_charge_id TEXT NOT NULL,
  invoice_number INTEGER NULL,
  amount_refunded_usd NUMERIC(10,2) NOT NULL,
  reviewed_at TIMESTAMPTZ NULL,
  reviewed_by UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Un cobro puede reembolsarse en partes: el monto se actualiza (Stripe manda el acumulado)
CREATE UNIQUE INDEX partner_refund_alerts_charge_key ON partner_refund_alerts (stripe_charge_id);
CREATE INDEX idx_partner_refund_alerts_open ON partner_refund_alerts (partner_id) WHERE reviewed_at IS NULL;

-- Las que web-64 ya registró en billing_events (fullRefund = false) sobre facturas con comisión
INSERT INTO partner_refund_alerts
  (partner_id, organization_id, organization_name, stripe_invoice_id, stripe_charge_id, invoice_number, amount_refunded_usd, created_at, updated_at)
SELECT DISTINCT ON (be.metadata->>'chargeId')
  c.partner_id, c.organization_id, c.organization_name, be.metadata->>'invoiceId', be.metadata->>'chargeId',
  c.invoice_number, ROUND(be.amount::numeric / 100, 2), be.created_at, be.created_at
FROM billing_events be
JOIN partner_commissions c ON c.stripe_invoice_id = be.metadata->>'invoiceId' AND c.kind IN ('commission', 'bonus')
WHERE be.event_type = 'charge.refunded' AND be.metadata->>'fullRefund' = 'false'
  AND be.metadata->>'chargeId' IS NOT NULL
ORDER BY be.metadata->>'chargeId', be.created_at DESC
ON CONFLICT DO NOTHING;

-- ── Directorio público ───────────────────────────────────────────────────────
CREATE TABLE partner_directory_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- NULL: ficha sin usuario (las migradas del sitio estático)
  partner_id UUID NULL UNIQUE REFERENCES partners(id) ON DELETE SET NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  url TEXT NOT NULL,
  -- Ruta del logo por idioma: `/site/img/...` (del sitio) o la URL de /uploads/partner-logos (subido)
  logo_es_src TEXT NULL,
  logo_es_width INTEGER NULL,
  logo_es_height INTEGER NULL,
  logo_en_src TEXT NULL,
  logo_en_width INTEGER NULL,
  logo_en_height INTEGER NULL,
  services TEXT[] NOT NULL DEFAULT '{}' CHECK (services <@ ARRAY['implementation', 'training', 'maintenance']::TEXT[]),
  -- Códigos de COUNTRIES (apps/web partnersData.ts) y `latam`
  countries TEXT[] NOT NULL DEFAULT '{}',
  languages TEXT[] NOT NULL DEFAULT '{}' CHECK (languages <@ ARRAY['es', 'en']::TEXT[]),
  tag_es TEXT NOT NULL DEFAULT '',
  tag_en TEXT NOT NULL DEFAULT '',
  description_es TEXT NOT NULL DEFAULT '',
  description_en TEXT NOT NULL DEFAULT '',
  published BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_partner_directory_published ON partner_directory_profiles (sort_order, name) WHERE published;

-- Las dos fichas del directorio estático (partnersData.ts + i18n/site), publicadas y en el mismo orden
INSERT INTO partner_directory_profiles
  (name, url, logo_es_src, logo_es_width, logo_es_height, logo_en_src, logo_en_width, logo_en_height,
   services, countries, languages, tag_es, tag_en, description_es, description_en, published, sort_order)
VALUES
  ('Dysruptia', 'https://www.dysruptia.co/',
   '/site/img/partners/partner-dys-es.webp', 520, 302, '/site/img/partners/partner-dys-en.webp', 520, 295,
   ARRAY['implementation', 'training', 'maintenance'], ARRAY['co', 'latam', 'us'], ARRAY['es', 'en'],
   'Agencia de marketing digital y servicios con IA', 'Digital marketing and AI services agency',
   'Agencia bilingüe que monta, entrena y mantiene agentes de GenSmart para negocios.',
   'Bilingual agency that builds, trains and maintains GenSmart agents for businesses.',
   TRUE, 10),
  ('Data Solutions Group', 'https://www.dsldatasolutions.com/',
   '/site/img/partners/partner-datasolutions.webp', 182, 138, '/site/img/partners/partner-datasolutions.webp', 182, 138,
   ARRAY['implementation', 'training'], ARRAY['co', 'latam'], ARRAY['es', 'en'],
   'Agencia de inbound marketing 360°', '360° inbound marketing agency',
   'Agencia de inbound marketing, diseño web, SEO y redes sociales. Conecta agentes de GenSmart con las campañas y los sitios de sus clientes.',
   'Inbound marketing, web design, SEO and social media agency. Connects GenSmart agents to its clients'' campaigns and websites.',
   TRUE, 20);

-- ── Agente de demo del socio ─────────────────────────────────────────────────
-- Uno por socio; no cuenta en los límites del plan (agentes, mensajes, contactos).
ALTER TABLE agents ADD COLUMN IF NOT EXISTS partner_demo_of UUID NULL REFERENCES partners(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS agents_partner_demo_of_key ON agents (partner_demo_of) WHERE partner_demo_of IS NOT NULL;
-- "Limpiar datos de la demo": como máximo una vez al día
ALTER TABLE agents ADD COLUMN IF NOT EXISTS demo_reset_at TIMESTAMPTZ NULL;

-- Los contactos del demo son los de `contacts.agent_id` = el agente de demo (089): tope propio, fuera del plan

-- Socios registrados desde /partners: su organización empezó la prueba en Pro y, si el socio está aprobado,
-- al vencer pasa al plan interno `partner` en lugar de suspenderse (expireTrials).
ALTER TABLE partners ADD COLUMN IF NOT EXISTS signup_from_partners BOOLEAN NOT NULL DEFAULT FALSE;

-- Plan interno `partner`: el plan que tenía la organización antes de pasar a `partner`, para volver a él
-- (suspendida, como una prueba vencida) si el socio deja el programa
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS plan_before_partner VARCHAR(50) NULL;

-- Down Migration
UPDATE organizations SET plan = COALESCE(plan_before_partner, 'solo'), is_suspended = true WHERE plan = 'partner';
ALTER TABLE organizations DROP COLUMN IF EXISTS plan_before_partner;
ALTER TABLE partners DROP COLUMN IF EXISTS signup_from_partners;
ALTER TABLE agents DROP COLUMN IF EXISTS demo_reset_at;
DROP INDEX IF EXISTS agents_partner_demo_of_key;
ALTER TABLE agents DROP COLUMN IF EXISTS partner_demo_of;
DROP TABLE IF EXISTS partner_directory_profiles;
DROP TABLE IF EXISTS partner_refund_alerts;
ALTER TABLE partners DROP COLUMN IF EXISTS status_reason;
DROP INDEX IF EXISTS idx_partner_commissions_payable;
ALTER TABLE partner_commissions DROP COLUMN IF EXISTS created_by;
ALTER TABLE partner_commissions DROP COLUMN IF EXISTS admin_note;
ALTER TABLE partner_commissions DROP CONSTRAINT IF EXISTS partner_commissions_invoice_fields_check;
DELETE FROM partner_commissions WHERE kind = 'adjustment' AND (stripe_invoice_id IS NULL OR amount_usd > 0);
ALTER TABLE partner_commissions DROP CONSTRAINT IF EXISTS partner_commissions_amount_usd_check;
ALTER TABLE partner_commissions ADD CONSTRAINT partner_commissions_check CHECK (
  (kind = 'adjustment' AND amount_usd < 0) OR (kind <> 'adjustment' AND amount_usd > 0)
);
ALTER TABLE partner_commissions ALTER COLUMN list_price_usd SET NOT NULL;
ALTER TABLE partner_commissions ALTER COLUMN billing_interval SET NOT NULL;
ALTER TABLE partner_commissions ALTER COLUMN plan SET NOT NULL;
ALTER TABLE partner_commissions ALTER COLUMN invoice_number SET NOT NULL;
ALTER TABLE partner_commissions ALTER COLUMN stripe_invoice_id SET NOT NULL;
ALTER TABLE partner_commissions DROP CONSTRAINT IF EXISTS partner_commissions_payout_fkey;
DROP TABLE IF EXISTS partner_payouts;
