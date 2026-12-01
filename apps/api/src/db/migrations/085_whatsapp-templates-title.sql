-- Up Migration
-- web-48c: el nombre legible que escribió la persona y el detalle del rechazo de Meta.
-- Aditiva: columnas NULL sin valor por defecto (ALTER inmediato en PG 16).
ALTER TABLE whatsapp_templates ADD COLUMN IF NOT EXISTS title TEXT NULL;
-- { reason, recommendation } tal como llega en el webhook (rejection_info) o en la sincronización
ALTER TABLE whatsapp_templates ADD COLUMN IF NOT EXISTS rejection_info JSONB NULL;

-- Down Migration
ALTER TABLE whatsapp_templates DROP COLUMN IF EXISTS rejection_info;
ALTER TABLE whatsapp_templates DROP COLUMN IF EXISTS title;
