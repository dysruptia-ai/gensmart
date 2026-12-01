-- Up Migration
-- web-50b: volver a una versión publica una versión nueva; esta columna dice de cuál se restauró.
-- Aditiva: columna NULL sin valor por defecto (ALTER inmediato en PG 16).
ALTER TABLE agent_versions ADD COLUMN IF NOT EXISTS restored_from_version INT NULL;

-- Down Migration
ALTER TABLE agent_versions DROP COLUMN IF EXISTS restored_from_version;
