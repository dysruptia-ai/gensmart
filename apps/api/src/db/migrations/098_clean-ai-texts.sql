-- Up Migration
-- web-76: textos de la IA guardados con restos técnicos que la app pintaba tal cual.
-- - Pedidos de ayuda sin team_summary: se guardaba "Customer message: <texto>" (evento y notificación).
-- - Contactos con ai_service = 'unknown' (la IA no detectó servicio): pasa a NULL y se muestra "—".
-- - Avisos de lead con puntaje alto anteriores a web-72 con "Servicio: unknown".
-- Solo datos. Repetible sin efectos: lo ya limpio deja de cumplir las condiciones.

UPDATE conversation_events
   SET data = jsonb_set(data, '{teamSummary}', to_jsonb(regexp_replace(data->>'teamSummary', '^\s*customer message\s*:\s*', '', 'i')))
 WHERE type = 'handoff_requested'
   AND data->>'teamSummary' ~* '^\s*customer message\s*:';

UPDATE notifications
   SET message = regexp_replace(message, '^\s*customer message\s*:\s*', '', 'i')
 WHERE message ~* '^\s*customer message\s*:';

UPDATE notifications
   SET data = jsonb_set(data, '{summary}', to_jsonb(regexp_replace(data->>'summary', '^\s*customer message\s*:\s*', '', 'i')))
 WHERE data->>'summary' ~* '^\s*customer message\s*:';

UPDATE notifications
   SET message = regexp_replace(message, 'Servicio: unknown', 'Servicio: sin identificar', 'i')
 WHERE message ~* 'Servicio: unknown';

UPDATE contacts
   SET ai_service = NULL
 WHERE lower(btrim(ai_service)) IN ('unknown', 'desconocido', 'n/a', 'none', 'null', '');

-- Down Migration
-- Limpieza de datos sin vuelta atrás (los valores quitados no aportaban información).
SELECT 1;
