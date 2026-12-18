-- Up Migration
-- web-92: suspensión manual desde Admin. Solo aditiva.
-- - `is_suspended` sigue siendo la única compuerta de acceso.
-- - `suspended_by_admin_at` (no NULL = suspensión manual activa), el motivo interno y el superadmin.
-- - `suspended_before_admin`: lo que `is_suspended` valdría sin la suspensión manual (el estado de
--   facturación por debajo). Se fija al suspender y lo actualiza el trigger mientras dure; al quitar la
--   suspensión manual, `is_suspended` vuelve a ese valor (más la prueba vencida, ver admin-suspension.service.ts).
-- - Trigger `organizations_keep_admin_suspension`: mientras haya suspensión manual, ningún UPDATE que no la
--   quite puede poner `is_suspended = false` (webhooks de Stripe, Cambiar plan, socios, cuenta interna,
--   subcuentas…). Lo que ese UPDATE quería se guarda en `suspended_before_admin`.

ALTER TABLE organizations
  ADD COLUMN suspended_by_admin_at TIMESTAMPTZ NULL,
  ADD COLUMN suspended_by_admin_reason TEXT NULL,
  ADD COLUMN suspended_by_admin_user_id UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN suspended_before_admin BOOLEAN NULL;

CREATE INDEX idx_organizations_suspended_by_admin ON organizations (suspended_by_admin_at)
  WHERE suspended_by_admin_at IS NOT NULL;

CREATE FUNCTION organizations_keep_admin_suspension() RETURNS trigger AS $$
BEGIN
  -- Solo con la suspensión manual activa antes Y después (suspender y quitarla pasan sin tocar)
  IF OLD.suspended_by_admin_at IS NOT NULL AND NEW.suspended_by_admin_at IS NOT NULL THEN
    -- Un camino que reactiva (pago sano, Cambiar plan, socio, cuenta interna, madre reactivada)
    IF NEW.is_suspended IS DISTINCT FROM OLD.is_suspended THEN
      NEW.suspended_before_admin := NEW.is_suspended;
    END IF;
    -- Un camino que suspende por falta de pago sin cambiar is_suspended (ya era true): la cancelación
    -- de la suscripción y la salida del plan de socio ponen `canceled`
    IF NEW.subscription_status = 'canceled' AND OLD.subscription_status IS DISTINCT FROM 'canceled' THEN
      NEW.suspended_before_admin := true;
    END IF;
    NEW.is_suspended := true;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER organizations_keep_admin_suspension
  BEFORE UPDATE ON organizations
  FOR EACH ROW EXECUTE FUNCTION organizations_keep_admin_suspension();

-- Down Migration
DROP TRIGGER IF EXISTS organizations_keep_admin_suspension ON organizations;
DROP FUNCTION IF EXISTS organizations_keep_admin_suspension();
DROP INDEX IF EXISTS idx_organizations_suspended_by_admin;
ALTER TABLE organizations
  DROP COLUMN IF EXISTS suspended_before_admin,
  DROP COLUMN IF EXISTS suspended_by_admin_user_id,
  DROP COLUMN IF EXISTS suspended_by_admin_reason,
  DROP COLUMN IF EXISTS suspended_by_admin_at;
