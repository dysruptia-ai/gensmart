-- Up Migration
-- web-80 (decisión de Genner y Nilson, 11 dic. 2026): Claude Haiku 5.5 es el modelo de GenSmart.
-- Quedan permitidos claude-haiku-5-5, gpt-4o-mini, z-ai/glm-4.6 y deepseek/deepseek-v3.2 (la misma lista en
-- todos los planes y con clave propia). Todo agente, versión publicada o plantilla con otro modelo
-- (Sonnet 5, Sonnet 4, Haiku 4.5, GPT-4o…) pasa a anthropic / claude-haiku-5-5.
-- Las plantillas pasan TODAS a Haiku 5.5 (también las que proponían gpt-4o-mini).
-- No toca updated_at: el agente no debe aparecer como "sin publicar" por esta corrección.
-- Idempotente: una segunda pasada no encuentra filas que cambiar.
UPDATE agents
   SET llm_provider = 'anthropic', llm_model = 'claude-haiku-5-5'
 WHERE llm_model NOT IN ('claude-haiku-5-5', 'gpt-4o-mini', 'z-ai/glm-4.6', 'deepseek/deepseek-v3.2');

UPDATE agent_versions
   SET llm_provider = 'anthropic', llm_model = 'claude-haiku-5-5'
 WHERE llm_model NOT IN ('claude-haiku-5-5', 'gpt-4o-mini', 'z-ai/glm-4.6', 'deepseek/deepseek-v3.2');

UPDATE agent_templates
   SET default_llm_provider = 'anthropic', default_llm_model = 'claude-haiku-5-5'
 WHERE default_llm_model IS DISTINCT FROM 'claude-haiku-5-5'
    OR default_llm_provider IS DISTINCT FROM 'anthropic';

-- Down Migration
-- Sin vuelta atrás: no se guardó el modelo anterior de cada fila y los modelos quitados no se vuelven a ofrecer.
SELECT 1;
