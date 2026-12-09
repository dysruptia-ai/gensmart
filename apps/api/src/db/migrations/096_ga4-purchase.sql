-- Up Migration
-- web-73: evento `purchase` de GA4 desde el servidor (Measurement Protocol) cuando Stripe cobra.
--
-- - organizations.ga_client_id: el `client_id` de GA4 (`<a>.<b>` de la cookie `_ga`) que manda la web al
--   registrarse y al iniciar el checkout, solo con consentimiento de analítica. Nullable: sin él no se envía nada.
-- - ga4_purchase_events: una fila por factura enviada (o intentada). Stripe reintenta webhooks; la clave
--   primaria por factura evita mandar dos veces la misma compra.
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS ga_client_id VARCHAR(41);

CREATE TABLE IF NOT EXISTS ga4_purchase_events (
  stripe_invoice_id VARCHAR(255) PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  status VARCHAR(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ga4_purchase_events_org ON ga4_purchase_events (organization_id);

ALTER TABLE ga4_purchase_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE ga4_purchase_events FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_ga4_purchase_events ON ga4_purchase_events
  USING (organization_id::text = COALESCE(current_setting('app.current_org_id', true), organization_id::text));

-- Down Migration
DROP TABLE IF EXISTS ga4_purchase_events;
ALTER TABLE organizations DROP COLUMN IF EXISTS ga_client_id;
