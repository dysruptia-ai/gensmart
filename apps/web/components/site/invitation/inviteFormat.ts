/** web-79: validación del formulario de la invitación (sin React, con pruebas en lib/partner-invite.test.ts). */
import { registerSchema } from '@gensmart/shared';

export type Field = 'name' | 'email' | 'password' | 'terms';
export type FieldErrors = Partial<Record<Field, boolean>>;
export const FIELD_ORDER: readonly Field[] = ['name', 'email', 'password', 'terms'];

/** Mismo formato que la API (registerSchema): nombre, correo y contraseña; y los términos aceptados. */
export function validateInvite(v: { name: string; email: string; password: string; terms: boolean }): FieldErrors {
  const shape = registerSchema.shape;
  const e: FieldErrors = {};
  if (!shape.name.safeParse(v.name.trim()).success) e.name = true;
  if (!shape.email.safeParse(v.email.trim()).success) e.email = true;
  if (!shape.password.safeParse(v.password).success) e.password = true;
  if (!v.terms) e.terms = true;
  return e;
}
