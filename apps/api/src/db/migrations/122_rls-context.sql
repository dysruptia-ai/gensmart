-- Up Migration
-- web-111. Segunda capa de aislamiento entre organizaciones (etapa 1: observación).
--
-- Una sola regla para todas las tablas, con lo que `config/database.ts` pone en cada consulta:
--   app.rls_bypass = 'on'   contexto de sistema (Admin, tareas globales, búsqueda inicial de un webhook): todo.
--   app.current_org_id      la organización de la petición o del trabajo: solo lo suyo, al leer y al escribir.
--   ninguno de los dos      sin app.rls_mode = 'strict', todo (como hasta ahora); con strict, nada.
-- app.rls_mode no se define aquí: lo pone la API con RLS_MODE=strict (web-111b).
--
-- Las políticas anteriores comparaban con COALESCE(current_setting('app.current_org_id', true), …) y nadie
-- definía esa variable. Una variable local a la transacción vuelve a '' (no a NULL): con '' aquellas
-- políticas no devolvían nada, por eso el NULLIF. El código anterior funciona igual con estas políticas.

-- Mejor que la migración falle y se repita a que deje esperando a la API por un bloqueo
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION app_current_org() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.current_org_id', true), '')::uuid $$;

-- Se ve todo: contexto de sistema, o sin contexto mientras no sea estricto
CREATE FUNCTION app_rls_open() RETURNS boolean
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT COALESCE(current_setting('app.rls_bypass', true), '') = 'on'
           OR (COALESCE(current_setting('app.current_org_id', true), '') = ''
               AND COALESCE(current_setting('app.rls_mode', true), '') <> 'strict') $$;

CREATE FUNCTION app_org_visible(org uuid) RETURNS boolean
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT app_rls_open() OR COALESCE(org = app_current_org(), false) $$;

-- El nombre de quien hizo algo (nota, versión, cierre…), aunque ya no esté en la organización. Solo el
-- nombre: lo demás de esa persona sigue detrás de la política de users.
CREATE FUNCTION app_user_name(person uuid) RETURNS text
  LANGUAGE plpgsql STABLE
  AS $$
DECLARE
  previous text;
  result text;
BEGIN
  IF person IS NULL THEN RETURN NULL; END IF;
  previous := COALESCE(current_setting('app.rls_bypass', true), '');
  PERFORM set_config('app.rls_bypass', 'on', true);
  SELECT u.name INTO result FROM users u WHERE u.id = person;
  PERFORM set_config('app.rls_bypass', previous, true);
  RETURN result;
END $$;

-- Al leer, las políticas usan (SELECT app_…()) en vez de app_org_visible(columna): es la misma regla, pero
-- PostgreSQL la calcula una vez por consulta y no por fila. En las tablas que llegan a su organización por
-- otra, una subconsulta por la clave primaria (y no EXISTS, que para una sola conversación prefería leer
-- todas las de la organización).

-- 1. Tablas con organization_id
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    -- ya tenían RLS
    'agent_channel_health', 'agent_followups', 'agents', 'appointment_reminders', 'appointments', 'calendars',
    'coexistence_sync_payloads', 'contacts', 'conversation_ai_outputs', 'conversation_events', 'conversation_labels',
    'conversation_notes', 'conversation_reads', 'conversations', 'ga4_purchase_events', 'inbox_agent_assignees',
    'inbox_labels', 'inbox_member_settings', 'inbox_settings', 'inbox_views', 'notifications', 'quick_replies',
    'store_order_contacts', 'store_orders', 'training_cause_changes', 'training_cause_events', 'training_causes',
    'training_runs', 'whatsapp_templates',
    -- no tenían
    'account_deletion_requests', 'billing_events', 'contact_stage_history', 'data_export_requests', 'dropi_orders',
    'email_notification_logs', 'legal_notice_sends', 'media_send_logs', 'org_access_tokens', 'usage_logs',
    'user_organizations'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'org_isolation_' || t, t);
    EXECUTE format('CREATE POLICY %I ON %I
                      USING ((SELECT app_rls_open()) OR organization_id = (SELECT app_current_org()))
                      WITH CHECK (app_org_visible(organization_id))',
                   'org_isolation_' || t, t);
  END LOOP;

  -- 2. Tablas que son de un agente. La organización se busca en agents por su clave primaria; añadir la
  -- columna obligaría a mantenerla en cada inserción sin ganar nada.
  FOREACH t IN ARRAY ARRAY['knowledge_chunks', 'knowledge_files', 'agent_tools', 'agent_versions', 'mcp_deliveries'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'org_isolation_' || t, t);
    EXECUTE format('CREATE POLICY %1$I ON %2$I
                      USING ((SELECT app_rls_open()) OR (SELECT app_current_org()) = (SELECT a.organization_id FROM agents a WHERE a.id = %2$I.agent_id))
                      WITH CHECK ((SELECT app_rls_open()) OR (SELECT app_current_org()) = (SELECT a.organization_id FROM agents a WHERE a.id = %2$I.agent_id))',
                   'org_isolation_' || t, t);
  END LOOP;
END $$;

-- 3. Los mensajes son de su conversación
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_messages ON messages
  USING ((SELECT app_rls_open()) OR (SELECT app_current_org()) = (SELECT c.organization_id FROM conversations c WHERE c.id = messages.conversation_id))
  WITH CHECK ((SELECT app_rls_open()) OR (SELECT app_current_org()) = (SELECT c.organization_id FROM conversations c WHERE c.id = messages.conversation_id));

-- 4. Organizaciones, subcuentas y personas
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_organizations ON organizations
  USING ((SELECT app_rls_open()) OR id = (SELECT app_current_org())) WITH CHECK (app_org_visible(id));

ALTER TABLE sub_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE sub_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_sub_accounts ON sub_accounts
  USING ((SELECT app_rls_open()) OR (SELECT app_current_org()) IN (parent_organization_id, child_organization_id))
  WITH CHECK (app_org_visible(parent_organization_id));

-- El dueño y los administradores de la cuenta principal trabajan dentro de la subcuenta sin ser miembros:
-- desde ella se les puede leer (no cambiar).
CREATE POLICY org_isolation_user_organizations_parent ON user_organizations FOR SELECT
  USING (EXISTS (SELECT 1 FROM sub_accounts s
                  WHERE s.parent_organization_id = user_organizations.organization_id AND s.child_organization_id = (SELECT app_current_org())));

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_users ON users
  USING ((SELECT app_rls_open()) OR organization_id = (SELECT app_current_org())
         OR EXISTS (SELECT 1 FROM user_organizations uo WHERE uo.user_id = users.id AND uo.organization_id = (SELECT app_current_org())))
  WITH CHECK (app_org_visible(organization_id)
         OR EXISTS (SELECT 1 FROM user_organizations uo WHERE uo.user_id = users.id AND uo.organization_id = (SELECT app_current_org())));
CREATE POLICY org_isolation_users_parent ON users FOR SELECT
  USING (EXISTS (SELECT 1 FROM sub_accounts s JOIN user_organizations uo ON uo.organization_id = s.parent_organization_id
                  WHERE s.child_organization_id = app_current_org() AND uo.user_id = users.id));

-- Down Migration
-- Primero se devuelve el código anterior y después (si hace falta) esto: el código de web-111 usa app_user_name.
SET LOCAL lock_timeout = '5s';

DROP POLICY IF EXISTS org_isolation_users_parent ON users;
DROP POLICY IF EXISTS org_isolation_user_organizations_parent ON user_organizations;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'account_deletion_requests', 'billing_events', 'contact_stage_history', 'data_export_requests', 'dropi_orders',
    'email_notification_logs', 'legal_notice_sends', 'media_send_logs', 'org_access_tokens', 'usage_logs',
    'user_organizations', 'agent_tools', 'agent_versions', 'mcp_deliveries', 'messages', 'organizations',
    'sub_accounts', 'users'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'org_isolation_' || t, t);
    EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I DISABLE ROW LEVEL SECURITY', t);
  END LOOP;

  FOREACH t IN ARRAY ARRAY[
    'agent_channel_health', 'agent_followups', 'agents', 'appointment_reminders', 'appointments', 'calendars',
    'coexistence_sync_payloads', 'contacts', 'conversation_ai_outputs', 'conversation_events', 'conversation_labels',
    'conversation_notes', 'conversation_reads', 'conversations', 'ga4_purchase_events', 'inbox_agent_assignees',
    'inbox_labels', 'inbox_member_settings', 'inbox_settings', 'inbox_views', 'notifications', 'quick_replies',
    'store_order_contacts', 'store_orders', 'training_cause_changes', 'training_cause_events', 'training_causes',
    'training_runs', 'whatsapp_templates'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'org_isolation_' || t, t);
    EXECUTE format('CREATE POLICY %I ON %I USING (organization_id::text = COALESCE(NULLIF(current_setting(''app.current_org_id'', true), ''''), organization_id::text))',
                   'org_isolation_' || t, t);
  END LOOP;

  FOREACH t IN ARRAY ARRAY['knowledge_chunks', 'knowledge_files'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'org_isolation_' || t, t);
    EXECUTE format('CREATE POLICY %I ON %I USING (agent_id IN (SELECT id FROM agents WHERE organization_id::text = COALESCE(NULLIF(current_setting(''app.current_org_id'', true), ''''), organization_id::text)))',
                   'org_isolation_' || t, t);
  END LOOP;
END $$;

DROP FUNCTION app_user_name(uuid);
DROP FUNCTION app_org_visible(uuid);
DROP FUNCTION app_rls_open();
DROP FUNCTION app_current_org();
