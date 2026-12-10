-- Up Migration
-- web-76: contactos "Sin nombre" aunque el análisis ya guardó el nombre en custom_variables.
-- Copia el nombre a contacts.name SOLO donde está vacío (NULL o en blanco); nunca pisa un nombre existente.
-- Idempotente: al correrla otra vez ya no hay filas vacías con nombre válido.
-- Validación equivalente a sanitizeCustomerName (services/contact-identity.ts):
--   recorta; junta espacios repetidos (solo espacios: un salto de línea o tab no pasa); 1 a 40 caracteres;
--   máximo 4 palabras; empieza por letra y solo lleva letras, apóstrofos (' ’), puntos, guiones y espacios.
-- Claves (sin importar mayúsculas), en este orden: name, nombre, full_name, nombre_completo, customer_name.
UPDATE contacts c
SET name = pick.clean_name, updated_at = NOW()
FROM (
  SELECT DISTINCT ON (c2.id) c2.id, v.clean_name
  FROM contacts c2
  CROSS JOIN LATERAL (
    SELECT regexp_replace(regexp_replace(e.value #>> '{}', '^\s+|\s+$', '', 'g'), ' {2,}', ' ', 'g') AS clean_name,
           array_position(ARRAY['name', 'nombre', 'full_name', 'nombre_completo', 'customer_name'], lower(e.key)) AS prio
    FROM jsonb_each(CASE WHEN jsonb_typeof(c2.custom_variables) = 'object' THEN c2.custom_variables ELSE '{}'::jsonb END) e
    WHERE jsonb_typeof(e.value) = 'string'
      AND lower(e.key) IN ('name', 'nombre', 'full_name', 'nombre_completo', 'customer_name')
  ) v
  WHERE NULLIF(BTRIM(c2.name), '') IS NULL
    AND char_length(v.clean_name) BETWEEN 1 AND 40
    AND array_length(string_to_array(v.clean_name, ' '), 1) <= 4
    AND v.clean_name ~ '^[[:alpha:]][[:alpha:]''’.\- ]*$'
  ORDER BY c2.id, v.prio
) pick
WHERE c.id = pick.id
  AND NULLIF(BTRIM(c.name), '') IS NULL;

-- Down Migration
-- Sin vuelta atrás: no se sabe qué nombres puso esta migración y cuáles el equipo después.
SELECT 1;
