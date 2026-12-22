-- Up Migration
-- web-104b. Aditiva.
--
-- agent_followups.requested_for: el momento que pidió el cliente ("escríbeme el lunes"). El intento no se
-- adelanta aunque cambien los tiempos del agente, y si no se puede cumplir se le avisa al dueño.
ALTER TABLE agent_followups ADD COLUMN IF NOT EXISTS requested_for TIMESTAMPTZ NULL;

-- appointments.reschedule_offer_due_at: la oferta para reagendar una cita cancelada en el horario silencioso
-- espera hasta esta hora (cola appointment-reminders). NULL = no hay oferta pendiente.
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS reschedule_offer_due_at TIMESTAMPTZ NULL;
CREATE INDEX IF NOT EXISTS idx_appointments_offer_due
  ON appointments (reschedule_offer_due_at) WHERE reschedule_offer_due_at IS NOT NULL;

-- Down Migration
DROP INDEX IF EXISTS idx_appointments_offer_due;
ALTER TABLE appointments DROP COLUMN IF EXISTS reschedule_offer_due_at;
ALTER TABLE agent_followups DROP COLUMN IF EXISTS requested_for;
