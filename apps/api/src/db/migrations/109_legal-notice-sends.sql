-- Up Migration
-- web-82: registro de los avisos legales enviados a clientes (p. ej. `terms-2026-12-12`). Es la prueba
-- legal del aviso: no se borra (sin ON DELETE CASCADE; si se elimina el usuario o la organización, la fila
-- queda con el id en NULL y conserva el correo, el idioma y la hora). El índice único (notice_id, email)
-- evita mandar dos veces el mismo aviso a la misma dirección. Lo escribe src/scripts/send-legal-notice.ts.
CREATE TABLE IF NOT EXISTS legal_notice_sends (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  notice_id TEXT NOT NULL,
  user_id UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  organization_id UUID NULL REFERENCES organizations(id) ON DELETE SET NULL,
  email TEXT NOT NULL,
  language VARCHAR(10) NOT NULL,
  status VARCHAR(10) NOT NULL CHECK (status IN ('sent', 'failed', 'test')),
  provider_message_id TEXT NULL,
  error TEXT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_legal_notice_sends_notice_email ON legal_notice_sends (notice_id, email);

-- Down Migration
DROP TABLE IF EXISTS legal_notice_sends;
