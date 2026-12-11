-- Up Migration
-- web-78: las plantillas traen los tres datos de contacto (nombre, correo, teléfono), opcionales, en el
-- idioma de la plantilla. Idempotente: solo agrega el que falte. Un dato "ya está" si su mapsTo es ese
-- campo, o si no tiene mapsTo (o es 'none') y su nombre es uno de los que el servidor copia al contacto
-- (NAME/EMAIL/PHONE_FIELD_PATTERNS de @gensmart/shared), también sin el "de quién" (`patient_name`,
-- `telefono_cliente`: coveredContactField). Tampoco se agrega si el nombre ya lo usa otro dato.
-- Los agentes existentes NO se tocan (son configuraciones de los clientes).
WITH defaults AS (
  SELECT * FROM (VALUES
    ('name',  1, 'nombre',   'Nombre del cliente',             'name',  'Customer''s name',
      ARRAY['name','nombre','full_name','fullname','user_name','username','first_name','customer_name','nombre_completo','client_name','contact_name','persona','nombre_cliente']),
    ('email', 2, 'correo',   'Correo electrónico del cliente', 'email', 'Customer''s email address',
      ARRAY['email','correo','email_address','user_email','customer_email','correo_electronico','mail','e_mail','contact_email','client_email']),
    ('phone', 3, 'telefono', 'Número de teléfono del cliente', 'phone', 'Customer''s phone number',
      ARRAY['phone','telefono','whatsapp','mobile','phone_number','user_phone','celular','numero','customer_phone','tel','cell','numero_telefono','contact_phone','client_phone','movil'])
  ) AS d(field, ord, es_name, es_desc, en_name, en_desc, patterns)
),
additions AS (
  SELECT t.id,
         jsonb_agg(
           jsonb_build_object(
             'name', CASE WHEN t.language LIKE 'es%' THEN d.es_name ELSE d.en_name END,
             'type', 'string',
             'required', false,
             'description', CASE WHEN t.language LIKE 'es%' THEN d.es_desc ELSE d.en_desc END,
             'mapsTo', d.field
           ) ORDER BY d.ord
         ) AS extra
  FROM agent_templates t
  CROSS JOIN defaults d
  WHERE NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(t.variables) = 'array' THEN t.variables ELSE '[]'::jsonb END) v
    WHERE v->>'mapsTo' = d.field
       OR (COALESCE(v->>'mapsTo', 'none') = 'none' AND (
             lower(v->>'name') = ANY (d.patterns)
             -- `patient_name`, `guest_phone`, `telefono_cliente`… (contactVariableBaseName en @gensmart/shared)
             OR regexp_replace(regexp_replace(lower(v->>'name'), '^(customer|client|guest|patient|contact|user)_', ''),
                               '_(cliente|paciente|client|customer|contacto|contact)$', '') = ANY (d.patterns)))
       OR lower(v->>'name') = CASE WHEN t.language LIKE 'es%' THEN d.es_name ELSE d.en_name END
  )
  GROUP BY t.id
)
UPDATE agent_templates t
SET variables = (CASE WHEN jsonb_typeof(t.variables) = 'array' THEN t.variables ELSE '[]'::jsonb END) || a.extra
FROM additions a
WHERE a.id = t.id;

-- Down Migration
-- Sin vuelta atrás automática: no se puede distinguir lo agregado aquí de lo que la plantilla ya traía
-- (el seed vuelve a escribir las plantillas de todos modos).
SELECT 1;
