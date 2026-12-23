-- Up Migration
-- web-105. calendars.service_label: qué se agenda en ese calendario ("valoración"). Es el servicio de la cita
-- cuando el agente no lo envía.
-- calendars.location: la dirección o el enlace fijo de la videollamada, para el cliente.
ALTER TABLE calendars
  ADD COLUMN IF NOT EXISTS service_label VARCHAR(80) NULL,
  ADD COLUMN IF NOT EXISTS location VARCHAR(300) NULL;

-- Las citas que agendó el agente se llamaban "Appointment — Nombre" en cualquier idioma: en las organizaciones
-- en español pasan a "Cita — Nombre". Solo ese patrón exacto (raya larga, mayúscula y nombre).
UPDATE appointments a
   SET title = 'Cita — ' || substr(a.title, length('Appointment — ') + 1)
  FROM organizations o
 WHERE o.id = a.organization_id
   AND o.settings->>'language' = 'es'
   AND a.title ~ '^Appointment — \S';

-- Down Migration
-- Los títulos no se devuelven: no se puede distinguir "Cita — Nombre" migrado de uno escrito después.
ALTER TABLE calendars
  DROP COLUMN IF EXISTS location,
  DROP COLUMN IF EXISTS service_label;
