/**
 * web-85: panel del socio, la parte que necesita base de datos.
 * - Clientes referidos (`listPartnerClients`, CSV): nombre del negocio, correo del dueño ENMASCARADO,
 *   plan, estado y comisiones. Nunca conversaciones, contactos, mensajes ni el correo completo.
 * - Movimientos de comisión y pagos (`getPartnerMovements`, CSV).
 * - Soporte del panel (`sendPartnerSupport`) y "Actualizar conocimiento" del agente de demo.
 * Todo exige un socio APROBADO (`requireApprovedPartner`): cualquier otro usuario recibe 403.
 */
import {
  PARTNER_CLIENTS_PAGE_SIZE,
  PARTNER_DEMO_KNOWLEDGE_URLS,
  partnerClientsQuerySchema,
  partnerMovementsQuerySchema,
  partnerSupportSchema,
  partnerTerms,
  type PartnerClientView,
  type PartnerClientsResponse,
  type PartnerMovementsResponse,
  type PartnerSupportSubject,
  type PartnerTerms,
} from '@gensmart/shared';
import { query } from '../config/database';
import { AppError } from '../middleware/errorHandler';
import { escapeHtml, stripLineBreaks } from '../utils/html';
import { toCsv } from './admin-finance-calc';
import {
  clientState,
  isPartnerInterval,
  maskEmail,
  monthOf,
  movementsSummary,
  nextCommissionEstimate,
  toMovementView,
  type MovementRow,
} from './partner-panel-calc';

export interface ApprovedPartner {
  id: string;
  code: string;
  userId: string;
  email: string;
  name: string;
  displayName: string;
  language: 'es' | 'en';
  terms: PartnerTerms;
}

/** El socio aprobado del usuario; 403 NOT_APPROVED_PARTNER si no tiene solicitud o no está aprobada. */
export async function requireApprovedPartner(userId: string): Promise<ApprovedPartner> {
  const r = await query<{
    id: string;
    code: string;
    status: string;
    email: string;
    name: string;
    display_name: string;
    language: 'es' | 'en';
    commission_percent: string | null;
    commission_invoices: number | null;
  }>(
    `SELECT p.id, p.code, p.status, u.email, u.name, p.display_name, p.language, p.commission_percent, p.commission_invoices
     FROM partners p JOIN users u ON u.id = p.user_id WHERE p.user_id = $1`,
    [userId]
  );
  const p = r.rows[0];
  if (!p || p.status !== 'approved') throw new AppError(403, 'Only an approved partner can see this', 'NOT_APPROVED_PARTNER');
  return {
    id: p.id,
    code: p.code,
    userId,
    email: p.email,
    name: p.name,
    displayName: p.display_name,
    language: p.language,
    terms: partnerTerms({
      commissionPercent: p.commission_percent === null ? null : Number(p.commission_percent),
      commissionInvoices: p.commission_invoices,
    }),
  };
}

// ── Clientes ─────────────────────────────────────────────────────────────────

interface ClientRow {
  id: string;
  name: string;
  plan: string | null;
  subscription_status: string | null;
  trial_ends_at: Date | null;
  cancel_at: Date | null;
  current_period_end: Date | null;
  signed_up_at: Date;
  owner_email: string | null;
  paid_invoices: string;
  max_commission_invoice: number | null;
  commission_invoices: string;
  earned: string;
  admin_voided: boolean;
  has_bonus: boolean;
  interval: string | null;
}

/**
 * Todos los clientes del socio (organizaciones con `referred_by_partner_id`), con su estado calculado.
 * El correo del dueño se enmascara aquí. Ordenados del registro más reciente al más antiguo.
 */
async function allClients(partner: ApprovedPartner, now: Date): Promise<PartnerClientView[]> {
  const r = await query<ClientRow>(
    `SELECT o.id, o.name, o.plan, o.subscription_status, o.trial_ends_at, o.cancel_at, o.current_period_end,
            COALESCE(o.referred_at, o.created_at) AS signed_up_at,
            owner.email AS owner_email,
            (SELECT COUNT(DISTINCT be.metadata->>'invoiceId') FROM billing_events be
              WHERE be.organization_id = o.id AND be.event_type = 'invoice.payment_succeeded'
                AND be.metadata->>'planInvoice' = 'true') AS paid_invoices,
            (SELECT MAX(c.invoice_number) FROM partner_commissions c
              WHERE c.partner_id = $1 AND c.organization_id = o.id AND c.kind IN ('commission', 'bonus')) AS max_commission_invoice,
            (SELECT COUNT(DISTINCT c.invoice_number) FROM partner_commissions c
              WHERE c.partner_id = $1 AND c.organization_id = o.id AND c.kind = 'commission' AND c.status <> 'voided') AS commission_invoices,
            (SELECT COALESCE(SUM(c.amount_usd), 0) FROM partner_commissions c
              WHERE c.partner_id = $1 AND c.organization_id = o.id AND c.status <> 'voided') AS earned,
            EXISTS (SELECT 1 FROM partner_commissions c
              WHERE c.partner_id = $1 AND c.organization_id = o.id AND c.kind IN ('commission', 'bonus')
                AND c.status = 'voided' AND c.void_reason = 'admin') AS admin_voided,
            EXISTS (SELECT 1 FROM partner_commissions c
              WHERE c.partner_id = $1 AND c.organization_id = o.id AND c.kind = 'bonus' AND c.status <> 'voided') AS has_bonus,
            COALESCE(
              (SELECT c.billing_interval FROM partner_commissions c
                WHERE c.organization_id = o.id AND c.billing_interval IS NOT NULL ORDER BY c.created_at DESC LIMIT 1),
              (SELECT be.metadata->>'interval' FROM billing_events be
                WHERE be.organization_id = o.id AND be.event_type = 'checkout.session.completed' AND be.metadata ? 'interval'
                ORDER BY be.created_at DESC LIMIT 1)
            ) AS interval
     FROM organizations o
     LEFT JOIN LATERAL (
       SELECT u.email FROM user_organizations uo JOIN users u ON u.id = uo.user_id
       WHERE uo.organization_id = o.id AND uo.role = 'owner'
       ORDER BY uo.created_at ASC LIMIT 1
     ) owner ON true
     WHERE o.referred_by_partner_id = $1
     ORDER BY COALESCE(o.referred_at, o.created_at) DESC, o.id
     LIMIT 5000`,
    [partner.id]
  );
  return r.rows.map((row) => {
    const facts = {
      plan: row.plan,
      subscriptionStatus: row.subscription_status,
      trialEndsAt: row.trial_ends_at,
      cancelAt: row.cancel_at,
      currentPeriodEnd: row.current_period_end,
      paidInvoices: Math.max(Number(row.paid_invoices), row.max_commission_invoice ?? 0),
      commissionInvoices: Number(row.commission_invoices),
      adminVoided: row.admin_voided,
      hasBonus: row.has_bonus,
      interval: row.interval,
      ownerEmail: row.owner_email,
    };
    const state = clientState(facts, partner.email, now);
    return {
      id: row.id,
      business: row.name,
      ownerEmail: maskEmail(row.owner_email),
      plan: row.plan,
      interval: isPartnerInterval(row.interval) ? row.interval : null,
      signedUpAt: row.signed_up_at.toISOString(),
      status: state.status,
      trialDaysLeft: state.trialDaysLeft,
      cancelAt: state.cancelAt,
      commissionInvoices: facts.commissionInvoices,
      commissionInvoicesMax: partner.terms.invoices,
      earnedUsd: Number(row.earned),
      next: nextCommissionEstimate(facts, state, partner.terms),
    };
  });
}

function filterClients(clients: PartnerClientView[], q: { status?: string; plan?: string }): PartnerClientView[] {
  return clients.filter((c) => (!q.status || c.status === q.status) && (!q.plan || c.plan === q.plan));
}

/** GET /api/partners/me/clients?status=&plan=&page= */
export async function listPartnerClients(userId: string, raw: unknown, now: Date = new Date()): Promise<PartnerClientsResponse> {
  const parsed = partnerClientsQuerySchema.safeParse(raw);
  if (!parsed.success) throw new AppError(400, 'Invalid filters', 'VALIDATION_ERROR');
  const partner = await requireApprovedPartner(userId);
  const all = await allClients(partner, now);
  const filtered = filterClients(all, parsed.data);
  const start = (parsed.data.page - 1) * PARTNER_CLIENTS_PAGE_SIZE;
  return {
    clients: filtered.slice(start, start + PARTNER_CLIENTS_PAGE_SIZE),
    total: filtered.length,
    page: parsed.data.page,
    pageSize: PARTNER_CLIENTS_PAGE_SIZE,
    plans: [...new Set(all.map((c) => c.plan).filter((p): p is string => !!p))].sort(),
  };
}

/**
 * GET /api/partners/me/clients.csv: los mismos filtros, sin paginar. Sin datos personales: ni el correo
 * (tampoco enmascarado), ni teléfonos, ni datos de uso; el cliente va por el nombre del negocio.
 */
export async function partnerClientsCsv(userId: string, raw: unknown, now: Date = new Date()): Promise<string> {
  const parsed = partnerClientsQuerySchema.safeParse(raw);
  if (!parsed.success) throw new AppError(400, 'Invalid filters', 'VALIDATION_ERROR');
  const partner = await requireApprovedPartner(userId);
  const rows = filterClients(await allClients(partner, now), parsed.data);
  return toCsv(
    ['business', 'plan', 'interval', 'signed_up', 'status', 'trial_days_left', 'cancel_at', 'commission_invoices', 'commission_invoices_max', 'earned_usd', 'next_date', 'next_amount_usd'],
    rows.map((c) => [
      c.business,
      c.plan,
      c.interval,
      c.signedUpAt.slice(0, 10),
      c.status,
      c.trialDaysLeft,
      c.cancelAt ? c.cancelAt.slice(0, 10) : null,
      c.commissionInvoices,
      c.commissionInvoicesMax,
      c.earnedUsd.toFixed(2),
      c.next ? c.next.date.slice(0, 10) : null,
      c.next ? c.next.amountUsd.toFixed(2) : null,
    ])
  );
}

// ── Movimientos y pagos ──────────────────────────────────────────────────────

/** GET /api/partners/me/commissions?month=AAAA-MM&status= */
export async function getPartnerMovements(userId: string, raw: unknown, now: Date = new Date()): Promise<PartnerMovementsResponse> {
  const parsed = partnerMovementsQuerySchema.safeParse(raw);
  if (!parsed.success) throw new AppError(400, 'Invalid filters', 'VALIDATION_ERROR');
  const partner = await requireApprovedPartner(userId);
  const [rows, payouts] = await Promise.all([
    query<MovementRow>(
      `SELECT id, kind, status, organization_name, invoice_number, list_price_usd, percent, amount_usd, hold_until,
              void_reason, admin_note, created_at
       FROM partner_commissions WHERE partner_id = $1 ORDER BY created_at DESC, id DESC LIMIT 5000`,
      [partner.id]
    ),
    query<{ id: string; amount_usd: string; paid_at: string; reference: string; method: 'wise' | 'paypal' | 'bank' | null }>(
      `SELECT id, amount_usd, to_char(paid_at, 'YYYY-MM-DD') AS paid_at, reference, method
       FROM partner_payouts WHERE partner_id = $1 ORDER BY paid_at DESC, created_at DESC LIMIT 500`,
      [partner.id]
    ),
  ]);
  const all = rows.rows.map(toMovementView);
  const paidUsd = payouts.rows.reduce((s, p) => s + Number(p.amount_usd), 0);
  const { month, status } = parsed.data;
  return {
    summary: movementsSummary(all, paidUsd, now),
    movements: all.filter((m) => (!month || monthOf(m.createdAt) === month) && (!status || m.status === status)),
    payouts: payouts.rows.map((p) => ({
      id: p.id,
      amountUsd: Number(p.amount_usd),
      paidAt: p.paid_at,
      reference: p.reference,
      method: p.method ?? ('transfer' as const),
      status: 'paid' as const,
    })),
    months: [...new Set(all.map((m) => monthOf(m.createdAt)))].sort().reverse(),
  };
}

/** GET /api/partners/me/commissions.csv: los movimientos con los mismos filtros (cliente = nombre del negocio). */
export async function partnerMovementsCsv(userId: string, raw: unknown, now: Date = new Date()): Promise<string> {
  const data = await getPartnerMovements(userId, raw, now);
  return toCsv(
    ['date', 'customer', 'type', 'invoice_number', 'base_usd', 'rate_percent', 'amount_usd', 'status', 'release_date', 'void_reason', 'note'],
    data.movements.map((m) => [
      m.createdAt.slice(0, 10),
      m.customer,
      m.type,
      m.invoiceNumber,
      m.baseUsd === null ? null : m.baseUsd.toFixed(2),
      m.percent,
      m.amountUsd.toFixed(2),
      m.status,
      m.type === 'adjustment' ? null : m.holdUntil.slice(0, 10),
      m.voidReason,
      m.note,
    ])
  );
}

// ── Soporte ──────────────────────────────────────────────────────────────────

const SUPPORT_SUBJECT_LABELS: Record<PartnerSupportSubject, string> = {
  attribution: 'Una atribución no quedó',
  commission: 'Una comisión no cuadra',
  payout: 'Un pago no llegó',
  taxDocument: 'Duda sobre el documento fiscal',
  other: 'Otro',
};

export interface SupportMail {
  subject: string;
  html: string;
  replyTo: string;
}

/** El correo interno de soporte (asunto con el código del socio; todo valor del usuario va escapado). */
export function buildPartnerSupportEmail(partner: Pick<ApprovedPartner, 'code' | 'displayName' | 'name' | 'email'>, subject: PartnerSupportSubject, message: string): Omit<SupportMail, 'replyTo'> {
  const label = SUPPORT_SUBJECT_LABELS[subject];
  const html = `
    <h2 style="color: #0c1014; font-size: 18px; margin: 0 0 16px;">Soporte de socios · ${escapeHtml(label)}</h2>
    <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
      <tr><td style="padding: 8px 0; color: #4b5753; width: 140px;">Código</td><td style="padding: 8px 0; color: #0c1014;"><strong>${escapeHtml(partner.code)}</strong></td></tr>
      <tr><td style="padding: 8px 0; color: #4b5753;">Socio</td><td style="padding: 8px 0; color: #0c1014;">${escapeHtml(partner.displayName)}</td></tr>
      <tr><td style="padding: 8px 0; color: #4b5753;">Usuario</td><td style="padding: 8px 0; color: #0c1014;">${escapeHtml(partner.name)} &lt;${escapeHtml(partner.email)}&gt;</td></tr>
    </table>
    <div style="margin-top: 16px; padding: 16px; background: #eef2f0; border-radius: 8px;">
      <p style="color: #0c1014; font-size: 14px; margin: 0; white-space: pre-wrap;">${escapeHtml(message)}</p>
    </div>
  `;
  return { subject: `[Socios ${stripLineBreaks(partner.code)}] ${label}`, html };
}

/** POST /api/partners/me/support: el formulario de soporte del panel; llega a CONTACT_RECIPIENT. */
export async function sendPartnerSupport(userId: string, body: unknown, send: (mail: SupportMail) => Promise<unknown>): Promise<void> {
  const parsed = partnerSupportSchema.safeParse(body);
  if (!parsed.success) throw new AppError(400, 'Invalid message', 'VALIDATION_ERROR');
  const partner = await requireApprovedPartner(userId);
  const mail = buildPartnerSupportEmail(partner, parsed.data.subject, parsed.data.message);
  try {
    await send({ ...mail, replyTo: partner.email });
  } catch (err) {
    console.error('[partners] Support email failed:', (err as Error).message);
    throw new AppError(502, 'Could not send the message', 'EMAIL_FAILED');
  }
}

// ── Conocimiento del agente de demo ──────────────────────────────────────────

/** Las páginas del sitio (inicio y precios) del idioma del socio que el agente todavía no tiene. */
export function missingDemoUrls(language: 'es' | 'en', existing: ReadonlyArray<string | null>): string[] {
  const have = new Set(existing.filter((u): u is string => !!u).map((u) => u.replace(/\/+$/, '')));
  return PARTNER_DEMO_KNOWLEDGE_URLS[language].filter((u) => !have.has(u.replace(/\/+$/, '')));
}

/**
 * Agrega al agente de demo del socio las páginas de inicio y de precios que le falten (sin borrar nada) y
 * encola su lectura. La usan la creación del agente de demo y "Actualizar conocimiento" del panel.
 * `enqueue` es la cola de scraping (inyectada para las pruebas).
 */
export async function addDemoKnowledge(
  agentId: string,
  orgId: string,
  language: 'es' | 'en',
  enqueue: (job: { fileId: string; agentId: string; organizationId: string; url: string }) => Promise<unknown>
): Promise<{ added: string[] }> {
  const existing = await query<{ source_url: string | null }>('SELECT source_url FROM knowledge_files WHERE agent_id = $1', [agentId]);
  const urls = missingDemoUrls(language, existing.rows.map((r) => r.source_url));
  const added: string[] = [];
  for (const url of urls) {
    const filename = new URL(url).pathname.split('/').pop() || 'gensmart.co';
    const ins = await query<{ id: string }>(
      `INSERT INTO knowledge_files (agent_id, filename, file_type, source_url, status, created_at, updated_at)
       VALUES ($1, $2, 'web', $3, 'processing', NOW(), NOW()) RETURNING id`,
      [agentId, filename, url]
    );
    const fileId = ins.rows[0]!.id;
    await enqueue({ fileId, agentId, organizationId: orgId, url }).catch(async (err: unknown) => {
      console.error('[partners] Failed to enqueue demo knowledge:', (err as Error).message);
      await query(
        `UPDATE knowledge_files SET status = 'error', error_message = $1, updated_at = NOW() WHERE id = $2`,
        ['Processing queue unavailable. Click reprocess to retry.', fileId]
      ).catch(() => undefined);
    });
    added.push(url);
  }
  return { added };
}

/** POST /api/partners/demo/:agentId/knowledge: "Actualizar conocimiento" (solo el socio dueño de esa demo). */
export async function refreshDemoKnowledge(
  userId: string,
  agentId: string,
  enqueue: Parameters<typeof addDemoKnowledge>[3]
): Promise<{ added: string[] }> {
  const partner = await requireApprovedPartner(userId);
  const r = await query<{ organization_id: string }>('SELECT organization_id FROM agents WHERE id = $1 AND partner_demo_of = $2', [agentId, partner.id]);
  const agent = r.rows[0];
  if (!agent) throw new AppError(404, 'Demo agent not found', 'NOT_FOUND');
  return addDemoKnowledge(agentId, agent.organization_id, partner.language, enqueue);
}

/** Al crear el agente de demo: inicio y precios en el idioma del socio. Nunca rompe la creación. */
export async function seedDemoKnowledge(
  agentId: string,
  orgId: string,
  partnerId: string,
  enqueue: Parameters<typeof addDemoKnowledge>[3]
): Promise<void> {
  try {
    const r = await query<{ language: 'es' | 'en' }>('SELECT language FROM partners WHERE id = $1', [partnerId]);
    await addDemoKnowledge(agentId, orgId, r.rows[0]?.language === 'en' ? 'en' : 'es', enqueue);
  } catch (err) {
    console.error('[partners] Could not seed demo knowledge:', (err as Error).message);
  }
}
