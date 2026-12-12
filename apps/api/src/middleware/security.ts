import type { Request, Response, NextFunction, RequestHandler } from 'express';
import cors from 'cors';
import helmet from 'helmet';

/** web-81: HSTS for one year on the API, with subdomains. No `preload` for now. */
export const HSTS_MAX_AGE_SECONDS = 31536000;

export function securityHeaders(): RequestHandler {
  return helmet({
    strictTransportSecurity: { maxAge: HSTS_MAX_AGE_SECONDS, includeSubDomains: true, preload: false },
  });
}

/**
 * CORS with credentials for the frontend origins only.
 * With a static `origin` list, the `cors` package still sends `Access-Control-Allow-Credentials: true`
 * to origins that are not on the list. An origin function that answers `false` makes `cors` skip every
 * header for those origins. `Vary: Origin` is set on every response so a cache never mixes the two.
 */
export function credentialedCors(allowedOrigins: readonly string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  const inner = cors({
    origin: (origin, cb) => cb(null, origin !== undefined && allowed.has(origin)),
    credentials: true,
  });
  return (req: Request, res: Response, next: NextFunction): void => {
    res.vary('Origin');
    inner(req, res, next);
  };
}

/** Responses that must never be stored by a browser or a proxy (auth, health, widget config). */
export function noStore(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store');
  next();
}
