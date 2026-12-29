/**
 * Newsletter del blog, rutas públicas (web-63). Sin sesión.
 * - POST /subscribe: límite por IP + Turnstile; responde siempre 202 { ok: true }.
 * - GET  /confirm?token=: { state: 'confirmed' | 'expired' | 'invalid' } para la página del sitio.
 * - GET  /unsubscribe?token=: para la página; POST /unsubscribe?token=: baja en un clic (RFC 8058).
 */
import { Router, Request, Response, NextFunction } from 'express';
import { env } from '../config/env';
import { rateLimiter } from '../middleware/rateLimiter';
import { verifyTurnstileToken } from '../services/turnstile.service';
import {
  NEWSLETTER_RATE_LIMIT,
  confirmSubscription,
  subscribe,
  unsubscribeByToken,
} from '../services/newsletter.service';
import { sendNewsletterConfirm } from '../services/newsletter-mail';
import { systemContext } from '../middleware/rlsContext';

const router = Router();
// web-111: lista de correo de la plataforma
router.use(systemContext('newsletter'));

const subscribeLimiter = rateLimiter({
  ...NEWSLETTER_RATE_LIMIT,
  keyPrefix: 'newsletter-subscribe',
  message: 'Too many attempts. Please try again in a few minutes.',
});

// Los enlaces con token no se adivinan, pero tampoco se prueban en masa
const tokenLimiter = rateLimiter({ windowSeconds: 60, maxRequests: 30, keyPrefix: 'newsletter-token' });

function tokenOf(req: Request): string {
  const t = req.query['token'];
  return typeof t === 'string' ? t : '';
}

router.post('/subscribe', subscribeLimiter, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const result = await subscribe(req.body, req.ip, {
      secret: env.ENCRYPTION_KEY,
      turnstileConfigured: Boolean(env.TURNSTILE_SECRET_KEY),
      verifyTurnstile: verifyTurnstileToken,
      sendConfirm: sendNewsletterConfirm,
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

router.get('/confirm', tokenLimiter, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    res.set('Cache-Control', 'no-store');
    const { state } = await confirmSubscription(tokenOf(req));
    res.json({ state });
  } catch (err) {
    next(err);
  }
});

async function handleUnsubscribe(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.set('Cache-Control', 'no-store');
    const { state } = await unsubscribeByToken(tokenOf(req));
    res.json({ state });
  } catch (err) {
    next(err);
  }
}

router.get('/unsubscribe', tokenLimiter, handleUnsubscribe);
// Gmail/Yahoo mandan `List-Unsubscribe=One-Click` como formulario; el cuerpo no hace falta
router.post('/unsubscribe', tokenLimiter, handleUnsubscribe);

export default router;
