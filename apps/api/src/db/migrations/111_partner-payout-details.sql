-- Up Migration
-- web-86: datos de pago y documento fiscal de los socios. Solo aditiva.
-- - partner_payout_methods: el método de pago CIFRADO (AES-256-GCM, llave PARTNER_PAYOUT_ENCRYPTION_KEY).
--   En la base solo va el texto cifrado (con la etiqueta GCM al final), el IV, la versión de llave y la
--   máscara (p***@gmail.com / ****1234). Nunca el dato en claro. Una sola fila activa por socio; al
--   cambiarlo, la anterior queda con replaced_at (historial sin datos en claro).
-- - partner_payout_method_reveals: quién vio los datos completos y cuándo ("Ver datos de pago").
-- - partner_documents: formulario fiscal del IRS y cuenta de cobro/factura. El PDF está en S3
--   (bucket privado); aquí solo la llave del objeto. Reemplazar no borra: el anterior queda con
--   replaced_at (histórico).
-- - partner_document_downloads: quién descargó un PDF y cuándo (URL firmada de 5 minutos).
-- - partner_payouts: método usado y cuándo salió el correo al socio (uno por pago).

CREATE TABLE partner_payout_methods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK (method IN ('wise', 'paypal', 'bank')),
  masked TEXT NOT NULL,
  holder_mismatch BOOLEAN NOT NULL DEFAULT FALSE,
  ciphertext BYTEA NOT NULL,
  iv BYTEA NOT NULL CHECK (octet_length(iv) = 12),
  key_version SMALLINT NOT NULL CHECK (key_version > 0),
  created_by UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  replaced_at TIMESTAMPTZ NULL
);
CREATE UNIQUE INDEX idx_partner_payout_methods_active ON partner_payout_methods (partner_id) WHERE replaced_at IS NULL;
CREATE INDEX idx_partner_payout_methods_partner ON partner_payout_methods (partner_id, created_at DESC);

CREATE TABLE partner_payout_method_reveals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  method_id UUID NOT NULL REFERENCES partner_payout_methods(id) ON DELETE CASCADE,
  admin_id UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_partner_payout_method_reveals_partner ON partner_payout_method_reveals (partner_id, created_at DESC);

CREATE TABLE partner_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('tax_form', 'invoice')),
  form_type TEXT NULL CHECK (form_type IS NULL OR form_type IN ('W-9', 'W-8BEN', 'W-8BEN-E')),
  entity_type TEXT NULL CHECK (entity_type IS NULL OR entity_type IN ('person', 'company')),
  us_person BOOLEAN NULL,
  status TEXT NOT NULL DEFAULT 'in_review' CHECK (status IN ('in_review', 'approved', 'rejected')),
  rejection_reason TEXT NULL,
  -- Llave del objeto en S3, generada por la API (nunca el nombre del archivo del socio)
  storage_key TEXT NOT NULL UNIQUE,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  sha256 TEXT NOT NULL,
  uploaded_by UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  reviewed_by UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  replaced_at TIMESTAMPTZ NULL,
  CHECK (kind = 'invoice' OR (form_type IS NOT NULL AND entity_type IS NOT NULL AND us_person IS NOT NULL))
);
CREATE UNIQUE INDEX idx_partner_documents_current ON partner_documents (partner_id, kind) WHERE replaced_at IS NULL;
CREATE INDEX idx_partner_documents_partner ON partner_documents (partner_id, created_at DESC);
CREATE INDEX idx_partner_documents_review ON partner_documents (status) WHERE replaced_at IS NULL;

CREATE TABLE partner_document_downloads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES partner_documents(id) ON DELETE CASCADE,
  admin_id UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_partner_document_downloads_doc ON partner_document_downloads (document_id, created_at DESC);

ALTER TABLE partner_payouts ADD COLUMN IF NOT EXISTS method TEXT NULL CHECK (method IS NULL OR method IN ('wise', 'paypal', 'bank'));
ALTER TABLE partner_payouts ADD COLUMN IF NOT EXISTS notified_at TIMESTAMPTZ NULL;
-- Los pagos registrados antes de web-86 ya pasaron por el envío: no se vuelven a avisar
UPDATE partner_payouts SET notified_at = created_at WHERE notified_at IS NULL;

-- Down Migration
ALTER TABLE partner_payouts DROP COLUMN IF EXISTS notified_at;
ALTER TABLE partner_payouts DROP COLUMN IF EXISTS method;
DROP TABLE IF EXISTS partner_document_downloads;
DROP TABLE IF EXISTS partner_documents;
DROP TABLE IF EXISTS partner_payout_method_reveals;
DROP TABLE IF EXISTS partner_payout_methods;
