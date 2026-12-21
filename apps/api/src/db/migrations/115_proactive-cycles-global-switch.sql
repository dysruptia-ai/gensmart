-- Up Migration
-- web-99: seguimiento proactivo, parte 2. Aditiva.
--
-- 1. Interruptor global en Admin (reemplaza la variable PROACTIVE_FOLLOWUPS_ENABLED de web-98).
--    'true' / 'false'; sin valor = apagado.
INSERT INTO platform_settings (key, value, is_encrypted, description) VALUES
  ('proactive_followups_enabled', 'false', false, 'Proactive follow-ups (global). Off: no agent sends follow-ups, even if enabled on the agent.'),
  -- web-99b: tiempos por objetivo (JSON validado con validateCadence). Vacío = los del código.
  ('proactive_presets', '', false, 'Proactive follow-up timing per objective (JSON, minutes). Empty: code defaults.')
ON CONFLICT (key) DO NOTHING;

-- 2. Ciclos: máximo 3 intentos por ciclo de silencio (no por conversación de por vida). Cuando el cliente
--    vuelve a escribir se cierra el ciclo; si la conversación vuelve a quedar quieta empieza otro desde el 1.
ALTER TABLE agent_followups ADD COLUMN IF NOT EXISTS cycle SMALLINT NOT NULL DEFAULT 1 CHECK (cycle >= 1);

DROP INDEX IF EXISTS uq_agent_followups_conversation_attempt;
CREATE UNIQUE INDEX IF NOT EXISTS uq_agent_followups_conversation_cycle_attempt
  ON agent_followups (conversation_id, cycle, attempt) WHERE status <> 'cancelled';
-- Tope de 6 envíos por conversación en 30 días (regla dura monthly_cap)
CREATE INDEX IF NOT EXISTS idx_agent_followups_conversation_sent
  ON agent_followups (conversation_id, sent_at) WHERE status = 'sent';

-- Down Migration
DROP INDEX IF EXISTS idx_agent_followups_conversation_sent;
DROP INDEX IF EXISTS uq_agent_followups_conversation_cycle_attempt;
-- Si hay varios ciclos, el índice viejo no se puede recrear sin perder filas: se dejan solo las del último ciclo.
DELETE FROM agent_followups f USING (
  SELECT conversation_id, MAX(cycle) AS last_cycle FROM agent_followups GROUP BY conversation_id
) m WHERE f.conversation_id = m.conversation_id AND f.cycle < m.last_cycle;
CREATE UNIQUE INDEX IF NOT EXISTS uq_agent_followups_conversation_attempt
  ON agent_followups (conversation_id, attempt) WHERE status <> 'cancelled';
ALTER TABLE agent_followups DROP COLUMN IF EXISTS cycle;
DELETE FROM platform_settings WHERE key IN ('proactive_followups_enabled', 'proactive_presets');
