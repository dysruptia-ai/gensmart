-- Up Migration
-- web-71c: las organizaciones nacían con settings.language = 'en' (migración 002) y ninguna pantalla lo
-- cambia. Ese campo decide el idioma de Entrenamiento, de las plantillas sugeridas de WhatsApp y de los
-- avisos de demo. Solo datos: pasa a 'es' las organizaciones con 'en' o sin idioma cuyo dueño usa español.
--
-- - El dueño es el `owner` más antiguo de la organización (por membresía y, si empatan, por usuario).
-- - Dueño con idioma NULL o 'en': no se cambia nada (no se adivina).
-- - Se conserva el resto de settings (merge con ||).
-- - Repetible sin efectos: lo ya migrado tiene 'es' y deja de cumplir la condición.
-- - Se excluyen las organizaciones con un bloque de Entrenamiento SIN huella (anterior a web-54b) en algún
--   agente: ese bloque se compara con el texto esperado en el idioma de la organización, y al cambiar el
--   idioma pasaría a verse como "editado a mano". Los bloques con huella no dependen del idioma.
UPDATE organizations o
   SET settings = COALESCE(o.settings, '{}'::jsonb) || '{"language":"es"}'::jsonb
 WHERE COALESCE(o.settings->>'language', 'en') = 'en'
   AND (
     SELECT u.language
       FROM user_organizations uo
       JOIN users u ON u.id = uo.user_id
      WHERE uo.organization_id = o.id
        AND uo.role = 'owner'
      ORDER BY uo.created_at ASC, u.created_at ASC, u.id ASC
      LIMIT 1
   ) = 'es'
   AND NOT EXISTS (
     SELECT 1
       FROM agents a
      WHERE a.organization_id = o.id
        AND a.system_prompt LIKE '%<!-- gensmart:training -->%'
   );

-- Down Migration
-- Sin cambios: no se guardó qué organizaciones tenían 'en' o no tenían idioma antes, y volver todas a 'en'
-- rompería las que eligieron español después. El cambio es solo de datos y no altera el esquema.
SELECT 1;
