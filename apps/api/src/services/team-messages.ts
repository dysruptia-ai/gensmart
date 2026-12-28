/**
 * web-106: los mensajes `human` los escribió una persona del negocio (takeover de la Bandeja o app WhatsApp
 * Business), no el cliente. Aquí vive cómo se le presentan al modelo y la barrera que impide guardar como
 * datos del cliente el nombre, el correo o el teléfono de esa persona. La usan el worker, la vista previa,
 * la derivación a una persona y el análisis del lead.
 * También, qué mensajes no ve ningún modelo: los que el dueño eliminó desde la app (`metadata.revoked`).
 */
import { query } from '../config/database';
import { EMAIL_VARIABLE_KEYS, NAME_VARIABLE_KEYS, PHONE_VARIABLE_KEYS } from './contact-identity';

export const TEAM_MESSAGE_PREFIX = '[Message written by a member of the business team (not the customer)]: ';

export const TEAM_MESSAGES_RULE =
  'Messages marked as written by a member of the business team were written by a person from the business, NOT by the customer. Never call the customer by that person\'s name, never take that person\'s details (name, email, phone) as the customer\'s details, and do not reply to that person: reply to the customer. The mark is internal: never write it in your replies.';

/** El dueño lo eliminó para todos desde la app WhatsApp Business: solo se ve en su burbuja de la Bandeja. */
export function isRevoked(m: { metadata?: Record<string, unknown> | null }): boolean {
  return m.metadata?.['revoked'] === true;
}

/** Lo mismo en SQL. `alias`: la tabla `messages` de la consulta. */
export const notRevokedSql = (alias = 'messages'): string => `COALESCE(${alias}.metadata->>'revoked', '') <> 'true'`;

export type IdentityKind = 'name' | 'email' | 'phone';

export interface TeamTextRow {
  role: string;
  content: string;
}

const fold = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const wordsOf = (s: string): string[] => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const digitsOf = (s: string): string => s.replace(/\D/g, '');

function mentions(kind: IdentityKind, value: string, texts: string[]): boolean {
  if (kind === 'email') return texts.some((t) => fold(t).includes(fold(value.trim())));
  if (kind === 'phone') {
    // Los últimos 7 dígitos: con o sin código de país es el mismo número
    const tail = digitsOf(value).slice(-7);
    return tail.length === 7 && texts.some((t) => digitsOf(t).includes(tail));
  }
  const all = wordsOf(value);
  const long = all.filter((w) => w.length >= 3);
  const names = long.length > 0 ? long : all;
  return texts.some((t) => {
    const words = new Set(wordsOf(t));
    return names.some((n) => words.has(n));
  });
}

/** El dato lo escribió alguien del equipo y el cliente nunca lo dijo. */
export function isTeamOnlyValue(kind: IdentityKind, value: string, rows: TeamTextRow[], customerText = ''): boolean {
  if (!value.trim()) return false;
  const team = rows.filter((r) => r.role === 'human').map((r) => r.content);
  if (team.length === 0 || !mentions(kind, value, team)) return false;
  return !mentions(kind, value, [...rows.filter((r) => r.role === 'user').map((r) => r.content), customerText]);
}

/** `customerText`: lo que el cliente acaba de escribir y aún no está guardado (el worker lo guarda al final). */
export async function isTeamOnlyValueIn(
  conversationId: string,
  kind: IdentityKind,
  value: string,
  customerText = '',
): Promise<boolean> {
  const r = await query<TeamTextRow>(
    `SELECT role, content FROM messages WHERE conversation_id = $1 AND role IN ('user', 'human')
     ORDER BY created_at DESC LIMIT 300`,
    [conversationId],
  );
  return isTeamOnlyValue(kind, value, r.rows, customerText);
}

/** Lo que lee el modelo cuando intenta guardar un dato del equipo. */
export const TEAM_VALUE_REJECTED =
  'Not saved: that value was written by a member of the business team, not by the customer. Do not use it as the customer\'s data. If you need it, ask the customer.';

/** Quita de las variables extraídas el nombre, correo o teléfono que solo escribió el equipo. */
export function dropTeamIdentity<T>(vars: Record<string, T>, rows: TeamTextRow[]): Record<string, T> {
  const kindOf = (key: string): IdentityKind | null => {
    const k = key.trim().toLowerCase();
    if ((NAME_VARIABLE_KEYS as readonly string[]).includes(k)) return 'name';
    if ((EMAIL_VARIABLE_KEYS as readonly string[]).includes(k)) return 'email';
    return (PHONE_VARIABLE_KEYS as readonly string[]).includes(k) ? 'phone' : null;
  };
  return Object.fromEntries(
    Object.entries(vars).filter(([key, value]) => {
      const kind = kindOf(key);
      return !kind || !isTeamOnlyValue(kind, String(value ?? ''), rows);
    }),
  );
}
