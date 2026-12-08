-- Up Migration
-- Entrenamiento (web-54): las causas por las que un agente pide ayuda, agrupadas una vez al día con IA
-- (costo de la plataforma, desde Starter), con la regla que falta y su publicación como versión nueva.
-- Aditiva.

CREATE TABLE IF NOT EXISTS training_causes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  pattern TEXT NOT NULL DEFAULT '',
  rule_draft TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'published', 'dismissed')),
  -- la regla tal como quedó publicada (para saber si se editó después)
  published_rule TEXT NULL,
  published_version INT NULL,
  published_at TIMESTAMPTZ NULL,
  dismissed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_training_causes_agent ON training_causes (agent_id, status);
CREATE INDEX IF NOT EXISTS idx_training_causes_org ON training_causes (organization_id);

-- Un pedido de ayuda (evento handoff_requested) pertenece a una sola causa.
CREATE TABLE IF NOT EXISTS training_cause_events (
  cause_id UUID NOT NULL REFERENCES training_causes(id) ON DELETE CASCADE,
  event_id UUID NOT NULL REFERENCES conversation_events(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  -- la fecha del pedido (no la del análisis)
  created_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT training_cause_events_event_unique UNIQUE (event_id)
);

CREATE INDEX IF NOT EXISTS idx_training_cause_events_cause ON training_cause_events (cause_id, created_at DESC);

CREATE TABLE IF NOT EXISTS training_runs (
  agent_id UUID PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  last_run_at TIMESTAMPTZ NULL,
  -- el último pedido ya analizado
  last_event_at TIMESTAMPTZ NULL,
  last_error TEXT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- web-54b: cada publicación o retiro de una regla, con la versión que creó (el historial de "Efecto").
CREATE TABLE IF NOT EXISTS training_cause_changes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cause_id UUID NOT NULL REFERENCES training_causes(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('published', 'removed')),
  version INT NOT NULL,
  title TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_training_cause_changes_agent ON training_cause_changes (agent_id, version);

-- Los pedidos de ayuda por organización y fecha ya tienen índice (083, idx_conversation_events_org_type_created).

ALTER TABLE training_causes ENABLE ROW LEVEL SECURITY;
ALTER TABLE training_causes FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_training_causes ON training_causes
  USING (organization_id::text = COALESCE(current_setting('app.current_org_id', true), organization_id::text));

ALTER TABLE training_cause_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE training_cause_events FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_training_cause_events ON training_cause_events
  USING (organization_id::text = COALESCE(current_setting('app.current_org_id', true), organization_id::text));

ALTER TABLE training_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE training_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_training_runs ON training_runs
  USING (organization_id::text = COALESCE(current_setting('app.current_org_id', true), organization_id::text));

ALTER TABLE training_cause_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE training_cause_changes FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_training_cause_changes ON training_cause_changes
  USING (organization_id::text = COALESCE(current_setting('app.current_org_id', true), organization_id::text));

-- Down Migration
DROP TABLE IF EXISTS training_cause_changes;
DROP TABLE IF EXISTS training_runs;
DROP TABLE IF EXISTS training_cause_events;
DROP TABLE IF EXISTS training_causes;
