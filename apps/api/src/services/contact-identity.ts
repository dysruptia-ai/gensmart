/**
 * Datos de identidad del contacto (web-76): nombre, correo y teléfono que el agente ya conoce y que deben
 * pasar a las columnas `contacts.name/email/phone`. Solo se llenan si están vacías: lo que el equipo
 * escribió a mano nunca se pisa. Los valores vienen del cliente (o del modelo), así que se validan.
 */
import { query } from '../config/database';

/** Claves de variable que guardan el nombre (en este orden de preferencia). */
export const NAME_VARIABLE_KEYS = ['name', 'nombre', 'full_name', 'nombre_completo', 'customer_name'] as const;
export const EMAIL_VARIABLE_KEYS = ['email', 'correo', 'e-mail', 'email_address', 'correo_electronico'] as const;
export const PHONE_VARIABLE_KEYS = ['phone', 'telefono', 'teléfono', 'celular', 'whatsapp', 'phone_number', 'mobile'] as const;

const CUSTOMER_NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M}'’.\- ]*$/u;

/**
 * The name comes from the customer, so it ends up inside the system prompt: accept only a
 * short, plain name (letters, marks, apostrophes, dots, hyphens, single spaces).
 * La migración 097 replica esta regla en SQL: si cambia aquí, cambia allá.
 */
export function sanitizeCustomerName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // Collapse literal spaces only: a line break or tab inside the name must fail the pattern.
  const name = raw.trim().replace(/ {2,}/g, ' ');
  if (!name || name.length > 40) return null;
  if (name.split(' ').length > 4) return null;
  return CUSTOMER_NAME_PATTERN.test(name) ? name : null;
}

const EMAIL_PATTERN = /^[^\s@<>"',;:()[\]\\]+@[^\s@<>"',;:()[\]\\]+\.[A-Za-z]{2,}$/;

/** Correo simple y sin espacios; se guarda en minúsculas. */
export function sanitizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const email = raw.trim().toLowerCase();
  if (!email || email.length > 254) return null;
  return EMAIL_PATTERN.test(email) ? email : null;
}

/** Teléfono: solo dígitos, espacios, guiones, puntos, paréntesis y un `+` inicial; de 7 a 15 dígitos. */
export function sanitizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const value = String(raw).trim();
  if (!value || value.length > 30) return null;
  if (!/^\+?[\d\s\-.()]+$/.test(value)) return null;
  const digits = value.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  return value.startsWith('+') ? `+${digits}` : digits;
}

export interface ContactIdentity {
  name: string | null;
  email: string | null;
  phone: string | null;
}

function pick(
  vars: Record<string, unknown>,
  keys: readonly string[],
  sanitize: (raw: unknown) => string | null
): string | null {
  const byKey = new Map<string, unknown>();
  for (const [key, value] of Object.entries(vars)) {
    const k = key.trim().toLowerCase();
    if (!byKey.has(k)) byKey.set(k, value);
  }
  for (const key of keys) {
    const clean = sanitize(byKey.get(key));
    if (clean) return clean;
  }
  return null;
}

/** Nombre, correo y teléfono válidos que haya entre las variables extraídas. */
export function identityFromVariables(vars: Record<string, unknown> | null | undefined): ContactIdentity {
  const v = vars ?? {};
  return {
    name: pick(v, NAME_VARIABLE_KEYS, sanitizeCustomerName),
    email: pick(v, EMAIL_VARIABLE_KEYS, sanitizeEmail),
    phone: pick(v, PHONE_VARIABLE_KEYS, sanitizePhone),
  };
}

/**
 * Llena nombre, correo y teléfono del contacto SOLO donde están vacíos (NULL o en blanco).
 * web-106: un nombre `@usuario` lo puso el perfil de Instagram: cuenta como vacío y cede ante el nombre real.
 * Devuelve cuántas filas cambió (0 o 1).
 */
export async function fillMissingContactIdentity(
  contactId: string,
  organizationId: string,
  identity: Partial<ContactIdentity>
): Promise<number> {
  const name = sanitizeCustomerName(identity.name);
  const email = sanitizeEmail(identity.email);
  const phone = sanitizePhone(identity.phone);
  if (!name && !email && !phone) return 0;
  const result = await query(
    `UPDATE contacts SET
       name  = CASE WHEN (NULLIF(BTRIM(name), '') IS NULL OR name LIKE '@%') AND $1::text IS NOT NULL THEN $1 ELSE name END,
       email = CASE WHEN NULLIF(BTRIM(email), '') IS NULL AND $2::text IS NOT NULL THEN $2 ELSE email END,
       phone = CASE WHEN NULLIF(BTRIM(phone), '') IS NULL AND $3::text IS NOT NULL THEN $3 ELSE phone END,
       updated_at = NOW()
     WHERE id = $4 AND organization_id = $5
       AND (((NULLIF(BTRIM(name), '') IS NULL OR name LIKE '@%') AND $1::text IS NOT NULL)
         OR (NULLIF(BTRIM(email), '') IS NULL AND $2::text IS NOT NULL)
         OR (NULLIF(BTRIM(phone), '') IS NULL AND $3::text IS NOT NULL))`,
    [name, email, phone, contactId, organizationId]
  );
  return result.rowCount ?? 0;
}

/** Igual que `fillMissingContactIdentity`, a partir de la conversación (la derivación no tiene el contacto a mano). */
export async function fillMissingContactIdentityForConversation(
  conversationId: string,
  organizationId: string,
  identity: Partial<ContactIdentity>
): Promise<number> {
  const res = await query<{ contact_id: string | null }>(
    'SELECT contact_id FROM conversations WHERE id = $1 AND organization_id = $2',
    [conversationId, organizationId]
  );
  const contactId = res.rows[0]?.contact_id;
  if (!contactId) return 0;
  return fillMissingContactIdentity(contactId, organizationId, identity);
}
