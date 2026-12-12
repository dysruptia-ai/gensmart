-- Up Migration
-- web-81b (pentest B, vuln-0002): webConfig.voiceMessages / webConfig.imageVision en false en los agentes
-- cuyo plan no los incluye (mismas reglas que limitsForAgent en packages/shared):
--   voiceMessages: solo starter, pro y enterprise lo incluyen.
--   imageVision:   solo pro y enterprise lo incluyen.
--   El plan interno `partner` y un plan desconocido valen como solo. El agente de demo de un socio
--   (partner_demo_of) tiene las funciones de Pro: no se toca.
-- Solo cambia las claves que existen y están en algo distinto de false. Ningún canal lee estas claves
-- (deciden por el plan), así que no cambia el comportamiento. No toca updated_at. Idempotente.
UPDATE agents a
   SET web_config = a.web_config || '{"voiceMessages": false}'::jsonb
  FROM organizations o
 WHERE o.id = a.organization_id
   AND a.partner_demo_of IS NULL
   AND a.web_config ? 'voiceMessages'
   AND a.web_config->'voiceMessages' IS DISTINCT FROM 'false'::jsonb
   AND COALESCE(o.plan, 'solo') NOT IN ('starter', 'pro', 'enterprise');

UPDATE agents a
   SET web_config = a.web_config || '{"imageVision": false}'::jsonb
  FROM organizations o
 WHERE o.id = a.organization_id
   AND a.partner_demo_of IS NULL
   AND a.web_config ? 'imageVision'
   AND a.web_config->'imageVision' IS DISTINCT FROM 'false'::jsonb
   AND COALESCE(o.plan, 'solo') NOT IN ('pro', 'enterprise');

-- Down Migration
-- Sin vuelta atrás: los valores anteriores no tenían efecto y no se guardaron.
SELECT 1;
