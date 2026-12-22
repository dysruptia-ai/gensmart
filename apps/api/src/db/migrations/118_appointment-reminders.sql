-- Up Migration
-- web-104: recordatorio de cita al cliente. Aditiva.
--
-- appointment_reminders: un recordatorio por cita y momento (24 h o 2 h antes). Lo programa
-- services/appointment-reminder.service.ts al crear, mover o cancelar una cita, y lo resuelve
-- workers/appointment-reminder.worker.ts. El aviso al negocio (appointments.reminder_sent) no cambia.

CREATE TABLE IF NOT EXISTS appointment_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  appointment_id UUID NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  offset_h SMALLINT NOT NULL CHECK (offset_h IN (2, 24)),
  -- La hora de la cita para la que se programó: si la cita se mueve, el recordatorio se programa de nuevo
  appointment_start TIMESTAMPTZ NOT NULL,
  scheduled_for TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'sent', 'skipped', 'cancelled', 'failed')),
  decided_at TIMESTAMPTZ NULL,
  -- Último envío y cuántos van (una cita movida puede tener más de uno): se conservan al reprogramar
  sent_at TIMESTAMPTZ NULL,
  sent_count INTEGER NOT NULL DEFAULT 0,
  message_id UUID NULL REFERENCES messages(id) ON DELETE SET NULL,
  conversation_id UUID NULL REFERENCES conversations(id) ON DELETE SET NULL,
  channel TEXT NULL,
  kind TEXT NULL CHECK (kind IN ('text', 'template')),
  reason TEXT NULL,
  -- Lo que hizo el cliente después del recordatorio
  confirmed_at TIMESTAMPTZ NULL,
  change_requested_at TIMESTAMPTZ NULL,
  rescheduled_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (appointment_id, offset_h)
);

CREATE INDEX IF NOT EXISTS idx_appointment_reminders_due
  ON appointment_reminders (scheduled_for) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS idx_appointment_reminders_agent
  ON appointment_reminders (agent_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_appointment_reminders_conversation
  ON appointment_reminders (conversation_id, sent_at DESC) WHERE conversation_id IS NOT NULL;

ALTER TABLE appointment_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE appointment_reminders FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_appointment_reminders ON appointment_reminders
  USING (
    organization_id::text = COALESCE(current_setting('app.current_org_id', true), organization_id::text)
  );

ALTER TABLE appointments
  -- El cliente confirmó su asistencia (se borra si la cita cambia de hora)
  ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ NULL,
  -- El servicio que dijo el agente al agendar (el título es "Appointment — Nombre")
  ADD COLUMN IF NOT EXISTS service VARCHAR(200) NULL,
  -- El negocio la canceló y ya se le ofreció reagendar (una sola vez)
  ADD COLUMN IF NOT EXISTS reschedule_offered_at TIMESTAMPTZ NULL;

-- Down Migration
ALTER TABLE appointments
  DROP COLUMN IF EXISTS reschedule_offered_at,
  DROP COLUMN IF EXISTS service,
  DROP COLUMN IF EXISTS confirmed_at;
DROP POLICY IF EXISTS org_isolation_appointment_reminders ON appointment_reminders;
DROP TABLE IF EXISTS appointment_reminders;
