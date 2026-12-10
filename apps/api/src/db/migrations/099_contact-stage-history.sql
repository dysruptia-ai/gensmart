-- Up Migration
-- web-77: historial de etapas del embudo. Antes solo se guardaba la etapa actual (contacts.funnel_stage),
-- así que el Embudo calculaba "pasan a oportunidad" con la foto de hoy: un contacto que pasó por
-- Oportunidad y llegó a Cliente contaba 0 %. Un trigger guarda cada cambio, venga de donde venga
-- (tablero, ficha, puntaje de la IA, Tiendanube, captura de variables), sin tocar cada escritor.
-- No hay historial previo que recuperar: para los contactos de antes, /funnel/stats usa la etapa actual
-- ("está en Oportunidad o en una etapa posterior" = llegó a Oportunidad).

CREATE TABLE IF NOT EXISTS contact_stage_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  from_stage VARCHAR(50),
  to_stage VARCHAR(50) NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contact_stage_history_org_stage
  ON contact_stage_history(organization_id, to_stage, contact_id);
CREATE INDEX IF NOT EXISTS idx_contact_stage_history_contact
  ON contact_stage_history(contact_id, changed_at);

CREATE OR REPLACE FUNCTION record_contact_stage_change() RETURNS trigger AS $$
BEGIN
  IF NEW.funnel_stage IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.funnel_stage IS DISTINCT FROM OLD.funnel_stage) THEN
    INSERT INTO contact_stage_history (organization_id, contact_id, from_stage, to_stage)
    VALUES (NEW.organization_id, NEW.id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.funnel_stage END, NEW.funnel_stage);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_contact_stage_history ON contacts;
CREATE TRIGGER trg_contact_stage_history
  AFTER INSERT OR UPDATE OF funnel_stage ON contacts
  FOR EACH ROW EXECUTE FUNCTION record_contact_stage_change();

-- Down Migration
DROP TRIGGER IF EXISTS trg_contact_stage_history ON contacts;
DROP FUNCTION IF EXISTS record_contact_stage_change();
DROP TABLE IF EXISTS contact_stage_history;
