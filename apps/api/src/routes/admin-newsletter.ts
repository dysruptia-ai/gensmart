/**
 * Admin › Newsletter (web-63). Se monta dentro de `routes/admin.ts`, detrás de requireAuth +
 * requireSuperAdmin. Suscriptores (estadísticas, lista, CSV, dar de baja) y campañas (borrador,
 * vista previa, prueba al super admin, destinatarios y envío por la cola).
 */
import { Router, Request, Response, NextFunction } from 'express';
import { env } from '../config/env';
import { sendEmail } from '../config/email';
import { AppError } from '../middleware/errorHandler';
import { requireUuidParam } from '../middleware/uuidParam';
import { NEWSLETTER_LANGS, type NewsletterLang } from '../services/newsletter.service';
import {
  adminUnsubscribe,
  campaignInputSchema,
  confirmedCounts,
  confirmedSubscribersCsv,
  createCampaign,
  deleteDraft,
  getCampaign,
  getCampaignRow,
  listCampaigns,
  listSubscribers,
  readyLanguages,
  renderCampaign,
  startSend,
  subscriberListSchema,
  subscriberStats,
  updateCampaign,
} from '../services/newsletter-campaigns.service';
import { newsletterFrom } from '../services/newsletter-mail';
import { enqueueCampaign } from '../workers/newsletter.worker';

const router = Router();
// Vista previa de una campaña sin guardar: los enlaces llevan `utm_campaign=00000000`
const NEW_CAMPAIGN_PREVIEW_ID = '00000000-0000-0000-0000-000000000000';

router.use('/subscribers/:id', requireUuidParam('id', 'Subscriber not found'));
router.use('/campaigns/:id', requireUuidParam('id', 'Campaign not found'));

type Handler = (req: Request, res: Response) => Promise<void>;
const h = (fn: Handler) => (req: Request, res: Response, next: NextFunction): void => {
  fn(req, res).catch(next);
};

function badRequest(message: string): AppError {
  return new AppError(400, message, 'VALIDATION_ERROR');
}

// ── Suscriptores ──

router.get('/stats', h(async (_req, res) => {
  res.json(await subscriberStats());
}));

router.get('/subscribers', h(async (req, res) => {
  const parsed = subscriberListSchema.safeParse(req.query);
  if (!parsed.success) throw badRequest('Invalid filters');
  res.json(await listSubscribers(parsed.data));
}));

router.get('/export', h(async (_req, res) => {
  const csv = await confirmedSubscribersCsv();
  const day = new Date().toISOString().slice(0, 10);
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="newsletter-confirmed-${day}.csv"`);
  res.set('Cache-Control', 'no-store');
  res.send(`\uFEFF${csv}`);
}));

router.post('/subscribers/:id/unsubscribe', h(async (req, res) => {
  const ok = await adminUnsubscribe(String(req.params['id']));
  if (!ok) throw new AppError(404, 'Subscriber not found', 'NOT_FOUND');
  res.json({ ok: true });
}));

// ── Campañas ──

router.get('/campaigns', h(async (_req, res) => {
  res.json({ campaigns: await listCampaigns() });
}));

router.post('/campaigns', h(async (req, res) => {
  const parsed = campaignInputSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw badRequest('Invalid campaign');
  res.status(201).json({ campaign: await createCampaign(parsed.data, req.user?.userId ?? null) });
}));

router.get('/campaigns/:id', h(async (req, res) => {
  const campaign = await getCampaign(String(req.params['id']));
  if (!campaign) throw new AppError(404, 'Campaign not found', 'NOT_FOUND');
  res.json({ campaign });
}));

router.put('/campaigns/:id', h(async (req, res) => {
  const parsed = campaignInputSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw badRequest('Invalid campaign');
  const result = await updateCampaign(String(req.params['id']), parsed.data);
  if (!result.ok) {
    if (result.reason === 'not_found') throw new AppError(404, 'Campaign not found', 'NOT_FOUND');
    throw new AppError(409, 'A sent campaign cannot be edited', 'CAMPAIGN_LOCKED');
  }
  res.json({ campaign: result.campaign });
}));

router.delete('/campaigns/:id', h(async (req, res) => {
  const ok = await deleteDraft(String(req.params['id']));
  if (!ok) throw new AppError(409, 'Only drafts can be deleted', 'CAMPAIGN_LOCKED');
  res.json({ ok: true });
}));

/**
 * Vista previa con el layout real; usa el contenido que manda el editor (sin guardar). Sin id es la de
 * una campaña nueva, que todavía no tiene fila (se crea al primer "Guardar").
 */
const previewHandler = h(async (req, res) => {
  const parsed = campaignInputSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw badRequest('Invalid campaign');
  const lang: NewsletterLang = req.query['lang'] === 'en' ? 'en' : 'es';
  const d = parsed.data;
  const email = renderCampaign(
    {
      id: req.params['id'] ? String(req.params['id']) : NEW_CAMPAIGN_PREVIEW_ID,
      subject_es: d.subjectEs, body_es: d.bodyEs, subject_en: d.subjectEn, body_en: d.bodyEn,
      post_card_es: d.postCardEs, post_card_en: d.postCardEn,
    },
    lang,
    'vista-previa'
  );
  res.json({ subject: email.subject, html: email.html, text: email.text });
});
router.post('/preview', previewHandler);
router.post('/campaigns/:id/preview', previewHandler);

/** "Enviarme una prueba": los idiomas listos de lo guardado, al correo del super admin. */
router.post('/campaigns/:id/test', h(async (req, res) => {
  const row = await getCampaignRow(String(req.params['id']));
  if (!row) throw new AppError(404, 'Campaign not found', 'NOT_FOUND');
  const to = req.user?.email;
  if (!to) throw new AppError(400, 'No email on this session', 'NO_EMAIL');
  const languages = readyLanguages(row);
  if (languages.length === 0) throw new AppError(400, 'Add a subject and body first', 'CAMPAIGN_EMPTY');
  for (const lang of languages) {
    const email = renderCampaign(row, lang, 'prueba');
    await sendEmail({
      to,
      subject: `[${lang === 'es' ? 'Prueba' : 'Test'}] ${email.subject}`,
      html: email.html,
      text: email.text,
      from: newsletterFrom(),
      replyTo: env.NEWSLETTER_REPLY_TO || undefined,
    });
  }
  res.json({ ok: true, to, languages });
}));

/** Destinatarios exactos ahora mismo (para el diálogo de "Enviar"). */
router.get('/campaigns/:id/recipients', h(async (req, res) => {
  const row = await getCampaignRow(String(req.params['id']));
  if (!row) throw new AppError(404, 'Campaign not found', 'NOT_FOUND');
  const counts = await confirmedCounts();
  const ready = readyLanguages(row);
  const byLanguage = Object.fromEntries(NEWSLETTER_LANGS.map((l) => [l, ready.includes(l) ? counts[l] : 0])) as Record<NewsletterLang, number>;
  res.json({ ready, byLanguage, skipped: NEWSLETTER_LANGS.filter((l) => !ready.includes(l)), confirmed: counts });
}));

router.post('/campaigns/:id/send', h(async (req, res) => {
  const id = String(req.params['id']);
  const result = await startSend(id);
  if (!result.ok) {
    if (result.reason === 'not_found') throw new AppError(404, 'Campaign not found', 'NOT_FOUND');
    if (result.reason === 'not_draft') throw new AppError(409, 'This campaign was already sent', 'CAMPAIGN_LOCKED');
    if (result.reason === 'empty') throw new AppError(400, 'Add a subject and body first', 'CAMPAIGN_EMPTY');
    throw new AppError(400, 'There are no confirmed subscribers for these languages', 'NO_RECIPIENTS');
  }
  await enqueueCampaign(id);
  res.status(202).json(result);
}));

export default router;
