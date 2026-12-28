/**
 * web-106: nombre de quien escribe por Instagram (User Profile API de mensajería de Meta).
 * `GET /{IGSID}?fields=name,username` con el token de la página. Meta: `name` puede venir vacío; exige que la
 * persona haya escrito antes (ya lo hizo) y falla si bloqueó al negocio.
 * Permisos: instagram_basic, instagram_manage_messages, pages_manage_metadata, pages_read_engagement, pages_show_list.
 *
 * Una consulta por contacto, es decir por IGSID (la marca queda 30 días en Redis, también si falló) y nunca lanza: sin nombre, el
 * contacto queda como antes. No se registran nombres ni el IGSID.
 */
import { query as dbQuery } from '../config/database';
import { redis } from '../config/redis';
import { sanitizeCustomerName } from './contact-identity';
import { META_BASE_URL } from './instagram.service';

const LOOKUP_TTL_SECONDS = 30 * 24 * 60 * 60;
const RETRY_TTL_SECONDS = 60 * 60;
const TIMEOUT_MS = 5000;

export const instagramProfileKey = (contactId: string): string => `ig-profile:${contactId}`;

/** El nombre (sin emojis ni letras decorativas) si es un nombre normal; si no, `@usuario`. */
export function contactNameFromProfile(profile: { name?: unknown; username?: unknown }): string | null {
  const raw = typeof profile.name === 'string' ? profile.name.normalize('NFKC').replace(/\p{Extended_Pictographic}|\p{So}|\p{Sk}|\u200d|\ufe0f/gu, ' ') : null;
  const name = sanitizeCustomerName(raw);
  if (name) return name;
  const username = typeof profile.username === 'string' ? profile.username.trim().replace(/^@/, '') : '';
  return /^[A-Za-z0-9._]{1,30}$/.test(username) ? `@${username}` : null;
}

export interface InstagramProfileInput {
  organizationId: string;
  contactId: string;
  igsid: string;
  pageToken: string;
}

export type InstagramProfileOutcome = 'saved' | 'has_name' | 'cached' | 'no_name' | 'failed';

export async function fillInstagramContactName(input: InstagramProfileInput): Promise<InstagramProfileOutcome> {
  const { organizationId, contactId, igsid, pageToken } = input;
  try {
    const current = await dbQuery<{ name: string | null }>('SELECT name FROM contacts WHERE id = $1 AND organization_id = $2', [
      contactId,
      organizationId,
    ]);
    if (!current.rows[0] || (current.rows[0].name ?? '').trim()) return 'has_name';

    const key = instagramProfileKey(contactId);
    if ((await redis.set(key, '1', 'EX', LOOKUP_TTL_SECONDS, 'NX')) !== 'OK') return 'cached';

    let res: Response;
    try {
      res = await fetch(`${META_BASE_URL}/${encodeURIComponent(igsid)}?fields=name,username`, {
        headers: { Authorization: `Bearer ${pageToken}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      // Red caída o sin respuesta: se vuelve a intentar con un mensaje posterior
      await redis.expire(key, RETRY_TTL_SECONDS);
      console.warn(`[instagram] Profile lookup error: ${(err as Error).name}`);
      return 'failed';
    }
    const body = (await res.json().catch(() => ({}))) as { name?: unknown; username?: unknown; error?: { code?: unknown } };
    if (!res.ok) {
      if (res.status >= 500 || res.status === 429) await redis.expire(key, RETRY_TTL_SECONDS);
      console.warn(`[instagram] Profile lookup failed: status=${res.status} code=${String(body.error?.code ?? '-')}`);
      return 'failed';
    }
    const name = contactNameFromProfile(body);
    if (!name) return 'no_name';
    const saved = await dbQuery(
      `UPDATE contacts SET name = $1, updated_at = NOW()
       WHERE id = $2 AND organization_id = $3 AND NULLIF(BTRIM(name), '') IS NULL`,
      [name, contactId, organizationId],
    );
    return (saved.rowCount ?? 0) > 0 ? 'saved' : 'has_name';
  } catch (err) {
    console.warn('[instagram] Could not fill the contact name:', (err as Error).message);
    return 'failed';
  }
}
