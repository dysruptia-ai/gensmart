import type { Response } from 'express';

/** The refresh-token cookie, with the same options for login, refresh, OAuth and switching organization (web-58). */
export function setRefreshCookie(res: Response, token: string): void {
  const isProduction = process.env['NODE_ENV'] === 'production';
  res.cookie('refresh_token', token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? 'none' : 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
    ...(isProduction && { domain: '.gensmart.co' }),
  });
}
