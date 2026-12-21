-- Up Migration
-- web-98: seguimiento proactivo (B1). Aditiva.
--
-- agent_followups: un intento (1–3) de retomar una conversación quieta. Lo programa el worker de mensajes
-- al terminar un turno del agente y lo resuelve workers/followup.worker.ts. En la UI: "Seguimiento proactivo".
-- (Nada que ver con conversations.follow_up_at / snoozed_until, que son de la Bandeja.)

CREATE TABLE IF NOT EXISTS agent_followups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  attempt SMALLINT NOT NULL CHECK (attempt BETWEEN 1 AND 3),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'sent', 'skipped', 'cancelled', 'failed')),
  scheduled_for TIMESTAMPTZ NOT NULL,
  decided_at TIMESTAMPTZ NULL,
  sent_at TIMESTAMPTZ NULL,
  -- Motivo de omitir/cancelar/fallar o razón corta de la IA (sin datos personales)
  reason TEXT NULL,
  stage TEXT NULL,
  channel TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'template')),
  message_id UUID NULL REFERENCES messages(id) ON DELETE SET NULL,
  llm_cost_usd NUMERIC(12, 6) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Un intento por número y conversación (los cancelados no cuentan: se vuelve a programar el mismo número)
CREATE UNIQUE INDEX IF NOT EXISTS uq_agent_followups_conversation_attempt
  ON agent_followups (conversation_id, attempt) WHERE status <> 'cancelled';
CREATE INDEX IF NOT EXISTS idx_agent_followups_status_scheduled
  ON agent_followups (status, scheduled_for);
CREATE INDEX IF NOT EXISTS idx_agent_followups_agent
  ON agent_followups (agent_id, created_at DESC);

ALTER TABLE agent_followups ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_followups FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_agent_followups ON agent_followups
  USING (
    organization_id::text = COALESCE(current_setting('app.current_org_id', true), organization_id::text)
  );

-- { enabled, objective, preset, quiet_hours: { start, end }, template_id? }
ALTER TABLE agents ADD COLUMN IF NOT EXISTS proactive_config JSONB NOT NULL DEFAULT '{}'::jsonb;

-- El cliente pidió no recibir más seguimientos (lo detecta la IA o se marca a mano)
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS proactive_opted_out_at TIMESTAMPTZ NULL;

ALTER TABLE conversation_events DROP CONSTRAINT IF EXISTS conversation_events_type_check;
ALTER TABLE conversation_events ADD CONSTRAINT conversation_events_type_check CHECK (type IN (
  'handoff_requested', 'taken', 'released', 'transferred', 'snoozed', 'unsnoozed', 'closed', 'reopened',
  'note_deleted', 'assigned', 'proactive_followup_sent'
));

-- Down Migration
DELETE FROM conversation_events WHERE type = 'proactive_followup_sent';
ALTER TABLE conversation_events DROP CONSTRAINT IF EXISTS conversation_events_type_check;
ALTER TABLE conversation_events ADD CONSTRAINT conversation_events_type_check CHECK (type IN (
  'handoff_requested', 'taken', 'released', 'transferred', 'snoozed', 'unsnoozed', 'closed', 'reopened',
  'note_deleted', 'assigned'
));
ALTER TABLE contacts DROP COLUMN IF EXISTS proactive_opted_out_at;
ALTER TABLE agents DROP COLUMN IF EXISTS proactive_config;
DROP POLICY IF EXISTS org_isolation_agent_followups ON agent_followups;
DROP TABLE IF EXISTS agent_followups;
