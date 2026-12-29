/**
 * web-65: Admin › Socios. Montado en routes/admin.ts (`/api/admin/partners`, ya con requireAuth +
 * requireSuperAdmin).
 * - GET    /                         lista (filtros status, tier, q)
 * - GET    /counts                   solicitudes nuevas y alertas (contador del menú)
 * - GET    /payouts                  corte de pagos
 * - GET    /payouts.csv              corte en CSV
 * - GET    /directory                fichas del directorio (todas)
 * - POST   /directory                crear ficha
 * - GET    /directory/:profileId     una ficha
 * - PUT    /directory/:profileId     editar ficha
 * - DELETE /directory/:profileId     borrar ficha
 * - POST   /directory/:profileId/logo/:lang   subir logo (multipart `logo`)
 * - DELETE /directory/:profileId/logo/:lang   quitar logo
 * - GET    /:id                      ficha del socio
 * - POST   /:id/status               aprobar / rechazar / suspender / reactivar
 * - PUT    /:id/terms                nivel y condiciones propias
 * - POST   /:id/commissions/:commissionId/void   anular con motivo
 * - POST   /:id/adjustments          ajuste manual
 * - POST   /:id/refund-alerts/:alertId/review    marcar "Revisado"
 * - POST   /:id/payouts              registrar pago (web-86: exige documento aprobado y método de pago)
 * - web-86: GET  /:id/payout-setup                         documento, método enmascarado, historial
 *           POST /:id/payout-method/reveal                  "Ver datos de pago" (registrado)
 *           POST /:id/documents/:documentId/download        URL firmada de 5 minutos (registrada)
 *           POST /:id/documents/:documentId/review          aprobar / rechazar con motivo
 */
import { Router, Request, Response, NextFunction } from 'express';
import fs from 'fs';
import multer from 'multer';
import { keepContext } from '../middleware/rlsContext';
import path from 'path';
import { randomUUID } from 'crypto';
import { sendEmail } from '../config/email';
import { partnerApprovedEmail, partnerDocumentEmail, partnerPayoutEmail, partnerRejectedEmail } from '../emails';
import { rateLimiter } from '../middleware/rateLimiter';
import {
  documentDownloadUrl,
  getAdminPayoutSetup,
  revealPayoutMethod,
  reviewPartnerDocument,
  type DocumentReviewMailer,
} from '../services/partner-payout-setup.service';
import { webUrl } from '../emails/links';
import { partnerInvitePath } from '@gensmart/shared';
import { emailLocale } from '../emails/parts';
import { AppError } from '../middleware/errorHandler';
import { requireUuidParam } from '../middleware/uuidParam';
import {
  addAdjustment,
  getPartnerDetail,
  listPartners,
  partnerAdminCounts,
  payoutCut,
  payoutCutCsv,
  registerPayout,
  reviewRefundAlert,
  setPartnerStatus,
  setPartnerTerms,
  voidCommission,
  type PayoutMailer,
  type StatusMailer,
} from '../services/partner-admin.service';
import {
  LOGO_EXTENSIONS,
  LOGO_MAX_BYTES,
  LOGO_MIME_TO_EXT,
  LOGO_PREFIX,
  clearDirectoryCache,
  createDirectoryProfile,
  deleteDirectoryProfile,
  getDirectoryProfile,
  listDirectoryProfiles,
  removeDirectoryLogo,
  setDirectoryLogo,
  updateDirectoryProfile,
} from '../services/partner-directory.service';

const router = Router();

const uploadsAvatarsDir = path.join(process.cwd(), 'uploads', 'avatars');
const apiBase = (): string => process.env['API_BASE_URL'] ?? 'http://localhost:4000';

/** Monto para un correo: `US$59,25` / `$59.25`, como Facturación. */
function formatUsdForEmail(amount: number, lang: 'es' | 'en'): string {
  return new Intl.NumberFormat(emailLocale(lang), { style: 'currency', currency: 'USD', minimumFractionDigits: 2 }).format(amount);
}

function formatDateForEmail(isoDate: string, lang: 'es' | 'en'): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Intl.DateTimeFormat(emailLocale(lang), { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(y!, m! - 1, d!)));
}

const statusMailer: StatusMailer = {
  approved: async (to, code) => {
    const mail = partnerApprovedEmail({ name: to.name, code, link: webUrl(partnerInvitePath(code, to.language)) }, to.language);
    await sendEmail({ to: to.email, subject: mail.subject, html: mail.html, text: mail.text });
  },
  rejected: async (to, reason) => {
    const mail = partnerRejectedEmail({ name: to.name, reason }, to.language);
    await sendEmail({ to: to.email, subject: mail.subject, html: mail.html, text: mail.text });
  },
};

const payoutMailer: PayoutMailer = {
  paid: async (to, payout) => {
    const mail = partnerPayoutEmail(
      {
        name: to.name,
        amount: formatUsdForEmail(payout.amountUsd, to.language),
        date: formatDateForEmail(payout.paidAt, to.language),
        reference: payout.reference,
        method: payout.method,
      },
      to.language
    );
    await sendEmail({ to: to.email, subject: mail.subject, html: mail.html, text: mail.text });
  },
};

const documentMailer: DocumentReviewMailer = {
  reviewed: async (to, review) => {
    const mail = partnerDocumentEmail({ name: to.name, ...review }, to.language);
    await sendEmail({ to: to.email, subject: mail.subject, html: mail.html, text: mail.text });
  },
};

const byAdmin = (req: Request): string | null => req.user?.userId ?? null;
/** web-86: ver datos completos y descargar PDF: pocas veces por hora y por superadmin; cada una queda registrada. */
const revealLimiter = rateLimiter({ windowSeconds: 60 * 60, maxRequests: 30, keyPrefix: 'admin-partner-reveal', keyFn: byAdmin, logLabel: 'admin payout reveal' });
const downloadLimiter = rateLimiter({ windowSeconds: 60 * 60, maxRequests: 60, keyPrefix: 'admin-partner-doc', keyFn: byAdmin, logLabel: 'admin partner document' });
const reviewLimiter = rateLimiter({ windowSeconds: 60 * 60, maxRequests: 120, keyPrefix: 'admin-partner-review', keyFn: byAdmin });
const setupReadLimiter = rateLimiter({ windowSeconds: 10 * 60, maxRequests: 300, keyPrefix: 'admin-partner-setup', keyFn: byAdmin });

type Handler = (req: Request, res: Response) => Promise<void>;
const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction): void => {
  fn(req, res).catch(next);
};

// ── Lista, contador y corte (antes de /:id) ──────────────────────────────────

router.get('/', wrap(async (req, res) => {
  res.json({ partners: await listPartners(req.query) });
}));

router.get('/counts', wrap(async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await partnerAdminCounts());
}));

router.get('/payouts', wrap(async (_req, res) => {
  res.json(await payoutCut());
}));

router.get('/payouts.csv', wrap(async (_req, res) => {
  const csv = await payoutCutCsv();
  const day = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="gensmart-partner-payouts-${day}.csv"`);
  res.send(csv);
}));

// ── Directorio ───────────────────────────────────────────────────────────────

router.use('/directory/:profileId', requireUuidParam('profileId', 'Directory profile not found'));

router.get('/directory', wrap(async (_req, res) => {
  res.json({ profiles: await listDirectoryProfiles() });
}));

router.post('/directory', wrap(async (req, res) => {
  res.status(201).json({ profile: await createDirectoryProfile(req.body) });
}));

router.get('/directory/:profileId', wrap(async (req, res) => {
  res.json({ profile: await getDirectoryProfile(String(req.params['profileId'])) });
}));

router.put('/directory/:profileId', wrap(async (req, res) => {
  res.json({ profile: await updateDirectoryProfile(String(req.params['profileId']), req.body) });
}));

router.delete('/directory/:profileId', wrap(async (req, res) => {
  await deleteDirectoryProfile(String(req.params['profileId']), uploadsAvatarsDir, apiBase());
  res.status(204).end();
}));

const uploadLogo = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      if (!fs.existsSync(uploadsAvatarsDir)) fs.mkdirSync(uploadsAvatarsDir, { recursive: true });
      cb(null, uploadsAvatarsDir);
    },
    // La extensión sale del tipo validado, nunca del nombre del archivo
    filename: (_req, file, cb) => cb(null, `${LOGO_PREFIX}${randomUUID()}.${LOGO_MIME_TO_EXT[file.mimetype] ?? 'bin'}`),
  }),
  limits: { fileSize: LOGO_MAX_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!LOGO_MIME_TO_EXT[file.mimetype] || !LOGO_EXTENSIONS.has(ext)) {
      cb(new AppError(400, 'Only PNG, JPEG or WebP images are allowed', 'INVALID_IMAGE_TYPE'));
      return;
    }
    cb(null, true);
  },
});

function parseLang(raw: unknown): 'es' | 'en' {
  if (raw !== 'es' && raw !== 'en') throw new AppError(404, 'Not found', 'NOT_FOUND');
  return raw;
}

router.post(
  '/directory/:profileId/logo/:lang',
  (req: Request, _res: Response, next: NextFunction) => {
    try {
      parseLang(req.params['lang']);
      next();
    } catch (err) {
      next(err);
    }
  },
  (req: Request, res: Response, next: NextFunction) => {
    keepContext(uploadLogo.single('logo'))(req, res, (err?: unknown) => {
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        next(new AppError(413, 'The logo must be 1 MB or less', 'FILE_TOO_LARGE'));
        return;
      }
      next(err);
    });
  },
  wrap(async (req, res) => {
    const file = req.file;
    if (!file) throw new AppError(400, 'No file uploaded', 'MISSING_FILE');
    const profile = await setDirectoryLogo(
      String(req.params['profileId']),
      parseLang(req.params['lang']),
      file,
      uploadsAvatarsDir,
      apiBase()
    );
    res.json({ profile });
  })
);

router.delete('/directory/:profileId/logo/:lang', wrap(async (req, res) => {
  res.json({ profile: await removeDirectoryLogo(String(req.params['profileId']), parseLang(req.params['lang']), uploadsAvatarsDir, apiBase()) });
}));

// ── Ficha del socio ──────────────────────────────────────────────────────────

router.use('/:id', requireUuidParam('id', 'Partner not found'));

router.get('/:id', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ partner: await getPartnerDetail(String(req.params['id'])) });
}));

router.post('/:id/status', wrap(async (req, res) => {
  const result = await setPartnerStatus(String(req.params['id']), req.body, statusMailer);
  // Suspender o rechazar despublica su ficha; aprobar puede volver a mostrarla
  await clearDirectoryCache();
  res.json(result);
}));

router.put('/:id/terms', wrap(async (req, res) => {
  await setPartnerTerms(String(req.params['id']), req.body);
  res.status(204).end();
}));

router.post('/:id/commissions/:commissionId/void', requireUuidParam('commissionId', 'Commission not found'), wrap(async (req, res) => {
  await voidCommission(String(req.params['id']), String(req.params['commissionId']), req.body, req.user!.userId);
  res.status(204).end();
}));

router.post('/:id/adjustments', wrap(async (req, res) => {
  res.status(201).json(await addAdjustment(String(req.params['id']), req.body, req.user!.userId));
}));

router.post('/:id/refund-alerts/:alertId/review', requireUuidParam('alertId', 'Alert not found'), wrap(async (req, res) => {
  await reviewRefundAlert(String(req.params['id']), String(req.params['alertId']), req.user!.userId);
  res.status(204).end();
}));

router.get('/:id/payout-setup', setupReadLimiter, wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await getAdminPayoutSetup(String(req.params['id'])));
}));

router.post('/:id/payout-method/reveal', revealLimiter, wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await revealPayoutMethod(String(req.params['id']), req.user!.userId));
}));

router.post('/:id/documents/:documentId/download', requireUuidParam('documentId', 'Document not found'), downloadLimiter, wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await documentDownloadUrl(String(req.params['id']), String(req.params['documentId']), req.user!.userId));
}));

router.post('/:id/documents/:documentId/review', requireUuidParam('documentId', 'Document not found'), reviewLimiter, wrap(async (req, res) => {
  res.json({ document: await reviewPartnerDocument(String(req.params['id']), String(req.params['documentId']), req.body, req.user!.userId, documentMailer) });
}));

router.post('/:id/payouts', wrap(async (req, res) => {
  res.status(201).json(await registerPayout(String(req.params['id']), req.body, req.user!.userId, payoutMailer));
}));

export default router;
