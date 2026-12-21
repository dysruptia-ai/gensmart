-- Up Migration
-- web-94: coexistencia de WhatsApp (app WhatsApp Business + Cloud API). Solo aditiva.
-- - coexistence_sync_payloads: lo que Meta manda por los campos de webhook de coexistencia, guardado crudo
--   (`change.value` completo) para procesarlo después (web-95 historial/contactos, web-96 ecos).
-- - conversations.human_active_until: relevo cuando el dueño responde desde el celular (lo usa web-96).
-- connection_mode y el estado de la sincronización van en agents.whatsapp_config (jsonb).

CREATE TABLE IF NOT EXISTS coexistence_sync_payloads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  phone_number_id TEXT NULL,
  waba_id TEXT NULL,
  field TEXT NOT NULL CHECK (field IN ('smb_message_echoes', 'history', 'smb_app_state_sync', 'account_update')),
  payload JSONB NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ NULL,
  error TEXT NULL
);

CREATE INDEX IF NOT EXISTS idx_coexistence_payloads_agent_field
  ON coexistence_sync_payloads (agent_id, field, received_at);
CREATE INDEX IF NOT EXISTS idx_coexistence_payloads_pending
  ON coexistence_sync_payloads (received_at) WHERE processed_at IS NULL;

ALTER TABLE coexistence_sync_payloads ENABLE ROW LEVEL SECURITY;
ALTER TABLE coexistence_sync_payloads FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_coexistence_sync_payloads ON coexistence_sync_payloads
  USING (organization_id::text = COALESCE(current_setting('app.current_org_id', true), organization_id::text));

ALTER TABLE conversations ADD COLUMN IF NOT EXISTS human_active_until TIMESTAMPTZ NULL;

-- Down Migration
ALTER TABLE conversations DROP COLUMN IF EXISTS human_active_until;
DROP POLICY IF EXISTS org_isolation_coexistence_sync_payloads ON coexistence_sync_payloads;
DROP TABLE IF EXISTS coexistence_sync_payloads;
