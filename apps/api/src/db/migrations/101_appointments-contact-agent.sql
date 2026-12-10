-- Up Migration
-- web-77: cada cita dice para quién es y qué agente la agendó.
-- 1. appointments.agent_id: el agente de la cita (el que la agendó, o el que se eligió en "Nueva cita").
--    Si se borra el agente, la cita se queda en la Agenda sin agente (igual que 089).
-- 2. Relleno con certeza, solo desde la conversación en la que se agendó:
--    - contact_id vacío  -> el contacto de esa conversación (de la misma organización);
--    - agent_id vacío    -> el agente de esa conversación.
--    Las citas sin conversación (manuales) quedan como están.
-- Repetible: lo ya relleno deja de cumplir las condiciones.

ALTER TABLE appointments ADD COLUMN IF NOT EXISTS agent_id UUID;
ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_agent_id_fkey;
ALTER TABLE appointments ADD CONSTRAINT appointments_agent_id_fkey
  FOREIGN KEY (agent_id) REFERENCES agents(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_appointments_agent ON appointments(agent_id) WHERE agent_id IS NOT NULL;

UPDATE appointments a
   SET contact_id = conv.contact_id
  FROM conversations conv
 WHERE a.contact_id IS NULL
   AND a.conversation_id = conv.id
   AND conv.organization_id = a.organization_id
   AND conv.contact_id IS NOT NULL;

UPDATE appointments a
   SET agent_id = conv.agent_id
  FROM conversations conv
 WHERE a.agent_id IS NULL
   AND a.conversation_id = conv.id
   AND conv.organization_id = a.organization_id
   AND conv.agent_id IS NOT NULL;

-- Down Migration

DROP INDEX IF EXISTS idx_appointments_agent;
ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_agent_id_fkey;
ALTER TABLE appointments DROP COLUMN IF EXISTS agent_id;
