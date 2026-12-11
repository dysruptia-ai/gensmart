/**
 * Programa de socios (web-64). El programa es del usuario: estas rutas NO pasan por
 * `requireActiveSubscription` (un miembro o una cuenta suspendida ve su panel, solo lectura).
 * - POST /click (público, límite por IP): siempre 204.
 * - GET  /me: solicitud y panel del usuario.
 * - POST /apply: pedir unirse (una vez).
 * - web-65: GET /directory?lang= (público, con caché): el directorio de socios.
 * - web-65: POST /demo/:agentId/reset: "Limpiar datos de la demo" (una vez al día).
 * - web-79: GET /invite/:code: quién invita en la página de invitación. La llama el servidor del
 *   sitio con `x-site-secret` (= REVALIDATE_SECRET); sin el secreto, con límite por IP. La misma respuesta
 *   para un código inexistente, inválido o de un socio no aprobado.
 */
import crypto from 'crypto';
import { Router, Request, Response, NextFunction } from 'express';
import { env } from '../config/env';
import { sendEmail } from '../config/email';
import { partnerAppliedEmail, wrapInternalHtml } from '../emails';
import { requireAuth } from '../middleware/auth';
import { rateLimiter } from '../middleware/rateLimiter';
import { CONTACT_RECIPIENT } from '../services/contact-sales.service';
import { applyToProgram, getPartnerMe, recordPartnerClick } from '../services/partner.service';
import { getPublicDirectory } from '../services/partner-directory.service';
import { getPartnerInvite } from '../services/partner-invite.service';
import { resetDemoData } from '../services/partner-demo.service';
import { validateUUID } from '../middleware/validateUUID';

const router = Router();

/** 30 clics por IP cada 10 minutos: de sobra para una persona, corta los barridos de códigos. */
export const PARTNER_CLICK_RATE_LIMIT = { windowSeconds: 10 * 60, maxRequests: 30 } as const;

const clickLimiter = rateLimiter({ ...PARTNER_CLICK_RATE_LIMIT, keyPrefix: 'partner-click' });
/** web-79: lecturas de la invitación sin el secreto del sitio: 60 por IP cada 10 minutos. */
export const PARTNER_INVITE_RATE_LIMIT = { windowSeconds: 10 * 60, maxRequests: 60 } as const;
const inviteLimiter = rateLimiter({ ...PARTNER_INVITE_RATE_LIMIT, keyPrefix: 'partner-invite' });

/** ¿La pide el servidor del sitio? Cabecera `x-site-secret` igual a REVALIDATE_SECRET (comparación en tiempo constante). */
export function isSiteServerRequest(header: string | undefined, secret: string | undefined = process.env['REVALIDATE_SECRET']): boolean {
  if (!secret || !header) return false;
  const a = crypto.createHash('sha256').update(header).digest();
  const b = crypto.createHash('sha256').update(secret).digest();
  return crypto.timingSafeEqual(a, b);
}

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

router.get(
  '/invite/:code',
  (req: Request, res: Response, next: NextFunction) => {
    // El sitio la pide en el servidor (todas sus visitas salen de la misma IP): sin límite con el secreto
    if (isSiteServerRequest(req.get('x-site-secret'))) return next();
    return inviteLimiter(req, res, next);
  },
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      res.set('Cache-Control', 'private, no-store');
      res.json(await getPartnerInvite(String(req.params['code']).slice(0, 64)));
    } catch (err) {
      next(err);
    }
  }
);

router.post('/demo/:agentId/reset', requireAuth, validateUUID('agentId'), async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    res.json(await resetDemoData(req.user!.userId, req.user!.orgId, String(req.params['agentId'])));
  } catch (err) {
    next(err);
  }
});

export default router;
