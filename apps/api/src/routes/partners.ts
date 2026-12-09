/**
 * Programa de socios (web-64). El programa es del usuario: estas rutas NO pasan por
 * `requireActiveSubscription` (un miembro o una cuenta suspendida ve su panel, solo lectura).
 * - POST /click (público, límite por IP): siempre 204.
 * - GET  /me: solicitud y panel del usuario.
 * - POST /apply: pedir unirse (una vez).
 * - web-65: GET /directory?lang= (público, con caché): el directorio de socios.
 * - web-65: POST /demo/:agentId/reset: "Limpiar datos de la demo" (una vez al día).
 */
import { Router, Request, Response, NextFunction } from 'express';
import { env } from '../config/env';
import { sendEmail } from '../config/email';
import { partnerAppliedEmail, wrapInternalHtml } from '../emails';
import { requireAuth } from '../middleware/auth';
import { rateLimiter } from '../middleware/rateLimiter';
import { CONTACT_RECIPIENT } from '../services/contact-sales.service';
import { applyToProgram, getPartnerMe, recordPartnerClick } from '../services/partner.service';
import { getPublicDirectory } from '../services/partner-directory.service';
import { resetDemoData } from '../services/partner-demo.service';
import { validateUUID } from '../middleware/validateUUID';

const router = Router();

/** 30 clics por IP cada 10 minutos: de sobra para una persona, corta los barridos de códigos. */
export const PARTNER_CLICK_RATE_LIMIT = { windowSeconds: 10 * 60, maxRequests: 30 } as const;

const clickLimiter = rateLimiter({ ...PARTNER_CLICK_RATE_LIMIT, keyPrefix: 'partner-click' });
const applyLimiter = rateLimiter({
  windowSeconds: 60 * 60,
  maxRequests: 5,
  keyPrefix: 'partner-apply',
  keyFn: (req) => req.user?.userId ?? null,
});

router.post('/click', clickLimiter, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    await recordPartnerClick(req.body, {
      ip: req.ip,
      userAgent: req.get('user-agent'),
      secret: env.ENCRYPTION_KEY,
    });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

router.get('/me', requireAuth, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await getPartnerMe(req.user!.userId));
  } catch (err) {
    next(err);
  }
});

router.post('/apply', requireAuth, applyLimiter, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const result = await applyToProgram(req.user!.userId, req.body, {
      sendInternal: (mail) => sendEmail({ to: CONTACT_RECIPIENT, subject: mail.subject, html: wrapInternalHtml(mail.html), replyTo: mail.replyTo }),
      sendConfirmation: async (to) => {
        const email = partnerAppliedEmail({ name: to.name }, to.language);
        await sendEmail({ to: to.email, subject: email.subject, html: email.html, text: email.text });
      },
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

router.get('/directory', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const lang = req.query['lang'] === 'en' ? 'en' : 'es';
    // El sitio lo lee en el servidor y revalida cada pocos minutos; un navegador también puede cachearlo
    res.set('Cache-Control', 'public, max-age=60, s-maxage=300');
    res.json({ partners: await getPublicDirectory(lang) });
  } catch (err) {
    next(err);
  }
});

router.post('/demo/:agentId/reset', requireAuth, validateUUID('agentId'), async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    res.json(await resetDemoData(req.user!.userId, req.user!.orgId, String(req.params['agentId'])));
  } catch (err) {
    next(err);
  }
});

export default router;
