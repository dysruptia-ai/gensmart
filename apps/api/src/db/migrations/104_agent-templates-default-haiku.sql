-- Up Migration
-- web-76c: las plantillas nuevas proponen Claude Haiku 5.5 (en todos los planes). Solo cambia el valor por
-- defecto de la columna: las plantillas que ya existen conservan su modelo.
ALTER TABLE agent_templates
  ALTER COLUMN default_llm_provider SET DEFAULT 'anthropic',
  ALTER COLUMN default_llm_model SET DEFAULT 'claude-haiku-5-5';

-- Down Migration
ALTER TABLE agent_templates
  ALTER COLUMN default_llm_provider SET DEFAULT 'openai',
  ALTER COLUMN default_llm_model SET DEFAULT 'gpt-4o-mini';
