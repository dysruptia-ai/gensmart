import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken } from '../config/jwt';
import { isAccessTokenRevoked } from '../services/session-revocation';

export interface JwtPayload {
  userId: string;
  orgId: string;
  role: string;
  email: string;
  isSuperAdmin?: boolean;
  sid?: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: JwtPayload;
    }
  }
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;

  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({ error: { message: 'Unauthorized', code: 'UNAUTHORIZED' } });
    return;
  }

  const token = authHeader.substring(7);

  let payload: ReturnType<typeof verifyAccessToken>;
  try {
    payload = verifyAccessToken(token);
  } catch {
    res.status(401).json({ error: { message: 'Invalid or expired token', code: 'INVALID_TOKEN' } });
    return;
  }
  // web-81b: logout / refresh reuse / password reset revoke the token before it expires (fail-open on Redis)
  if (await isAccessTokenRevoked(payload)) {
    res.status(401).json({ error: { message: 'Invalid or expired token', code: 'INVALID_TOKEN' } });
    return;
  }
  req.user = payload;
  next();
}
