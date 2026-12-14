/**
 * web-64: programa de socios (núcleo). El programa es del USUARIO (partners.user_id), no de la
 * organización: si cambia de organización, sus referidos y comisiones lo siguen.
 * - Solicitud (`applyToProgram`), clics del enlace (`recordPartnerClick`), atribución al crear la
 *   organización (`resolveReferralPartner`) y el panel (`getPartnerMe`).
 * - Las comisiones están en partner-commissions.service.ts.
 */
import { randomInt } from 'crypto';
import type { PoolClient } from 'pg';
import {
  PARTNER_CODE_ALPHABET,
  PARTNER_CODE_LENGTH,
  PARTNER_TERMS_VERSION,
  normalizePartnerCode,
  partnerApplicationSchema,
  partnerCountryLabel,
  partnerClickSchema,
  partnerTerms,
  type PartnerApplicationInput,
  type PartnerCommissionStatus,
  type PartnerCommissionView,
  type PartnerDailyClicks,
  type PartnerMeResponse,
  type PartnerPeriodStats,
  type PartnerStatus,
  type PartnerTier,
} from '@gensmart/shared';
import { getClient, query } from '../config/database';
import { AppError } from '../middleware/errorHandler';
import { escapeHtml, stripLineBreaks } from '../utils/html';
import { safeReplyTo } from './contact-sales.service';
import { hashWidgetIp } from './widget-ip-hash';
import { getDemoAgentView } from './partner-demo.service';

/**
 * Código de socio (web-78): 10 caracteres al azar de `PARTNER_CODE_ALPHABET` (sin I, O, 0 ni 1) con
 * `crypto.randomInt`, sin el nombre del socio. Ej.: `K7M2QX9PRT`. La unicidad la da el UNIQUE de la tabla
 * (insertPartnerApplication reintenta si choca).
 */
export function generatePartnerCode(rand: (max: number) => number = randomInt): string {
  let code = '';
  for (let i = 0; i < PARTNER_CODE_LENGTH; i++) code += PARTNER_CODE_ALPHABET[rand(PARTNER_CODE_ALPHABET.length)];
  return code;
}

/**
 * Correo para comparar autorreferidos: minúsculas y sin la etiqueta `+algo` (juan+x@ y juan@ son la
 * misma bandeja). En Gmail también sin puntos en la parte local.
 */
export function normalizeEmailForSelfReferral(email: string): string {
  const [rawLocal = '', rawDomain = ''] = email.trim().toLowerCase().split('@');
  const domain = rawDomain === 'googlemail.com' ? 'gmail.com' : rawDomain;
  let local = rawLocal.split('+')[0] ?? '';
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  return `${local}@${domain}`;
}

// ── Solicitud ────────────────────────────────────────────────────────────────

export interface ApplyDeps {
  /** web-72: `replyTo` = el correo de quien pide (Responder le llega a la persona). */
  sendInternal: (mail: { subject: string; html: string; replyTo?: string }) => Promise<unknown>;
  sendConfirmation: (to: { email: string; name: string; language: 'es' | 'en' }) => Promise<unknown>;
  rand?: (max: number) => number;
}

interface PartnerRow {
  id: string;
  user_id: string;
  code: string;
  status: PartnerStatus;
  tier: PartnerTier;
  commission_percent: string | null;
  commission_invoices: number | null;
  terms_version: string;
  created_at: Date;
}

/** Exportada para las pruebas (web-81b: todo valor del usuario va escapado). */
export function buildApplicationEmail(input: PartnerApplicationInput, user: { email: string; name: string }, code: string): { subject: string; html: string } {
  const row = (label: string, value: string) =>
    `<tr><td style="padding: 8px 0; color: #4b5753; width: 140px;">${label}</td><td style="padding: 8px 0; color: #0c1014;">${value}</td></tr>`;
  const html = `
    <h2 style="color: #0c1014; font-size: 18px; margin: 0 0 16px;">Partner program application</h2>
    <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
      ${row('Name / company', `<strong>${escapeHtml(input.displayName)}</strong>`)}
      ${row('User', `${escapeHtml(user.name)} &lt;<a href="mailto:${escapeHtml(user.email)}" style="color: #0b6b36;">${escapeHtml(user.email)}</a>&gt;`)}
      ${row('Country', escapeHtml(partnerCountryLabel(input.country, 'en')))}
      ${input.website ? row('Website', escapeHtml(input.website)) : ''}
      ${row('Language', escapeHtml(input.language))}
      ${row('Code (on approval)', escapeHtml(code))}
    </table>
    <div style="margin-top: 16px; padding: 16px; background: #eef2f0; border-radius: 8px;">
      <div style="color: #4b5753; font-size: 12px; margin: 0 0 4px;">How they plan to recommend GenSmart</div>
      <p style="color: #0c1014; font-size: 14px; margin: 0; white-space: pre-wrap;">${escapeHtml(input.promotionPlan)}</p>
    </div>
  `;
  return { subject: `GenSmart Partner application from ${stripLineBreaks(input.displayName)}`, html };
}

type Db = Pick<PoolClient, 'query'>;

/**
 * Inserta la solicitud (`applied`) con un código único (ante un choque se prueba otro sufijo). Con `db` va
 * dentro de la transacción de quien llama (web-65: registro de socio en un solo paso).
 */
export async function insertPartnerApplication(
  db: Db,
  userId: string,
  input: PartnerApplicationInput,
  opts: { rand?: (max: number) => number; signupFromPartners?: boolean } = {}
): Promise<PartnerRow> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = generatePartnerCode(opts.rand);
    // Un SAVEPOINT por intento: dentro de una transacción, un choque de código no la aborta entera
    await db.query('SAVEPOINT partner_code');
    try {
      const res = await db.query<PartnerRow>(
        `INSERT INTO partners (user_id, code, display_name, country, website, promotion_plan, language, terms_version, terms_accepted_at, signup_from_partners)
         VALUES ($1, $2, $3, $4, NULLIF($5, ''), $6, $7, $8, NOW(), $9)
         RETURNING id, user_id, code, status, tier, commission_percent, commission_invoices, terms_version, created_at`,
        [userId, code, input.displayName, input.country, input.website, input.promotionPlan, input.language, PARTNER_TERMS_VERSION, !!opts.signupFromPartners]
      );
      await db.query('RELEASE SAVEPOINT partner_code');
      if (res.rows[0]) return res.rows[0];
    } catch (err) {
      await db.query('ROLLBACK TO SAVEPOINT partner_code');
      const pgErr = err as { code?: string; constraint?: string };
      if (pgErr.code !== '23505') throw err;
      if (pgErr.constraint === 'partners_user_id_key') throw new AppError(409, 'Application already sent', 'ALREADY_APPLIED');
    }
  }
  throw new AppError(500, 'Could not generate a partner code', 'CODE_GENERATION_FAILED');
}

/** Los dos correos de una solicitud nueva (interno y confirmación). No bloquean: la solicitud ya quedó guardada. */
export async function sendApplicationEmails(
  input: PartnerApplicationInput,
  user: { email: string; name: string },
  code: string,
  deps: Pick<ApplyDeps, 'sendInternal' | 'sendConfirmation'>
): Promise<void> {
  const mail = { ...buildApplicationEmail(input, user, code), replyTo: safeReplyTo(user.email) };
  await deps.sendInternal(mail).catch((err) => console.error('[partners] Internal application email failed:', (err as Error).message));
  await deps
    .sendConfirmation({ email: user.email, name: user.name, language: input.language })
    .catch((err) => console.error('[partners] Confirmation email failed:', (err as Error).message));
}

/** POST /api/partners/apply: crea la solicitud (`applied`). Una por usuario. */
export async function applyToProgram(userId: string, body: unknown, deps: ApplyDeps): Promise<{ status: PartnerStatus; code: string }> {
  const parsed = partnerApplicationSchema.safeParse(body);
  if (!parsed.success) throw new AppError(400, 'Invalid application', 'VALIDATION_ERROR');
  const input = parsed.data;

  const userRes = await query<{ email: string; name: string }>('SELECT email, name FROM users WHERE id = $1', [userId]);
  const user = userRes.rows[0];
  if (!user) throw new AppError(404, 'User not found', 'NOT_FOUND');

  const client = await getClient();
  let created: PartnerRow;
  try {
    await client.query('BEGIN');
    created = await insertPartnerApplication(client, userId, input, { rand: deps.rand });
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  await sendApplicationEmails(input, user, created.code, deps);
  return { status: created.status, code: created.code };
}

// ── Clics ────────────────────────────────────────────────────────────────────

/**
 * POST /api/partners/click (público). Siempre 204: un código inexistente o no aprobado no guarda nada
 * (y no se distingue desde fuera). Un clic por partner, red y día.
 */
export async function recordPartnerClick(
  body: unknown,
  meta: { ip: string | undefined; userAgent: string | undefined; secret: string; viewerUserId?: string | null }
): Promise<boolean> {
  const parsed = partnerClickSchema.safeParse(body);
  if (!parsed.success) return false;
  const code = normalizePartnerCode(parsed.data.code);
  if (!code) return false;
  const ipHash = meta.ip ? hashWidgetIp(meta.ip, meta.secret) : null;
  if (!ipHash) return false;
  const path = parsed.data.path && parsed.data.path.startsWith('/') ? parsed.data.path.slice(0, 300) : null;
  const res = await query(
    `INSERT INTO partner_clicks (partner_id, landing_path, ip_hash, user_agent)
     SELECT p.id, $2, $3, $4 FROM partners p WHERE p.code = $1 AND p.status = 'approved'
       -- web-85: el clic propio no cuenta (el mismo socio o el dueño de una organización del socio)
       AND ($5::uuid IS NULL OR (
         p.user_id <> $5::uuid
         AND NOT EXISTS (
           SELECT 1 FROM user_organizations mine JOIN user_organizations viewer
             ON viewer.organization_id = mine.organization_id AND viewer.user_id = $5::uuid AND viewer.role = 'owner'
           WHERE mine.user_id = p.user_id)))
     ON CONFLICT (partner_id, ip_hash, click_day) DO NOTHING`,
    [code, path, ipHash, meta.userAgent ? meta.userAgent.slice(0, 200) : null, meta.viewerUserId ?? null]
  );
  return (res.rowCount ?? 0) > 0;
}

// ── Atribución ───────────────────────────────────────────────────────────────

/**
 * Partner al que se atribuye una organización nueva: el código es de un partner APROBADO y no es un
 * autorreferido (el mismo correo del usuario del partner, sin etiquetas `+`). Null en cualquier otro caso.
 */
export async function resolveReferralPartner(
  client: Pick<PoolClient, 'query'>,
  rawCode: string | null | undefined,
  registeringEmail: string
): Promise<string | null> {
  const code = normalizePartnerCode(rawCode);
  if (!code) return null;
  const res = await client.query<{ id: string; email: string }>(
    `SELECT p.id, u.email FROM partners p JOIN users u ON u.id = p.user_id
     WHERE p.code = $1 AND p.status = 'approved'`,
    [code]
  );
  const partner = res.rows[0];
  if (!partner) return null;
  if (normalizeEmailForSelfReferral(partner.email) === normalizeEmailForSelfReferral(registeringEmail)) return null;
  return partner.id;
}

// ── Panel ────────────────────────────────────────────────────────────────────

function programTerms() {
  return partnerTerms({ commissionPercent: null, commissionInvoices: null });
}

function toTerms(row: PartnerRow) {
  return partnerTerms({
    commissionPercent: row.commission_percent === null ? null : Number(row.commission_percent),
    commissionInvoices: row.commission_invoices,
  });
}

/** Clics, registros y clientes que pagan entre `since` y `until` (sin límite si son null). */
async function periodStats(partnerId: string, since: Date | null, until: Date | null = null): Promise<PartnerPeriodStats> {
  const res = await query<{ clicks: string; signups: string; paying: string }>(
    `SELECT
       (SELECT COUNT(*) FROM partner_clicks WHERE partner_id = $1 AND ($2::timestamptz IS NULL OR created_at >= $2)
          AND ($3::timestamptz IS NULL OR created_at < $3)) AS clicks,
       (SELECT COUNT(*) FROM organizations WHERE referred_by_partner_id = $1 AND ($2::timestamptz IS NULL OR referred_at >= $2)
          AND ($3::timestamptz IS NULL OR referred_at < $3)) AS signups,
       (SELECT COUNT(DISTINCT organization_id) FROM partner_commissions
         WHERE partner_id = $1 AND kind = 'commission' AND invoice_number = 1 AND status <> 'voided'
           AND ($2::timestamptz IS NULL OR created_at >= $2) AND ($3::timestamptz IS NULL OR created_at < $3)) AS paying`,
    [partnerId, since?.toISOString() ?? null, until?.toISOString() ?? null]
  );
  const r = res.rows[0];
  return { clicks: Number(r?.clicks ?? 0), signups: Number(r?.signups ?? 0), payingCustomers: Number(r?.paying ?? 0) };
}

/** Inicio del mes actual en UTC. */
export function monthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Inicio del mes anterior en UTC. */
export function prevMonthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
}

/** web-85: los últimos `days` días (AAAA-MM-DD, UTC, hoy incluido) con sus clics, los días sin clics en cero. */
export function fillDailyClicks(rows: Array<{ day: string; count: number }>, now: Date, days = 30): PartnerDailyClicks[] {
  const byDay = new Map(rows.map((r) => [r.day, r.count]));
  const out: PartnerDailyClicks[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i)).toISOString().slice(0, 10);
    out.push({ date, count: byDay.get(date) ?? 0 });
  }
  return out;
}

async function dailyClicks(partnerId: string, now: Date): Promise<PartnerDailyClicks[]> {
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 29));
  const r = await query<{ day: string; count: string }>(
    `SELECT to_char(click_day, 'YYYY-MM-DD') AS day, COUNT(*) AS count FROM partner_clicks
     WHERE partner_id = $1 AND click_day >= $2::date GROUP BY click_day`,
    [partnerId, since.toISOString().slice(0, 10)]
  );
  return fillDailyClicks(r.rows.map((x) => ({ day: x.day, count: Number(x.count) })), now);
}

/** GET /api/partners/me: la solicitud del usuario y, si está aprobado, su panel. */
export async function getPartnerMe(userId: string, now: Date = new Date()): Promise<PartnerMeResponse> {
  const res = await query<PartnerRow>(
    `SELECT id, user_id, code, status, tier, commission_percent, commission_invoices, terms_version, created_at
     FROM partners WHERE user_id = $1`,
    [userId]
  );
  const row = res.rows[0];
  const program = programTerms();
  if (!row) return { partner: null, program, termsVersion: PARTNER_TERMS_VERSION };

  const partner = {
    status: row.status,
    tier: row.tier,
    // El código se muestra solo cuando sirve (aprobado)
    code: row.status === 'approved' ? row.code : '',
    createdAt: row.created_at.toISOString(),
    terms: toTerms(row),
    termsVersion: row.terms_version,
  };
  if (row.status !== 'approved') return { partner, program, termsVersion: PARTNER_TERMS_VERSION, dashboard: null };

  const [month, prevMonth, clicksByDay, total, sums, list] = await Promise.all([
    periodStats(row.id, monthStart(now)),
    periodStats(row.id, prevMonthStart(now), monthStart(now)),
    dailyClicks(row.id, now),
    periodStats(row.id, null),
    query<{ status: PartnerCommissionStatus; total: string }>(
      `SELECT status, COALESCE(SUM(amount_usd), 0) AS total FROM partner_commissions WHERE partner_id = $1 GROUP BY status`,
      [row.id]
    ),
    query<{
      id: string;
      kind: PartnerCommissionView['kind'];
      status: PartnerCommissionStatus;
      organization_name: string;
      invoice_number: number | null;
      amount_usd: string;
      hold_until: Date;
      void_reason: string | null;
      admin_note: string | null;
      created_at: Date;
    }>(
      `SELECT id, kind, status, organization_name, invoice_number, amount_usd, hold_until, void_reason, admin_note, created_at
       FROM partner_commissions WHERE partner_id = $1 ORDER BY created_at DESC, id DESC LIMIT 200`,
      [row.id]
    ),
  ]);
  // web-65: pagos registrados por Admin y el agente de demo
  const [payouts, demoAgent] = await Promise.all([
    query<{ id: string; amount_usd: string; paid_at: string; reference: string; method: 'wise' | 'paypal' | 'bank' | null }>(
      `SELECT id, amount_usd, to_char(paid_at, 'YYYY-MM-DD') AS paid_at, reference, method
       FROM partner_payouts WHERE partner_id = $1 ORDER BY paid_at DESC, created_at DESC LIMIT 100`,
      [row.id]
    ),
    getDemoAgentView(row.id),
  ]);

  const totals: Record<PartnerCommissionStatus, number> = { pending: 0, approved: 0, paid: 0, voided: 0 };
  for (const s of sums.rows) totals[s.status] = Number(s.total);

  return {
    partner,
    program,
    termsVersion: PARTNER_TERMS_VERSION,
    dashboard: {
      month,
      prevMonth,
      total,
      clicksByDay,
      totals,
      commissions: list.rows.map((c) => ({
        id: c.id,
        kind: c.kind,
        status: c.status,
        customer: c.organization_name,
        invoiceNumber: c.invoice_number,
        note: c.admin_note,
        amountUsd: Number(c.amount_usd),
        holdUntil: c.hold_until.toISOString(),
        voidReason: c.void_reason,
        createdAt: c.created_at.toISOString(),
      })),
      payouts: payouts.rows.map((p) => ({ id: p.id, amountUsd: Number(p.amount_usd), paidAt: p.paid_at, reference: p.reference, method: p.method })),
      demoAgent,
    },
  };
}
