-- Up Migration
-- web-101: herramientas de consulta que usó cada intento del seguimiento proactivo. Solo los nombres, nunca
-- los argumentos ni los resultados. Aditiva: los intentos anteriores quedan con la lista vacía.
ALTER TABLE agent_followups ADD COLUMN IF NOT EXISTS tools_used TEXT[] NOT NULL DEFAULT '{}';

-- Down Migration
ALTER TABLE agent_followups DROP COLUMN IF EXISTS tools_used;
