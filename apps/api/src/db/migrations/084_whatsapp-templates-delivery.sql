-- Up Migration
-- web-48: plantillas de WhatsApp (copia local de las de cada WABA) y estado de entrega de los mensajes
-- salientes. Aditiva: las columnas nuevas de messages no tienen valor por defecto (ALTER inmediato en PG 16)
-- y NULL = estado desconocido, que se trata como enviado.

CREATE TABLE IF NOT EXISTS whatsapp_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  waba_id TEXT NOT NULL,
  meta_template_id TEXT NULL,
  name TEXT NOT NULL,
  language TEXT NOT NULL,
  -- MARKETING | UTILITY | AUTHENTICATION
  category TEXT NULL,
  -- tal como lo da Meta: APPROVED, PENDING, REJECTED, PAUSED, DISABLED, IN_APPEAL, ARCHIVED, DELETED…
  status TEXT NOT NULL,
  -- NAMED | POSITIONAL
  parameter_format TEXT NOT NULL DEFAULT 'POSITIONAL',
  components JSONB NOT NULL DEFAULT '[]'::jsonb,
  body_text TEXT NOT NULL DEFAULT '',
  -- [{ name, example }] en orden de aparición; en positional, name = "1", "2"…
  params JSONB NOT NULL DEFAULT '[]'::jsonb,
  rejected_reason TEXT NULL,
  quality TEXT NULL,
  source TEXT NOT NULL DEFAULT 'meta' CHECK (source IN ('gensmart', 'meta')),
  created_by UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  last_synced_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT whatsapp_templates_waba_name_lang_unique UNIQUE (waba_id, name, language)
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_templates_org_waba_status
  ON whatsapp_templates (organization_id, waba_id, status);
CREATE INDEX IF NOT EXISTS idx_whatsapp_templates_meta_id
  ON whatsapp_templates (meta_template_id) WHERE meta_template_id IS NOT NULL;

ALTER TABLE whatsapp_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_whatsapp_templates ON whatsapp_templates
  USING (
    organization_id::text = COALESCE(current_setting('app.current_org_id', true), organization_id::text)
  );

ALTER TABLE messages ADD COLUMN IF NOT EXISTS external_id TEXT;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS delivery_status VARCHAR(16);
ALTER TABLE messages ADD COLUMN IF NOT EXISTS delivery_error JSONB;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS delivery_updated_at TIMESTAMPTZ;

-- En producción se crea antes con CONCURRENTLY (ver el reporte de web-48); aquí IF NOT EXISTS no hace nada.
CREATE INDEX IF NOT EXISTS idx_messages_external_id ON messages (external_id) WHERE external_id IS NOT NULL;

-- Down Migration
DROP INDEX IF EXISTS idx_messages_external_id;
ALTER TABLE messages DROP COLUMN IF EXISTS delivery_updated_at;
ALTER TABLE messages DROP COLUMN IF EXISTS delivery_error;
ALTER TABLE messages DROP COLUMN IF EXISTS delivery_status;
ALTER TABLE messages DROP COLUMN IF EXISTS external_id;
DROP TABLE IF EXISTS whatsapp_templates;
