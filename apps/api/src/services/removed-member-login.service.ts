import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { query } from '../config/database';

/** Días que se recuerda a una persona quitada de su última organización. */
export const REMOVED_MEMBER_RETENTION_DAYS = 90;

interface Queryable {
  query: (text: string, params?: unknown[]) => Promise<unknown>;
}

export function hashRemovedEmail(email: string): string {
  return crypto.createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
}

/** Se llama dentro de la transacción que borra al usuario por quedarse sin organizaciones. */
export async function rememberRemovedMember(db: Queryable, email: string, passwordHash: string): Promise<void> {
  await db.query(
    `INSERT INTO removed_member_logins (email_hash, password_hash, removed_at) VALUES ($1, $2, NOW())
     ON CONFLICT (email_hash) DO UPDATE SET password_hash = EXCLUDED.password_hash, removed_at = NOW()`,
    [hashRemovedEmail(email), passwordHash]
  );
}

/** Al volver a registrarse o ser invitada, la persona deja de estar "quitada". */
export async function forgetRemovedMember(db: Queryable, email: string): Promise<void> {
  await db.query('DELETE FROM removed_member_logins WHERE email_hash = $1', [hashRemovedEmail(email)]);
}

/**
 * true solo si el correo es de alguien quitado hace menos de 90 días Y la contraseña es la suya.
 * Con contraseña incorrecta devuelve false: quien llama responde lo mismo que a un correo desconocido.
 */
export async function isRemovedMemberLogin(email: string, password: string, dummyHash: string): Promise<boolean> {
  const result = await query<{ password_hash: string }>(
    `SELECT password_hash FROM removed_member_logins
     WHERE email_hash = $1 AND removed_at > NOW() - ($2 || ' days')::interval`,
    [hashRemovedEmail(email), String(REMOVED_MEMBER_RETENTION_DAYS)]
  );
  const row = result.rows[0];
  // Siempre un bcrypt, haya fila o no: el tiempo de respuesta no revela si el correo existió
  const match = await bcrypt.compare(password, row?.password_hash ?? dummyHash);
  return Boolean(row) && match;
}
