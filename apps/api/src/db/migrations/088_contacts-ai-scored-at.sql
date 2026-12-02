-- Up Migration
-- Hoy (web-55): cuándo se puntuó por última vez cada contacto, para "leads calientes nuevos" (puntaje 8 o
-- más, puntuados hoy en la zona de la organización). Aditiva: una columna opcional y un índice.
-- El scoring (ai-scoring.service) la llena cada vez que puntúa.
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS ai_scored_at TIMESTAMPTZ NULL;

-- Backfill: cada vez que un contacto llega a 8 o más, el worker de scoring crea una notificación
-- `high_score_lead` (una por usuario) con `data.contactId`. Para los contactos que hoy tienen 8 o más, la
-- más reciente es la de su último puntaje (el último puntaje fue >= 8, así que creó notificación).
-- Solo donde ai_scored_at es NULL; los demás quedan NULL hasta que se vuelvan a puntuar.
UPDATE contacts c
SET ai_scored_at = n.last_at
FROM (
  SELECT organization_id, data->>'contactId' AS contact_id, MAX(created_at) AS last_at
  FROM notifications
  WHERE type = 'high_score_lead' AND data ? 'contactId'
  GROUP BY organization_id, data->>'contactId'
) n
WHERE c.id::text = n.contact_id
  AND c.organization_id = n.organization_id
  AND c.ai_score >= 8
  AND c.ai_scored_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_contacts_org_scored_at
  ON contacts (organization_id, ai_scored_at) WHERE ai_scored_at IS NOT NULL;

-- Down Migration
DROP INDEX IF EXISTS idx_contacts_org_scored_at;
ALTER TABLE contacts DROP COLUMN IF EXISTS ai_scored_at;
