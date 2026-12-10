-- Up Migration
-- web-77: quien fue quitado de su última organización pierde la fila de users, y al iniciar sesión
-- veía "El correo o la contraseña no coinciden". Guardamos, por 90 días, el hash del correo y el hash
-- de la contraseña de esa persona. Solo sirve para responder "ya no tienes acceso" cuando la
-- contraseña es correcta; con contraseña incorrecta la respuesta sigue siendo la genérica.
CREATE TABLE IF NOT EXISTS removed_member_logins (
  email_hash TEXT PRIMARY KEY,
  password_hash TEXT NOT NULL,
  removed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_removed_member_logins_removed_at ON removed_member_logins (removed_at);

-- Down Migration
DROP TABLE IF EXISTS removed_member_logins;
