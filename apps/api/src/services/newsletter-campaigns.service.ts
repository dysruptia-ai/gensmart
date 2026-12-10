/**
 * Newsletter (web-63): Admin de suscriptores y campañas, y el envío que hace el worker.
 *
 * Sin duplicados: al pulsar "Enviar" se crean todas las filas de `newsletter_deliveries` de una vez
 * (único por campaña y suscriptor) y el worker solo manda filas `queued`. Antes de mandar marca
 * `claimed_at`; si la API se cae a mitad de un envío, al volver esa fila queda `failed` en lugar de
 * reenviarse (puede que el correo ya haya salido).
 */
import { z } from 'zod';
import { getClient, query } from '../config/database';
import { csvCell } from '../utils/csv';
import { isBlogPostPath } from '../emails/links';
import {
  newsletterCampaignEmail,
  newsletterUnsubscribeUrl,
  newsletterTestUnsubscribeUrl,
  type NewsletterPostCard,
  type RenderedEmail,
} from '../emails';
import { NEWSLETTER_LANGS, unsubscribeTokenFor, type NewsletterLang, type SubscriberStatus } from './newsletter.service';

export type CampaignStatus = 'draft' | 'sending' | 'sent' | 'failed';

export const MAX_DELIVERY_ATTEMPTS = 3;

// ── Esquemas ──────────────────────────────────────────────────────────────────

const cardSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    summary: z.string().trim().max(400),
    path: z.string().max(300),
  })
  .nullable();

export const campaignInputSchema = z
  .object({
    subjectEs: z.string().max(200).default(''),
    bodyEs: z.string().max(20000).default(''),
    subjectEn: z.string().max(200).default(''),
    bodyEn: z.string().max(20000).default(''),
    postSlugEs: z.string().max(200).nullable().default(null),
    postSlugEn: z.string().max(200).nullable().default(null),
    postCardEs: cardSchema.default(null),
    postCardEn: cardSchema.default(null),
  })
  .superRefine((v, ctx) => {
    // El path de la tarjeta es una ruta del blog del sitio de ese idioma, nunca una URL libre
    if (v.postCardEs && !isBlogPostPath(v.postCardEs.path, 'es')) {
      ctx.addIssue({ code: 'custom', path: ['postCardEs', 'path'], message: 'Not a blog post path' });
    }
    if (v.postCardEn && !isBlogPostPath(v.postCardEn.path, 'en')) {
      ctx.addIssue({ code: 'custom', path: ['postCardEn', 'path'], message: 'Not a blog post path' });
    }
  });

export type CampaignInput = z.infer<typeof campaignInputSchema>;

export const subscriberListSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().trim().max(254).optional(),
  status: z.enum(['pending', 'confirmed', 'unsubscribed']).optional(),
  language: z.enum(NEWSLETTER_LANGS).optional(),
});

// ── Filas ─────────────────────────────────────────────────────────────────────

export interface CampaignRow {
  id: string;
  subject_es: string;
  body_es: string;
  subject_en: string;
  body_en: string;
  post_slug_es: string | null;
  post_slug_en: string | null;
  post_card_es: NewsletterPostCard | null;
  post_card_en: NewsletterPostCard | null;
  status: CampaignStatus;
  created_by: string | null;
  sent_at: string | null;
  total: number;
  sent: number;
  failed: number;
  created_at: string;
  updated_at: string;
}

export interface CampaignDto {
  id: string;
  subjectEs: string;
  bodyEs: string;
  subjectEn: string;
  bodyEn: string;
  postSlugEs: string | null;
  postSlugEn: string | null;
  postCardEs: NewsletterPostCard | null;
  postCardEn: NewsletterPostCard | null;
  status: CampaignStatus;
  sentAt: string | null;
  total: number;
  sent: number;
  failed: number;
  /** Filas que siguen en cola (progreso mientras envía). */
  queued: number;
  createdAt: string;
  updatedAt: string;
}

const CAMPAIGN_COLS = `c.id, c.subject_es, c.body_es, c.subject_en, c.body_en, c.post_slug_es, c.post_slug_en,
  c.post_card_es, c.post_card_en, c.status, c.created_by, c.sent_at, c.total, c.sent, c.failed, c.created_at, c.updated_at`;

function toDto(r: CampaignRow & { queued?: number | string | null }): CampaignDto {
  return {
    id: r.id,
    subjectEs: r.subject_es,
    bodyEs: r.body_es,
    subjectEn: r.subject_en,
    bodyEn: r.body_en,
    postSlugEs: r.post_slug_es,
    postSlugEn: r.post_slug_en,
    postCardEs: r.post_card_es,
    postCardEn: r.post_card_en,
    status: r.status,
    sentAt: r.sent_at,
    total: r.total,
    sent: r.sent,
    failed: r.failed,
    queued: Number(r.queued ?? 0),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** Idiomas que se pueden enviar: con asunto y cuerpo. */
export function readyLanguages(c: { subject_es: string; body_es: string; subject_en: string; body_en: string }): NewsletterLang[] {
  const out: NewsletterLang[] = [];
  if (c.subject_es.trim() && c.body_es.trim()) out.push('es');
  if (c.subject_en.trim() && c.body_en.trim()) out.push('en');
  return out;
}

/** Id corto para `utm_campaign` (primeros 8 del UUID). */
export function campaignRef(id: string): string {
  return id.replace(/-/g, '').slice(0, 8).toLowerCase();
}

// ── Suscriptores ──────────────────────────────────────────────────────────────

export interface SubscriberStats {
  total: number;
  byStatus: Record<SubscriberStatus, number>;
  confirmedByLanguage: Record<NewsletterLang, number>;
}

export async function subscriberStats(): Promise<SubscriberStats> {
  const res = await query<{ status: SubscriberStatus; language: NewsletterLang; n: string }>(
    `SELECT status, language, COUNT(*)::text AS n FROM newsletter_subscribers GROUP BY status, language`
  );
  const stats: SubscriberStats = {
    total: 0,
    byStatus: { pending: 0, confirmed: 0, unsubscribed: 0 },
    confirmedByLanguage: { es: 0, en: 0 },
  };
  for (const r of res.rows) {
    const n = Number(r.n);
    stats.total += n;
    stats.byStatus[r.status] += n;
    if (r.status === 'confirmed') stats.confirmedByLanguage[r.language] += n;
  }
  return stats;
}

export interface SubscriberDto {
  id: string;
  email: string;
  language: NewsletterLang;
  status: SubscriberStatus;
  source: string;
  createdAt: string;
  confirmedAt: string | null;
  unsubscribedAt: string | null;
}

export async function listSubscribers(params: z.infer<typeof subscriberListSchema>): Promise<{ subscribers: SubscriberDto[]; total: number; page: number; limit: number }> {
  const where: string[] = [];
  const values: unknown[] = [];
  if (params.search) {
    values.push(`%${params.search.toLowerCase().replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
    where.push(`email LIKE $${values.length}`);
  }
  if (params.status) {
    values.push(params.status);
    where.push(`status = $${values.length}`);
  }
  if (params.language) {
    values.push(params.language);
    where.push(`language = $${values.length}`);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = Number((await query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM newsletter_subscribers ${w}`, values)).rows[0]?.n ?? 0);
  values.push(params.limit, (params.page - 1) * params.limit);
  const rows = await query<{
    id: string; email: string; language: NewsletterLang; status: SubscriberStatus; source: string;
    created_at: string; confirmed_at: string | null; unsubscribed_at: string | null;
  }>(
    `SELECT id, email, language, status, source, created_at, confirmed_at, unsubscribed_at
       FROM newsletter_subscribers ${w}
      ORDER BY created_at DESC, id
      LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values
  );
  return {
    subscribers: rows.rows.map((r) => ({
      id: r.id, email: r.email, language: r.language, status: r.status, source: r.source,
      createdAt: r.created_at, confirmedAt: r.confirmed_at, unsubscribedAt: r.unsubscribed_at,
    })),
    total,
    page: params.page,
    limit: params.limit,
  };
}

/** CSV de los confirmados (con la neutralización de fórmulas de `utils/csv.ts`). */
export async function confirmedSubscribersCsv(): Promise<string> {
  const rows = await query<{ email: string; language: string; source: string; confirmed_at: Date | null; created_at: Date }>(
    `SELECT email, language, source, confirmed_at, created_at
       FROM newsletter_subscribers WHERE status = 'confirmed' ORDER BY confirmed_at, email`
  );
  const iso = (d: Date | null) => (d ? new Date(d).toISOString() : '');
  const lines = [['email', 'language', 'source', 'confirmed_at', 'subscribed_at'].join(',')];
  for (const r of rows.rows) {
    lines.push([r.email, r.language, r.source, iso(r.confirmed_at), iso(r.created_at)].map((v) => csvCell(v)).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

/** "Dar de baja" a uno desde Admin. */
export async function adminUnsubscribe(id: string): Promise<boolean> {
  const res = await query(
    `UPDATE newsletter_subscribers
        SET status = 'unsubscribed',
            unsubscribed_at = CASE WHEN status = 'unsubscribed' THEN unsubscribed_at ELSE NOW() END,
            confirm_token_hash = NULL, confirm_expires_at = NULL, updated_at = NOW()
      WHERE id = $1`,
    [id]
  );
  return (res.rowCount ?? 0) > 0;
}

// ── Campañas ──────────────────────────────────────────────────────────────────

const QUEUED_SQL = `(SELECT COUNT(*) FROM newsletter_deliveries d WHERE d.campaign_id = c.id AND d.status = 'queued') AS queued`;

export async function listCampaigns(): Promise<CampaignDto[]> {
  const res = await query<CampaignRow & { queued: string }>(
    `SELECT ${CAMPAIGN_COLS}, ${QUEUED_SQL} FROM newsletter_campaigns c ORDER BY c.created_at DESC LIMIT 200`
  );
  return res.rows.map(toDto);
}

export async function getCampaignRow(id: string): Promise<(CampaignRow & { queued: string }) | null> {
  const res = await query<CampaignRow & { queued: string }>(
    `SELECT ${CAMPAIGN_COLS}, ${QUEUED_SQL} FROM newsletter_campaigns c WHERE c.id = $1`,
    [id]
  );
  return res.rows[0] ?? null;
}

export async function getCampaign(id: string): Promise<CampaignDto | null> {
  const row = await getCampaignRow(id);
  return row ? toDto(row) : null;
}

function inputValues(input: CampaignInput): unknown[] {
  return [
    input.subjectEs, input.bodyEs, input.subjectEn, input.bodyEn,
    input.postSlugEs, input.postSlugEn,
    input.postCardEs ? JSON.stringify(input.postCardEs) : null,
    input.postCardEn ? JSON.stringify(input.postCardEn) : null,
  ];
}

export async function createCampaign(input: CampaignInput, userId: string | null): Promise<CampaignDto> {
  const res = await query<{ id: string }>(
    `INSERT INTO newsletter_campaigns
       (subject_es, body_es, subject_en, body_en, post_slug_es, post_slug_en, post_card_es, post_card_en, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [...inputValues(input), userId]
  );
  return (await getCampaign(res.rows[0]!.id))!;
}

export type UpdateResult = { ok: true; campaign: CampaignDto } | { ok: false; reason: 'not_found' | 'not_draft' };

/** Solo los borradores se editan: una campaña enviada (o enviándose) queda fija. */
export async function updateCampaign(id: string, input: CampaignInput): Promise<UpdateResult> {
  const res = await query(
    `UPDATE newsletter_campaigns
        SET subject_es = $2, body_es = $3, subject_en = $4, body_en = $5, post_slug_es = $6, post_slug_en = $7,
            post_card_es = $8, post_card_en = $9, updated_at = NOW()
      WHERE id = $1 AND status = 'draft'`,
    [id, ...inputValues(input)]
  );
  if ((res.rowCount ?? 0) === 0) {
    const exists = await getCampaignRow(id);
    return { ok: false, reason: exists ? 'not_draft' : 'not_found' };
  }
  return { ok: true, campaign: (await getCampaign(id))! };
}

export async function deleteDraft(id: string): Promise<boolean> {
  const res = await query(`DELETE FROM newsletter_campaigns WHERE id = $1 AND status = 'draft'`, [id]);
  return (res.rowCount ?? 0) > 0;
}

/** Destinatarios confirmados por idioma en este momento. */
export async function confirmedCounts(): Promise<Record<NewsletterLang, number>> {
  return (await subscriberStats()).confirmedByLanguage;
}

/** El correo de una campaña para un idioma (vista previa, prueba y envío). */
export function renderCampaign(
  c: Pick<CampaignRow, 'id' | 'subject_es' | 'body_es' | 'subject_en' | 'body_en' | 'post_card_es' | 'post_card_en'>,
  lang: NewsletterLang,
  /** null en la vista previa y en la prueba: el enlace de baja lleva a la página "correo de prueba". */
  unsubscribeToken: string | null
): RenderedEmail {
  return newsletterCampaignEmail(
    {
      subject: lang === 'es' ? c.subject_es : c.subject_en,
      body: lang === 'es' ? c.body_es : c.body_en,
      card: lang === 'es' ? c.post_card_es : c.post_card_en,
      campaignRef: campaignRef(c.id),
      unsubscribeUrl:
        unsubscribeToken === null ? newsletterTestUnsubscribeUrl(lang) : newsletterUnsubscribeUrl(unsubscribeToken, lang),
    },
    lang
  );
}

/** Cabeceras de baja en un clic (RFC 8058). La URL es de la API: es la que recibe el POST. */
export function listUnsubscribeHeaders(apiUrl: string, token: string, mailto: string): Record<string, string> {
  const url = `${apiUrl.replace(/\/+$/, '')}/api/newsletter/unsubscribe?token=${encodeURIComponent(token)}`;
  const parts = [`<${url}>`];
  if (mailto) parts.push(`<mailto:${mailto}?subject=unsubscribe>`);
  return { 'List-Unsubscribe': parts.join(', '), 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
}

export type StartSendResult =
  | { ok: true; total: number; byLanguage: Record<NewsletterLang, number>; languages: NewsletterLang[] }
  | { ok: false; reason: 'not_found' | 'not_draft' | 'empty' | 'no_recipients' };

/**
 * "Enviar": en una transacción pasa el borrador a `sending` y crea una fila por confirmado de cada
 * idioma listo. Los idiomas sin asunto o cuerpo no se envían.
 */
export async function startSend(id: string): Promise<StartSendResult> {
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const c = (await client.query<CampaignRow>(`SELECT * FROM newsletter_campaigns WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!c) {
      await client.query('ROLLBACK');
      return { ok: false, reason: 'not_found' };
    }
    if (c.status !== 'draft') {
      await client.query('ROLLBACK');
      return { ok: false, reason: 'not_draft' };
    }
    const languages = readyLanguages(c);
    if (languages.length === 0) {
      await client.query('ROLLBACK');
      return { ok: false, reason: 'empty' };
    }
    const inserted = await client.query<{ language: NewsletterLang }>(
      `INSERT INTO newsletter_deliveries (campaign_id, subscriber_id, language)
       SELECT $1, s.id, s.language FROM newsletter_subscribers s
        WHERE s.status = 'confirmed' AND s.language = ANY($2::text[])
       ON CONFLICT (campaign_id, subscriber_id) DO NOTHING
       RETURNING language`,
      [id, languages]
    );
    const byLanguage: Record<NewsletterLang, number> = { es: 0, en: 0 };
    for (const r of inserted.rows) byLanguage[r.language] += 1;
    const total = inserted.rows.length;
    if (total === 0) {
      await client.query('ROLLBACK');
      return { ok: false, reason: 'no_recipients' };
    }
    await client.query(
      `UPDATE newsletter_campaigns SET status = 'sending', total = $2, sent = 0, failed = 0, updated_at = NOW() WHERE id = $1`,
      [id, total]
    );
    await client.query('COMMIT');
    return { ok: true, total, byLanguage, languages };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

// ── Envío (lo llama el worker) ────────────────────────────────────────────────

export interface DeliveryDeps {
  /** Manda un correo; si lanza, no salió. */
  send: (msg: { to: string; subject: string; html: string; text: string; headers: Record<string, string> }) => Promise<unknown>;
  sleep: (ms: number) => Promise<void>;
  ratePerSecond: number;
  secret: string;
  apiUrl: string;
  mailto: string;
}

async function refreshCounters(id: string): Promise<void> {
  await query(
    `UPDATE newsletter_campaigns c
        SET sent = (SELECT COUNT(*) FROM newsletter_deliveries d WHERE d.campaign_id = c.id AND d.status = 'sent'),
            failed = (SELECT COUNT(*) FROM newsletter_deliveries d WHERE d.campaign_id = c.id AND d.status = 'failed'),
            updated_at = NOW()
      WHERE c.id = $1`,
    [id]
  );
}

/**
 * Manda las filas `queued` de una campaña al ritmo configurado. Reintenta cada fila hasta 3 veces con
 * espera creciente; solo a quien sigue `confirmed` en el momento del envío (si no, `skipped`).
 */
export async function processCampaign(id: string, deps: DeliveryDeps): Promise<{ sent: number; failed: number; skipped: number }> {
  const c = (await query<CampaignRow>(`SELECT * FROM newsletter_campaigns WHERE id = $1`, [id])).rows[0];
  if (!c || c.status !== 'sending') return { sent: 0, failed: 0, skipped: 0 };

  // Filas tomadas antes de una caída: pudieron salir, así que no se reenvían
  await query(
    `UPDATE newsletter_deliveries
        SET status = 'failed', error = 'interrupted: not resent to avoid a duplicate', claimed_at = NULL
      WHERE campaign_id = $1 AND status = 'queued' AND claimed_at IS NOT NULL`,
    [id]
  );

  const gap = Math.ceil(1000 / Math.max(1, deps.ratePerSecond));
  let sent = 0;
  let failed = 0;
  let skipped = 0;

  for (let round = 0; round < MAX_DELIVERY_ATTEMPTS; round += 1) {
    if (round > 0) await deps.sleep(2000 * 2 ** (round - 1));
    const batch = await query<{ id: string; subscriber_id: string; language: NewsletterLang; attempts: number }>(
      `SELECT id, subscriber_id, language, attempts FROM newsletter_deliveries
        WHERE campaign_id = $1 AND status = 'queued' ORDER BY created_at, id`,
      [id]
    );
    if (batch.rows.length === 0) break;
    for (const d of batch.rows) {
      // Tomar la fila (y comprobar que la persona sigue confirmada) en una sola consulta
      const claimed = await query<{ email: string | null; status: SubscriberStatus | null }>(
        `WITH upd AS (
           UPDATE newsletter_deliveries SET claimed_at = NOW(), attempts = attempts + 1
            WHERE id = $1 AND status = 'queued' AND claimed_at IS NULL
            RETURNING subscriber_id
         )
         SELECT s.email, s.status FROM upd LEFT JOIN newsletter_subscribers s ON s.id = upd.subscriber_id`,
        [d.id]
      );
      const target = claimed.rows[0];
      if (!target) continue; // otra ejecución la tomó
      if (target.status !== 'confirmed' || !target.email) {
        await query(`UPDATE newsletter_deliveries SET status = 'skipped', claimed_at = NULL WHERE id = $1`, [d.id]);
        skipped += 1;
        continue;
      }
      const token = unsubscribeTokenFor(d.subscriber_id, deps.secret);
      const email = renderCampaign(c, d.language, token);
      try {
        await deps.send({
          to: target.email,
          subject: email.subject,
          html: email.html,
          text: email.text,
          headers: listUnsubscribeHeaders(deps.apiUrl, token, deps.mailto),
        });
        await query(
          `UPDATE newsletter_deliveries SET status = 'sent', sent_at = NOW(), error = NULL, claimed_at = NULL WHERE id = $1`,
          [d.id]
        );
        sent += 1;
      } catch (err) {
        const message = (err as Error).message.slice(0, 500);
        const last = d.attempts + 1 >= MAX_DELIVERY_ATTEMPTS;
        // No salió: vuelve a la cola (o queda fallida en el último intento)
        await query(
          `UPDATE newsletter_deliveries SET status = $2, error = $3, claimed_at = NULL WHERE id = $1`,
          [d.id, last ? 'failed' : 'queued', message]
        );
        if (last) failed += 1;
      }
      await refreshCounters(id);
      await deps.sleep(gap);
    }
  }

  // Lo que quedó en cola tras el último intento
  await query(
    `UPDATE newsletter_deliveries SET status = 'failed', error = COALESCE(error, 'not sent') WHERE campaign_id = $1 AND status = 'queued'`,
    [id]
  );
  await refreshCounters(id);
  await query(
    `UPDATE newsletter_campaigns
        SET status = CASE WHEN sent = 0 AND failed > 0 THEN 'failed' ELSE 'sent' END, sent_at = NOW(), updated_at = NOW()
      WHERE id = $1 AND status = 'sending'`,
    [id]
  );
  return { sent, failed, skipped };
}

/** Campañas que quedaron `sending` (para volver a encolarlas al arrancar). */
export async function sendingCampaignIds(): Promise<string[]> {
  return (await query<{ id: string }>(`SELECT id FROM newsletter_campaigns WHERE status = 'sending'`)).rows.map((r) => r.id);
}
