-- Up Migration
-- web-60 (decisión 6): una subcuenta usa el plan y el estado de su madre. Copia plan,
-- subscription_status e is_suspended de cada madre a sus subcuentas y deja trial_ends_at en NULL.
-- Solo toca filas que están en sub_accounts y que difieren: idempotente (otra corrida no cambia nada).
UPDATE organizations c
   SET plan = p.plan,
       subscription_status = p.subscription_status,
       is_suspended = p.is_suspended,
       trial_ends_at = NULL,
       updated_at = NOW()
  FROM sub_accounts sa
  JOIN organizations p ON p.id = sa.parent_organization_id
 WHERE c.id = sa.child_organization_id
   AND (c.plan IS DISTINCT FROM p.plan
        OR c.subscription_status IS DISTINCT FROM p.subscription_status
        OR c.is_suspended IS DISTINCT FROM p.is_suspended
        OR c.trial_ends_at IS NOT NULL);

-- Down Migration
-- No-op a propósito: los valores anteriores de las subcuentas (plan 'solo' propio) no se guardaron
-- y volver a ellos rompería la regla de web-60.
