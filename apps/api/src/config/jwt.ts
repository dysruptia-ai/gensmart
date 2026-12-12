import jwt from 'jsonwebtoken';
import { env } from './env';

export interface AccessTokenPayload {
  userId: string;
  orgId: string;
  role: string;
  email: string;
  isSuperAdmin?: boolean;
  /** web-81b: session id (kept across refresh rotations), used to revoke the session on logout. */
  sid?: string;
}

export interface RefreshTokenPayload {
  userId: string;
  orgId: string;
  tokenId: string;
  /** web-81b: session id; absent in refresh tokens issued before web-81b. */
  sid?: string;
}

export interface TempTokenPayload {
  userId: string;
  purpose: '2fa';
  /** Set when the temporary token comes from an organization access link: the session targets that org. */
  orgId?: string;
}

export function generateAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, { expiresIn: '15m' });
}

export function generateRefreshToken(payload: RefreshTokenPayload): string {
  return jwt.sign(payload, env.JWT_REFRESH_SECRET, { expiresIn: '7d' });
}

export function generateTempToken(payload: TempTokenPayload): string {
  return jwt.sign(payload, env.JWT_TEMP_SECRET, { expiresIn: '5m' });
}

export function verifyAccessToken(token: string): AccessTokenPayload & { iat?: number } {
  const payload = jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessTokenPayload & { purpose?: unknown; iat?: number };
  // Defense in depth: temporary tokens (e.g. the 2FA step) are signed with their own secret, but must never act as a session.
  if (typeof payload === 'object' && payload !== null && 'purpose' in payload) {
    throw new Error('Invalid token purpose');
  }
  return payload;
}

export function verifyRefreshToken(token: string): RefreshTokenPayload {
  return jwt.verify(token, env.JWT_REFRESH_SECRET) as RefreshTokenPayload;
}

export function verifyTempToken(token: string): TempTokenPayload {
  const payload = jwt.verify(token, env.JWT_TEMP_SECRET) as TempTokenPayload;
  if (payload.purpose !== '2fa') {
    throw new Error('Invalid token purpose');
  }
  return payload;
}
