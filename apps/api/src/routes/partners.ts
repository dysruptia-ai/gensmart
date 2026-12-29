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
 * - web-85 (socio aprobado; si no, 403): GET /me/clients, /me/clients.csv, /me/commissions,
 *   /me/commissions.csv, POST /me/support y POST /demo/:agentId/knowledge ("Actualizar conocimiento").
 *   /click no cuenta el clic propio: con un token de acceso o la cookie de sesión del mismo socio.
 * - web-86 (socio aprobado): GET /me/payout-setup, PUT /me/payout-method (cifrado) y
 *   POST /me/documents/:kind (`tax_form` | `invoice`, multipart `file`, PDF de hasta 5 MB, a S3 privado).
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
import { verifyAccessToken, verifyRefreshToken } from '../config/jwt';
import {
  getPartnerMovements,
  listPartnerClients,
  partnerClientsCsv,
  partnerMovementsCsv,
  refreshDemoKnowledge,
  sendPartnerSupport,
} from '../services/partner-panel.service';
import { enqueueDemoScrape } from './agents';
import multer from 'multer';
import { PARTNER_DOCUMENT_KINDS, PARTNER_DOCUMENT_MAX_BYTES, type PartnerDocumentKind } from '@gensmart/shared';
import { AppError } from '../middleware/errorHandler';
import {
  buildDocumentUploadedEmail,
  getPartnerPayoutSetup,
  savePartnerPayoutMethod,
  uploadPartnerDocument,
} from '../services/partner-payout-setup.service';
import { keepContext, systemContext } from '../middleware/rlsContext';

const router = Router();
// web-111: un socio ve sus clientes, que son otras organizaciones
router.use(systemContext('partners'));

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

/**
 * web-85: quién abre el enlace, si trae una sesión válida: el token de acceso (`Authorization`) o la cookie
 * de sesión (`refresh_token`, firma verificada; no se rota ni se consulta). null si no hay o no es válida.
 */
export function viewerUserId(req: Pick<Request, 'headers' | 'cookies'>): string | null {
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) {
    try {
      return verifyAccessToken(auth.slice(7)).userId;
    } catch {
      /* sigue con la cookie */
    }
  }
  const cookie = (req.cookies as Record<string, unknown> | undefined)?.['refresh_token'];
  if (typeof cookie === 'string' && cookie) {
    try {
      return verifyRefreshToken(cookie).userId;
    } catch {
      return null;
    }
  }
  return null;
}

router.post('/click', clickLimiter, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    await recordPartnerClick(req.body, {
      ip: req.ip,
      userAgent: req.get('user-agent'),
      secret: env.ENCRYPTION_KEY,
      viewerUserId: viewerUserId(req),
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

const supportLimiter = rateLimiter({
  windowSeconds: 60 * 60,
  maxRequests: 5,
  keyPrefix: 'partner-support',
  keyFn: (req) => req.user?.userId ?? null,
});

function sendCsv(res: Response, name: string, csv: string): void {
  const day = new Date().toISOString().slice(0, 10);
  res.set('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="gensmart-${name}-${day}.csv"`);
  res.send(csv);
}

router.get('/me/clients', requireAuth, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await listPartnerClients(req.user!.userId, req.query));
  } catch (err) {
    next(err);
  }
});

router.get('/me/clients.csv', requireAuth, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    sendCsv(res, 'partner-clients', await partnerClientsCsv(req.user!.userId, req.query));
  } catch (err) {
    next(err);
  }
});

router.get('/me/commissions', requireAuth, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await getPartnerMovements(req.user!.userId, req.query));
  } catch (err) {
    next(err);
  }
});

router.get('/me/commissions.csv', requireAuth, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    sendCsv(res, 'partner-commissions', await partnerMovementsCsv(req.user!.userId, req.query));
  } catch (err) {
    next(err);
  }
});

router.post('/me/support', requireAuth, supportLimiter, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    await sendPartnerSupport(req.user!.userId, req.body, (mail) =>
      sendEmail({ to: CONTACT_RECIPIENT, subject: mail.subject, html: wrapInternalHtml(mail.html), replyTo: mail.replyTo })
    );
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// ── web-86: pagos (documento fiscal y método de pago) ────────────────────────

const byUser = (req: Request): string | null => req.user?.userId ?? null;
const payoutReadLimiter = rateLimiter({ windowSeconds: 10 * 60, maxRequests: 120, keyPrefix: 'partner-payout-read', keyFn: byUser });
const payoutMethodLimiter = rateLimiter({ windowSeconds: 60 * 60, maxRequests: 10, keyPrefix: 'partner-payout-method', keyFn: byUser, logLabel: 'partner payout method' });
const documentLimiter = rateLimiter({ windowSeconds: 60 * 60, maxRequests: 10, keyPrefix: 'partner-document', keyFn: byUser, logLabel: 'partner document upload' });

/** En memoria (nunca al disco): el PDF va directo a S3. Un archivo, sin nombres de archivo nuestros a la vista. */
const uploadPdf = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: PARTNER_DOCUMENT_MAX_BYTES, files: 1, fields: 10, fieldSize: 1024 },
});

function parseDocumentKind(raw: unknown): PartnerDocumentKind {
  const kind = (PARTNER_DOCUMENT_KINDS as readonly string[]).find((k) => k === raw);
  if (!kind) throw new AppError(404, 'Not found', 'NOT_FOUND');
  return kind as PartnerDocumentKind;
}

router.get('/me/payout-setup', requireAuth, payoutReadLimiter, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await getPartnerPayoutSetup(req.user!.userId));
  } catch (err) {
    next(err);
  }
});

router.put('/me/payout-method', requireAuth, payoutMethodLimiter, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ method: await savePartnerPayoutMethod(req.user!.userId, req.body) });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/me/documents/:kind',
  requireAuth,
  documentLimiter,
  (req: Request, res: Response, next: NextFunction) => {
    try {
      parseDocumentKind(req.params['kind']);
    } catch (err) {
      next(err);
      return;
    }
    keepContext(uploadPdf.single('file'))(req, res, (err?: unknown) => {
      if (err instanceof multer.MulterError) {
        next(
          err.code === 'LIMIT_FILE_SIZE'
            ? new AppError(413, 'The file must be 5 MB or less', 'FILE_TOO_LARGE')
            : new AppError(400, 'Invalid upload', 'INVALID_UPLOAD')
        );
        return;
      }
      next(err);
    });
  },
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const kind = parseDocumentKind(req.params['kind']);
      const file = req.file ? { buffer: req.file.buffer, size: req.file.size } : undefined;
      const doc = await uploadPartnerDocument(req.user!.userId, kind, req.body, file, (notice) => {
        const mail = buildDocumentUploadedEmail(notice);
        return sendEmail({ to: CONTACT_RECIPIENT, subject: mail.subject, html: wrapInternalHtml(mail.html), replyTo: notice.partner.email });
      });
      res.status(201).json({ document: doc });
    } catch (err) {
      next(err);
    }
  }
);

router.post('/demo/:agentId/knowledge', requireAuth, validateUUID('agentId'), async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    res.json(await refreshDemoKnowledge(req.user!.userId, String(req.params['agentId']), enqueueDemoScrape));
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
