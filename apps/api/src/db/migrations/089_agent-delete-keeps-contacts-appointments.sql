-- Up Migration
-- web-59: borrar un agente ya no falla por llaves sin ON DELETE.
-- El contacto es del negocio (queda con agent_id NULL) y la cita se queda en la Agenda
-- (pierde la conversación o el contacto si se borran). Las conversaciones del agente se
-- siguen borrando en cascada (014). Nombres tomados de pg_constraint.

ALTER TABLE contacts DROP CONSTRAINT IF EXISTS contacts_agent_id_fkey;
ALTER TABLE contacts ADD CONSTRAINT contacts_agent_id_fkey
  FOREIGN KEY (agent_id) REFERENCES agents(id) ON DELETE SET NULL;

ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_conversation_id_fkey;
ALTER TABLE appointments ADD CONSTRAINT appointments_conversation_id_fkey
  FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE SET NULL;

ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_contact_id_fkey;
ALTER TABLE appointments ADD CONSTRAINT appointments_contact_id_fkey
  FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE SET NULL;

-- Down Migration

ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_contact_id_fkey;
ALTER TABLE appointments ADD CONSTRAINT appointments_contact_id_fkey
  FOREIGN KEY (contact_id) REFERENCES contacts(id);

ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_conversation_id_fkey;
ALTER TABLE appointments ADD CONSTRAINT appointments_conversation_id_fkey
  FOREIGN KEY (conversation_id) REFERENCES conversations(id);

ALTER TABLE contacts DROP CONSTRAINT IF EXISTS contacts_agent_id_fkey;
ALTER TABLE contacts ADD CONSTRAINT contacts_agent_id_fkey
  FOREIGN KEY (agent_id) REFERENCES agents(id);
