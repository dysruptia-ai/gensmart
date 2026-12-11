-- Up Migration
-- web-78: el código de socio pasa a 10 caracteres al azar del alfabeto sin I, O, 0 ni 1 (PARTNER_CODE_ALPHABET
-- de @gensmart/shared), sin el nombre del socio. En producción solo hay socios de prueba (GENNER-3Y2,
-- PRUEBA-JVL…): se regenera el código de cada socio que no tenga el formato nuevo y luego se cambia el CHECK.
--
-- El azar sale de gen_random_uuid() (generador criptográfico de PostgreSQL): de cada UUID se usan los bytes
-- 0–5 y 10–13 (los de versión y variante, 6 y 8, no son al azar). 256 es múltiplo de 32: sin sesgo.
--
-- No se toca el historial: partner_clicks y partner_commissions guardan partner_id (no el código), y
-- organizations.signup_ref_code guarda el código tal cual llegó al registrarse (historial que muestra Admin).
ALTER TABLE partners DROP CONSTRAINT IF EXISTS partners_code_check;

DO $$
DECLARE
  r RECORD;
  new_code TEXT;
  b BYTEA;
  i INT;
  alphabet CONSTANT TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
BEGIN
  FOR r IN SELECT id FROM partners WHERE code !~ '^[A-HJ-NP-Z2-9]{10}$' ORDER BY created_at, id LOOP
    LOOP
      b := uuid_send(gen_random_uuid());
      new_code := '';
      FOREACH i IN ARRAY ARRAY[0, 1, 2, 3, 4, 5, 10, 11, 12, 13] LOOP
        new_code := new_code || substr(alphabet, (get_byte(b, i) % 32) + 1, 1);
      END LOOP;
      EXIT WHEN NOT EXISTS (SELECT 1 FROM partners WHERE code = new_code);
    END LOOP;
    UPDATE partners SET code = new_code, updated_at = NOW() WHERE id = r.id;
  END LOOP;
END $$;

ALTER TABLE partners ADD CONSTRAINT partners_code_check CHECK (code ~ '^[A-HJ-NP-Z2-9]{10}$');

-- Down Migration
-- Los códigos viejos no se pueden recuperar: se vuelve al CHECK anterior sin validar las filas existentes.
ALTER TABLE partners DROP CONSTRAINT IF EXISTS partners_code_check;
ALTER TABLE partners ADD CONSTRAINT partners_code_check CHECK (code ~ '^[A-Z]{2,12}-[A-HJ-NP-Z2-9]{3,4}$') NOT VALID;
