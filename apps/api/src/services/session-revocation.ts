/**
 * web-81b: revocation of access tokens before they expire.
 *
 * An access token lives ACCESS_TOKEN_TTL_SECONDS and carries `sid` (the session id, kept across refresh
 * rotations). Two Redis markers, both with that same TTL (after it every affected token has expired):
 * - `auth:revoked:sid:<sid>`: one session (logout).
 * - `auth:revoked:user:<userId>` = unix seconds: every token of the user issued before that second
 *   (refresh reuse detected, password reset, password replaced when linking a social login).
 *
 * Redis down or slow: FAIL-OPEN. The check is on every authenticated request; refusing them all would take
 * the whole panel down, while a revoked token is still limited to its 15 minutes. The error is logged
 * (at most once a minute). Writes on revocation are best effort for the same reason.
 */
import type Redis from 'ioredis';

// Lazy: importing this module (every route imports requireAuth) must not open a Redis connection
let client: Redis | null = null;
async function getRedis(): Promise<Redis> {
  client ??= (await import('../config/redis')).redis;
  return client;
}

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const CHECK_TIMEOUT_MS = 250;
const LOG_EVERY_MS = 60_000;

export const revokedSidKey = (sid: string): string => `auth:revoked:sid:${sid}`;
export const revokedUserKey = (userId: string): string => `auth:revoked:user:${userId}`;

let lastLog = 0;
function logFailOpen(what: string, err: unknown): void {
  const now = Date.now();
  if (now - lastLog < LOG_EVERY_MS) return;
  lastLog = now;
  console.error(`[session-revocation] ${what} failed, allowing (fail-open):`, err instanceof Error ? err.message : err);
}

export async function revokeSession(sid: string | undefined | null): Promise<void> {
  if (!sid) return;
  try {
    await (await getRedis()).set(revokedSidKey(sid), '1', 'EX', ACCESS_TOKEN_TTL_SECONDS);
  } catch (err) {
    console.error('[session-revocation] could not revoke session:', err instanceof Error ? err.message : err);
  }
}

/** Every access token of the user issued before now stops working. */
export async function revokeAllUserSessions(userId: string): Promise<void> {
  try {
    await (await getRedis()).set(revokedUserKey(userId), String(Math.floor(Date.now() / 1000)), 'EX', ACCESS_TOKEN_TTL_SECONDS);
  } catch (err) {
    console.error('[session-revocation] could not revoke user sessions:', err instanceof Error ? err.message : err);
  }
}

/** Pure decision, exported for tests. `revokedAt` is the user marker in unix seconds. */
export function isRevoked(
  token: { iat?: number },
  sidRevoked: boolean,
  revokedAt: number | null
): boolean {
  if (sidRevoked) return true;
  // Tokens of the same second as the revocation are kept: a login right after a reset must work
  if (revokedAt !== null && typeof token.iat === 'number' && token.iat < revokedAt) return true;
  return false;
}

export async function isAccessTokenRevoked(token: { userId: string; sid?: string; iat?: number }): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const lookup = (await getRedis()).mget(token.sid ? revokedSidKey(token.sid) : revokedSidKey('-'), revokedUserKey(token.userId));
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), CHECK_TIMEOUT_MS);
    });
    const [sidValue, userValue] = await Promise.race([lookup, timeout]);
    const revokedAt = userValue ? Number(userValue) : null;
    return isRevoked(token, Boolean(token.sid && sidValue), Number.isFinite(revokedAt) ? revokedAt : null);
  } catch (err) {
    logFailOpen('revocation check', err);
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
