-- Up Migration
-- web-83: índices de Admin › Finanzas (solo lectura). Las consultas cortan por fecha en todas las
-- organizaciones a la vez (costo de IA del periodo, eventos de facturación, conversaciones nuevas).
CREATE INDEX IF NOT EXISTS idx_messages_assistant_created
  ON messages (created_at) WHERE role = 'assistant';
CREATE INDEX IF NOT EXISTS idx_billing_events_org_type_created
  ON billing_events (organization_id, event_type, created_at);
CREATE INDEX IF NOT EXISTS idx_billing_events_type_created
  ON billing_events (event_type, created_at);
CREATE INDEX IF NOT EXISTS idx_conversations_created
  ON conversations (created_at);
CREATE INDEX IF NOT EXISTS idx_partner_commissions_org_created
  ON partner_commissions (organization_id, created_at);

-- Down Migration
DROP INDEX IF EXISTS idx_partner_commissions_org_created;
DROP INDEX IF EXISTS idx_conversations_created;
DROP INDEX IF EXISTS idx_billing_events_type_created;
DROP INDEX IF EXISTS idx_billing_events_org_type_created;
DROP INDEX IF EXISTS idx_messages_assistant_created;
