/**
 * web-65: Admin › Socios (solo `is_super_admin`, ver routes/admin-partners.ts).
 * - Lista y ficha del socio; aprobar, rechazar, suspender y reactivar (con el plan `partner` y el
 *   agente de demo, partner-plan.service.ts).
 * - Nivel y condiciones propias: aplican a las comisiones NUEVAS (las creadas no se recalculan).
 * - Anular una comisión (motivo) y ajustes manuales (suman o restan, con motivo).
 * - Alertas de reembolso parcial hasta que Admin las marca "Revisado".
 * - Corte de pagos: por socio, el total `approved` sin pagar; registrar un pago (transferencia) marca
 *   esas filas `paid`. Un total cero o negativo no se paga: se arrastra al siguiente corte.
 */
import {
  partnerAdjustmentSchema,
  partnerPayoutSchema,
  partnerStatusActionSchema,
  partnerTermsUpdateSchema,
  partnerVoidSchema,
  partnerTerms,
  PARTNER_PAYOUT_FILTERS,
  PARTNER_STATUSES,
  PARTNER_TIERS,
  type PartnerPayoutBlocker,
  type PartnerPayoutMethod,
  type PartnerAdminAction,
  type PartnerStatus,
  type PartnerTier,
} from '@gensmart/shared';
import { z } from 'zod';
import { getClient, query } from '../config/database';
import { AppError } from '../middleware/errorHandler';
import { applyApprovedPartnerPlan, leavePartnerPlan, partnerOrganizationId, type PartnerPlanOutcome } from './partner-plan.service';
import { partnerPayoutReadiness } from './partner-payout-setup.service';

// ── Lista ────────────────────────────────────────────────────────────────────

export const partnerListQuerySchema = z.object({
  status: z.enum(PARTNER_STATUSES).optional(),
  tier: z.enum(PARTNER_TIERS).optional(),
  q: z.string().trim().max(120).optional(),
  /** web-86: Falta documento / En revisión / Falta método de pago. */
  payout: z.enum(PARTNER_PAYOUT_FILTERS).optional(),
});

export interface AdminPartnerListItem {
  id: string;
  displayName: string;
  userName: string;
  userEmail: string;
  code: string;
  status: PartnerStatus;
  tier: PartnerTier;
  clicks: number;
  signups: number;
  payingCustomers: number;
  /** Comisión aprobada sin pagar (comisiones + bonos + ajustes). */
  approvedUnpaidUsd: number;
  openRefundAlerts: number;
  createdAt: string;
  /** web-86: qué falta para que salga su pago (vacío = listo). */
  payoutBlockers: PartnerPayoutBlocker[];
}

/** web-86: el formulario fiscal vigente y el método activo, como condiciones SQL del filtro. */
const TAX_STATUS_SQL = `(SELECT d.status FROM partner_documents d WHERE d.partner_id = p.id AND d.kind = 'tax_form' AND d.replaced_at IS NULL)`;
const HAS_METHOD_SQL = `EXISTS (SELECT 1 FROM partner_payout_methods m WHERE m.partner_id = p.id AND m.replaced_at IS NULL)`;

export async function listPartners(raw: unknown): Promise<AdminPartnerListItem[]> {
  const f = partnerListQuerySchema.parse(raw ?? {});
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.status) {
    params.push(f.status);
    where.push(`p.status = $${params.length}`);
  }
  if (f.tier) {
    params.push(f.tier);
    where.push(`p.tier = $${params.length}`);
  }
  if (f.q) {
    params.push(`%${f.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`);
    where.push(`(p.display_name ILIKE $${params.length} OR u.email ILIKE $${params.length} OR u.name ILIKE $${params.length} OR p.code ILIKE $${params.length})`);
  }
  if (f.payout === 'missing_document') where.push(`COALESCE(${TAX_STATUS_SQL}, 'rejected') = 'rejected'`);
  if (f.payout === 'in_review') where.push(`${TAX_STATUS_SQL} = 'in_review'`);
  if (f.payout === 'missing_method') where.push(`NOT ${HAS_METHOD_SQL}`);
  const r = await query<{
    id: string; display_name: string; user_name: string; user_email: string; code: string; status: PartnerStatus; tier: PartnerTier;
    clicks: string; signups: string; paying: string; approved_unpaid: string; open_alerts: string; created_at: Date;
  }>(
    `SELECT p.id, p.display_name, u.name AS user_name, u.email AS user_email, p.code, p.status, p.tier, p.created_at,
            (SELECT COUNT(*) FROM partner_clicks pc WHERE pc.partner_id = p.id) AS clicks,
            (SELECT COUNT(*) FROM organizations o WHERE o.referred_by_partner_id = p.id) AS signups,
            (SELECT COUNT(DISTINCT c.organization_id) FROM partner_commissions c
              WHERE c.partner_id = p.id AND c.kind = 'commission' AND c.invoice_number = 1 AND c.status <> 'voided') AS paying,
            (SELECT COALESCE(SUM(c.amount_usd), 0) FROM partner_commissions c WHERE c.partner_id = p.id AND c.status = 'approved') AS approved_unpaid,
            (SELECT COUNT(*) FROM partner_refund_alerts ra WHERE ra.partner_id = p.id AND ra.reviewed_at IS NULL) AS open_alerts
     FROM partners p JOIN users u ON u.id = p.user_id
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY (p.status = 'applied') DESC, p.created_at DESC
     LIMIT 500`,
    params
  );
  const readiness = await partnerPayoutReadiness(r.rows.map((row) => row.id));
  return r.rows.map((row) => ({
    id: row.id,
    displayName: row.display_name,
    userName: row.user_name,
    userEmail: row.user_email,
    code: row.code,
    status: row.status,
    tier: row.tier,
    clicks: Number(row.clicks),
    signups: Number(row.signups),
    payingCustomers: Number(row.paying),
    approvedUnpaidUsd: Number(row.approved_unpaid),
    openRefundAlerts: Number(row.open_alerts),
    createdAt: row.created_at.toISOString(),
    payoutBlockers: readiness.get(row.id)?.blockers ?? [],
  }));
}

/** Contador del menú: solicitudes nuevas (`applied`) y alertas de reembolso sin revisar. */
export async function partnerAdminCounts(): Promise<{ applied: number; refundAlerts: number }> {
  const r = await query<{ applied: string; alerts: string }>(
    `SELECT (SELECT COUNT(*) FROM partners WHERE status = 'applied') AS applied,
            (SELECT COUNT(*) FROM partner_refund_alerts WHERE reviewed_at IS NULL) AS alerts`
  );
  return { applied: Number(r.rows[0]?.applied ?? 0), refundAlerts: Number(r.rows[0]?.alerts ?? 0) };
}

// ── Ficha ────────────────────────────────────────────────────────────────────

export interface AdminRefundAlert {
  id: string;
  organizationId: string | null;
  organizationName: string;
  invoiceNumber: number | null;
  stripeInvoiceId: string;
  amountRefundedUsd: number;
  createdAt: string;
}

export interface AdminPartnerCommission {
  id: string;
  kind: 'commission' | 'bonus' | 'adjustment';
  status: 'pending' | 'approved' | 'paid' | 'voided';
  organizationId: string | null;
  organizationName: string;
  invoiceNumber: number | null;
  stripeInvoiceId: string | null;
  plan: string | null;
  percent: number | null;
  amountUsd: number;
  holdUntil: string;
  voidReason: string | null;
  note: string | null;
  payoutId: string | null;
  createdAt: string;
}

export interface AdminPartnerDetail {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  organizationId: string | null;
  organizationName: string | null;
  organizationPlan: string | null;
  code: string;
  status: PartnerStatus;
  statusReason: string | null;
  tier: PartnerTier;
  commissionPercent: number | null;
  commissionInvoices: number | null;
  effectiveTerms: { percent: number; invoices: number };
  displayName: string;
  country: string;
  website: string | null;
  promotionPlan: string;
  language: 'es' | 'en';
  termsVersion: string;
  termsAcceptedAt: string;
  signupFromPartners: boolean;
  approvedAt: string | null;
  statusChangedAt: string;
  createdAt: string;
  stats: { clicks: number; signups: number; payingCustomers: number };
  totals: Record<'pending' | 'approved' | 'paid' | 'voided', number>;
  referred: Array<{ id: string; name: string; plan: string; isSuspended: boolean; subscriptionStatus: string | null; paidInvoices: number; referredAt: string | null }>;
  commissions: AdminPartnerCommission[];
  refundAlerts: AdminRefundAlert[];
  payouts: Array<{ id: string; amountUsd: number; paidAt: string; reference: string; note: string | null; method: PartnerPayoutMethod | null; createdAt: string }>;
  directoryProfileId: string | null;
  demoAgent: { id: string; name: string; status: string } | null;
}

export async function getPartnerDetail(id: string): Promise<AdminPartnerDetail> {
  const r = await query<{
    id: string; user_id: string; user_name: string; user_email: string; code: string; status: PartnerStatus; status_reason: string | null;
    tier: PartnerTier; commission_percent: string | null; commission_invoices: number | null; display_name: string; country: string;
    website: string | null; promotion_plan: string; language: 'es' | 'en'; terms_version: string; terms_accepted_at: Date;
    signup_from_partners: boolean; approved_at: Date | null; status_changed_at: Date; created_at: Date;
  }>(
    `SELECT p.*, u.name AS user_name, u.email AS user_email FROM partners p JOIN users u ON u.id = p.user_id WHERE p.id = $1`,
    [id]
  );
  const p = r.rows[0];
  if (!p) throw new AppError(404, 'Partner not found', 'NOT_FOUND');

  const orgId = await partnerOrganizationId(id);
  const [org, stats, sums, referred, commissions, alerts, payouts, profile, demo] = await Promise.all([
    orgId ? query<{ name: string; plan: string }>('SELECT name, plan FROM organizations WHERE id = $1', [orgId]) : null,
    query<{ clicks: string; signups: string; paying: string }>(
      `SELECT (SELECT COUNT(*) FROM partner_clicks WHERE partner_id = $1) AS clicks,
              (SELECT COUNT(*) FROM organizations WHERE referred_by_partner_id = $1) AS signups,
              (SELECT COUNT(DISTINCT organization_id) FROM partner_commissions
                WHERE partner_id = $1 AND kind = 'commission' AND invoice_number = 1 AND status <> 'voided') AS paying`,
      [id]
    ),
    query<{ status: 'pending' | 'approved' | 'paid' | 'voided'; total: string }>(
      'SELECT status, COALESCE(SUM(amount_usd), 0) AS total FROM partner_commissions WHERE partner_id = $1 GROUP BY status',
      [id]
    ),
    query<{ id: string; name: string; plan: string; is_suspended: boolean; subscription_status: string | null; paid: string; referred_at: Date | null }>(
      `SELECT o.id, o.name, o.plan, o.is_suspended, o.subscription_status, o.referred_at,
              (SELECT COUNT(DISTINCT be.metadata->>'invoiceId') FROM billing_events be
                WHERE be.organization_id = o.id AND be.event_type = 'invoice.payment_succeeded' AND be.metadata->>'planInvoice' = 'true') AS paid
       FROM organizations o WHERE o.referred_by_partner_id = $1 ORDER BY o.referred_at DESC NULLS LAST LIMIT 500`,
      [id]
    ),
    query<{
      id: string; kind: AdminPartnerCommission['kind']; status: AdminPartnerCommission['status']; organization_id: string | null;
      organization_name: string; invoice_number: number | null; stripe_invoice_id: string | null; plan: string | null;
      percent: string | null; amount_usd: string; hold_until: Date; void_reason: string | null; admin_note: string | null;
      payout_id: string | null; created_at: Date;
    }>(
      `SELECT id, kind, status, organization_id, organization_name, invoice_number, stripe_invoice_id, plan, percent, amount_usd,
              hold_until, void_reason, admin_note, payout_id, created_at
       FROM partner_commissions WHERE partner_id = $1 ORDER BY created_at DESC, id DESC LIMIT 500`,
      [id]
    ),
    openRefundAlerts(id),
    query<{ id: string; amount_usd: string; paid_at: string; reference: string; note: string | null; method: PartnerPayoutMethod | null; created_at: Date }>(
      `SELECT id, amount_usd, to_char(paid_at, 'YYYY-MM-DD') AS paid_at, reference, note, method, created_at
       FROM partner_payouts WHERE partner_id = $1 ORDER BY paid_at DESC, created_at DESC`,
      [id]
    ),
    query<{ id: string }>('SELECT id FROM partner_directory_profiles WHERE partner_id = $1', [id]),
    query<{ id: string; name: string; status: string }>('SELECT id, name, status FROM agents WHERE partner_demo_of = $1', [id]),
  ]);

  const totals = { pending: 0, approved: 0, paid: 0, voided: 0 };
  for (const s of sums.rows) totals[s.status] = Number(s.total);
  const own = {
    commissionPercent: p.commission_percent === null ? null : Number(p.commission_percent),
    commissionInvoices: p.commission_invoices,
  };
  const eff = partnerTerms(own);

  return {
    id: p.id,
    userId: p.user_id,
    userName: p.user_name,
    userEmail: p.user_email,
    organizationId: orgId,
    organizationName: org?.rows[0]?.name ?? null,
    organizationPlan: org?.rows[0]?.plan ?? null,
    code: p.code,
    status: p.status,
    statusReason: p.status_reason,
    tier: p.tier,
    ...own,
    effectiveTerms: { percent: eff.percent, invoices: eff.invoices },
    displayName: p.display_name,
    country: p.country,
    website: p.website,
    promotionPlan: p.promotion_plan,
    language: p.language,
    termsVersion: p.terms_version,
    termsAcceptedAt: p.terms_accepted_at.toISOString(),
    signupFromPartners: p.signup_from_partners,
    approvedAt: p.approved_at?.toISOString() ?? null,
    statusChangedAt: p.status_changed_at.toISOString(),
    createdAt: p.created_at.toISOString(),
    stats: {
      clicks: Number(stats.rows[0]?.clicks ?? 0),
      signups: Number(stats.rows[0]?.signups ?? 0),
      payingCustomers: Number(stats.rows[0]?.paying ?? 0),
    },
    totals,
    referred: referred.rows.map((o) => ({
      id: o.id,
      name: o.name,
      plan: o.plan,
      isSuspended: o.is_suspended,
      subscriptionStatus: o.subscription_status,
      paidInvoices: Number(o.paid),
      referredAt: o.referred_at?.toISOString() ?? null,
    })),
    commissions: commissions.rows.map((c) => ({
      id: c.id,
      kind: c.kind,
      status: c.status,
      organizationId: c.organization_id,
      organizationName: c.organization_name,
      invoiceNumber: c.invoice_number,
      stripeInvoiceId: c.stripe_invoice_id,
      plan: c.plan,
      percent: c.percent === null ? null : Number(c.percent),
      amountUsd: Number(c.amount_usd),
      holdUntil: c.hold_until.toISOString(),
      voidReason: c.void_reason,
      note: c.admin_note,
      payoutId: c.payout_id,
      createdAt: c.created_at.toISOString(),
    })),
    refundAlerts: alerts,
    payouts: payouts.rows.map((x) => ({
      id: x.id,
      amountUsd: Number(x.amount_usd),
      paidAt: x.paid_at,
      reference: x.reference,
      note: x.note,
      method: x.method,
      createdAt: x.created_at.toISOString(),
    })),
    directoryProfileId: profile.rows[0]?.id ?? null,
    demoAgent: demo.rows[0] ?? null,
  };
}

async function openRefundAlerts(partnerId: string | null): Promise<AdminRefundAlert[]> {
  const r = await query<{
    id: string; organization_id: string | null; organization_name: string; invoice_number: number | null;
    stripe_invoice_id: string; amount_refunded_usd: string; created_at: Date; partner_id: string;
  }>(
    `SELECT id, partner_id, organization_id, organization_name, invoice_number, stripe_invoice_id, amount_refunded_usd, created_at
     FROM partner_refund_alerts WHERE reviewed_at IS NULL AND ($1::uuid IS NULL OR partner_id = $1) ORDER BY created_at DESC`,
    [partnerId]
  );
  return r.rows.map((a) => ({
    id: a.id,
    organizationId: a.organization_id,
    organizationName: a.organization_name,
    invoiceNumber: a.invoice_number,
    stripeInvoiceId: a.stripe_invoice_id,
    amountRefundedUsd: Number(a.amount_refunded_usd),
    createdAt: a.created_at.toISOString(),
  }));
}

// ── Estado ───────────────────────────────────────────────────────────────────

/** De qué estado se puede pasar con cada acción. */
const TRANSITIONS: Record<PartnerAdminAction, { from: readonly PartnerStatus[]; to: PartnerStatus }> = {
  approve: { from: ['applied'], to: 'approved' },
  reject: { from: ['applied'], to: 'rejected' },
  suspend: { from: ['approved'], to: 'suspended' },
  reactivate: { from: ['suspended', 'rejected'], to: 'approved' },
};

export interface StatusMailer {
  approved(to: { email: string; name: string; language: 'es' | 'en' }, code: string): Promise<void>;
  rejected(to: { email: string; name: string; language: 'es' | 'en' }, reason: string | null): Promise<void>;
}

export interface StatusChangeResult {
  status: PartnerStatus;
  plan: PartnerPlanOutcome | null;
  demoPaused: boolean;
  leftPartnerPlan: boolean;
}

/**
 * Aprobar / rechazar / suspender / reactivar. Aprobar y reactivar aplican el plan `partner` si hace falta;
 * rechazar y suspender pausan el agente de demo, quitan `partner` y despublican su ficha del directorio.
 * El correo (aprobado o rechazado) sale después de guardar; si falla, el cambio se queda.
 */
export async function setPartnerStatus(id: string, body: unknown, mailer: StatusMailer): Promise<StatusChangeResult> {
  const { action, reason } = partnerStatusActionSchema.parse(body);
  const t = TRANSITIONS[action];
  const client = await getClient();
  let result: StatusChangeResult;
  let mailTo: { email: string; name: string; language: 'es' | 'en'; code: string } | null = null;
  try {
    await client.query('BEGIN');
    const cur = (
      await client.query<{ status: PartnerStatus; email: string; name: string; language: 'es' | 'en'; code: string }>(
        'SELECT p.status, u.email, u.name, p.language, p.code FROM partners p JOIN users u ON u.id = p.user_id WHERE p.id = $1 FOR UPDATE OF p',
        [id]
      )
    ).rows[0];
    if (!cur) throw new AppError(404, 'Partner not found', 'NOT_FOUND');
    if (!t.from.includes(cur.status)) {
      throw new AppError(409, `Cannot ${action} a partner that is ${cur.status}`, 'INVALID_TRANSITION', { status: cur.status });
    }
    await client.query(
      `UPDATE partners SET status = $2, status_reason = NULLIF($3, ''), status_changed_at = NOW(),
              approved_at = CASE WHEN $2 = 'approved' AND approved_at IS NULL THEN NOW() ELSE approved_at END,
              updated_at = NOW()
       WHERE id = $1`,
      [id, t.to, reason]
    );
    if (t.to === 'approved') {
      const plan = await applyApprovedPartnerPlan(id, client);
      result = { status: t.to, plan, demoPaused: false, leftPartnerPlan: false };
    } else {
      const left = await leavePartnerPlan(id, client);
      await client.query('UPDATE partner_directory_profiles SET published = false, updated_at = NOW() WHERE partner_id = $1', [id]);
      result = { status: t.to, plan: null, ...left };
    }
    await client.query('COMMIT');
    mailTo = { email: cur.email, name: cur.name, language: cur.language, code: cur.code };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  if (mailTo && action === 'approve') {
    await mailer.approved(mailTo, mailTo.code).catch((err) => console.error('[partners] Approved email failed:', (err as Error).message));
  }
  if (mailTo && action === 'reject') {
    await mailer.rejected(mailTo, reason || null).catch((err) => console.error('[partners] Rejected email failed:', (err as Error).message));
  }
  return result;
}

// ── Nivel y condiciones ──────────────────────────────────────────────────────

/** Aplica a las comisiones NUEVAS: las creadas guardan su porcentaje y no se recalculan. */
export async function setPartnerTerms(id: string, body: unknown): Promise<void> {
  const v = partnerTermsUpdateSchema.parse(body);
  const r = await query(
    `UPDATE partners SET tier = $2, commission_percent = $3, commission_invoices = $4, updated_at = NOW() WHERE id = $1`,
    [id, v.tier, v.commissionPercent, v.commissionInvoices]
  );
  if (!r.rowCount) throw new AppError(404, 'Partner not found', 'NOT_FOUND');
}

// ── Anular y ajustar ─────────────────────────────────────────────────────────

/** Anula una comisión, bono o ajuste que todavía no se pagó. */
export async function voidCommission(partnerId: string, commissionId: string, body: unknown, adminId: string): Promise<void> {
  const { note } = partnerVoidSchema.parse(body);
  const r = await query(
    `UPDATE partner_commissions
     SET status = 'voided', void_reason = 'admin', admin_note = $3, created_by = COALESCE(created_by, $4), voided_at = NOW(), updated_at = NOW()
     WHERE id = $1 AND partner_id = $2 AND status IN ('pending', 'approved')`,
    [commissionId, partnerId, note, adminId]
  );
  if (!r.rowCount) {
    const exists = await query<{ status: string }>('SELECT status FROM partner_commissions WHERE id = $1 AND partner_id = $2', [commissionId, partnerId]);
    if (!exists.rows[0]) throw new AppError(404, 'Commission not found', 'NOT_FOUND');
    throw new AppError(409, 'Only a pending or approved commission can be voided', 'INVALID_TRANSITION', { status: exists.rows[0].status });
  }
}

/** Ajuste manual (suma o resta): entra aprobado y va en el siguiente corte. */
export async function addAdjustment(partnerId: string, body: unknown, adminId: string): Promise<{ id: string }> {
  const { amountUsd, note } = partnerAdjustmentSchema.parse(body);
  const exists = await query('SELECT 1 FROM partners WHERE id = $1', [partnerId]);
  if (!exists.rowCount) throw new AppError(404, 'Partner not found', 'NOT_FOUND');
  const r = await query<{ id: string }>(
    `INSERT INTO partner_commissions
       (partner_id, organization_id, organization_name, kind, amount_usd, status, hold_until, approved_at, admin_note, created_by, created_at, updated_at)
     VALUES ($1, NULL, '', 'adjustment', $2, 'approved', NOW(), NOW(), $3, $4, NOW(), NOW())
     RETURNING id`,
    [partnerId, amountUsd.toFixed(2), note, adminId]
  );
  return { id: r.rows[0]!.id };
}

export async function reviewRefundAlert(partnerId: string, alertId: string, adminId: string): Promise<void> {
  const r = await query(
    `UPDATE partner_refund_alerts SET reviewed_at = NOW(), reviewed_by = $3, updated_at = NOW()
     WHERE id = $1 AND partner_id = $2 AND reviewed_at IS NULL`,
    [alertId, partnerId, adminId]
  );
  if (!r.rowCount) throw new AppError(404, 'Alert not found', 'NOT_FOUND');
}

// ── Corte de pagos ───────────────────────────────────────────────────────────

export interface PayoutCutRow {
  partnerId: string;
  displayName: string;
  userEmail: string;
  code: string;
  status: PartnerStatus;
  commissionsUsd: number;
  bonusesUsd: number;
  adjustmentsUsd: number;
  totalUsd: number;
  items: number;
  /** false con total cero o negativo (se arrastra al siguiente) o si falta algo de `payoutBlockers`. */
  payable: boolean;
  openRefundAlerts: number;
  /** web-86: sin documento fiscal aprobado o sin método de pago no sale el pago (se acumula). */
  payoutBlockers: PartnerPayoutBlocker[];
  /** web-86: el método activo (para saber por dónde pagar). */
  method: PartnerPayoutMethod | null;
}

export async function payoutCut(): Promise<{ rows: PayoutCutRow[]; refundAlerts: Array<AdminRefundAlert & { partnerId: string; partnerName: string }> }> {
  const r = await query<{
    partner_id: string; display_name: string; email: string; code: string; status: PartnerStatus;
    commissions: string; bonuses: string; adjustments: string; total: string; items: string; open_alerts: string;
  }>(
    `SELECT p.id AS partner_id, p.display_name, u.email, p.code, p.status,
            COALESCE(SUM(c.amount_usd) FILTER (WHERE c.kind = 'commission'), 0) AS commissions,
            COALESCE(SUM(c.amount_usd) FILTER (WHERE c.kind = 'bonus'), 0) AS bonuses,
            COALESCE(SUM(c.amount_usd) FILTER (WHERE c.kind = 'adjustment'), 0) AS adjustments,
            COALESCE(SUM(c.amount_usd), 0) AS total, COUNT(c.id) AS items,
            (SELECT COUNT(*) FROM partner_refund_alerts ra WHERE ra.partner_id = p.id AND ra.reviewed_at IS NULL) AS open_alerts
     FROM partner_commissions c JOIN partners p ON p.id = c.partner_id JOIN users u ON u.id = p.user_id
     WHERE c.status = 'approved'
     GROUP BY p.id, u.email
     ORDER BY SUM(c.amount_usd) DESC, p.display_name`
  );
  const alertsRes = await query<{ partner_id: string; display_name: string }>(
    `SELECT DISTINCT ra.partner_id, p.display_name FROM partner_refund_alerts ra JOIN partners p ON p.id = ra.partner_id WHERE ra.reviewed_at IS NULL`
  );
  const names = new Map(alertsRes.rows.map((a) => [a.partner_id, a.display_name]));
  const readiness = await partnerPayoutReadiness(r.rows.map((x) => x.partner_id));
  const alerts = (await openRefundAlertsWithPartner()).map((a) => ({ ...a, partnerName: names.get(a.partnerId) ?? '' }));
  return {
    rows: r.rows.map((x) => {
      const total = Number(x.total);
      const ready = readiness.get(x.partner_id);
      const blockers = ready?.blockers ?? ['missing_document', 'missing_method'];
      return {
        partnerId: x.partner_id,
        displayName: x.display_name,
        userEmail: x.email,
        code: x.code,
        status: x.status,
        commissionsUsd: Number(x.commissions),
        bonusesUsd: Number(x.bonuses),
        adjustmentsUsd: Number(x.adjustments),
        totalUsd: total,
        items: Number(x.items),
        payable: total > 0 && blockers.length === 0,
        openRefundAlerts: Number(x.open_alerts),
        payoutBlockers: blockers,
        method: ready?.method ?? null,
      };
    }),
    refundAlerts: alerts,
  };
}

async function openRefundAlertsWithPartner(): Promise<Array<AdminRefundAlert & { partnerId: string }>> {
  const r = await query<{
    id: string; partner_id: string; organization_id: string | null; organization_name: string; invoice_number: number | null;
    stripe_invoice_id: string; amount_refunded_usd: string; created_at: Date;
  }>(
    `SELECT id, partner_id, organization_id, organization_name, invoice_number, stripe_invoice_id, amount_refunded_usd, created_at
     FROM partner_refund_alerts WHERE reviewed_at IS NULL ORDER BY created_at DESC`
  );
  return r.rows.map((a) => ({
    id: a.id,
    partnerId: a.partner_id,
    organizationId: a.organization_id,
    organizationName: a.organization_name,
    invoiceNumber: a.invoice_number,
    stripeInvoiceId: a.stripe_invoice_id,
    amountRefundedUsd: Number(a.amount_refunded_usd),
    createdAt: a.created_at.toISOString(),
  }));
}

/** CSV del corte (una fila por socio). Montos con punto decimal y 2 decimales. */
export async function payoutCutCsv(): Promise<string> {
  const { rows } = await payoutCut();
  const esc = (v: string): string => {
    // Evita que una hoja de cálculo ejecute una fórmula
    const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const header = ['partner', 'email', 'code', 'status', 'commissions_usd', 'bonuses_usd', 'adjustments_usd', 'total_usd', 'items', 'payable', 'method', 'blocked_by'];
  const lines = rows.map((r) =>
    [
      esc(r.displayName),
      esc(r.userEmail),
      r.code,
      r.status,
      r.commissionsUsd.toFixed(2),
      r.bonusesUsd.toFixed(2),
      r.adjustmentsUsd.toFixed(2),
      r.totalUsd.toFixed(2),
      String(r.items),
      r.payable ? 'yes' : 'no',
      r.method ?? '',
      r.payoutBlockers.join(' '),
    ].join(',')
  );
  return [header.join(','), ...lines].join('\n') + '\n';
}

export interface PayoutMailer {
  paid(
    to: { email: string; name: string; language: 'es' | 'en' },
    payout: { amountUsd: number; paidAt: string; reference: string; method: PartnerPayoutMethod | null }
  ): Promise<void>;
}

/**
 * Registrar un pago: el monto tiene que ser exactamente el total `approved` sin pagar del socio (si no,
 * 409 `AMOUNT_MISMATCH` con el total). Crea `partner_payouts` y marca esas filas `paid` en una transacción
 * con las filas bloqueadas, así un segundo pago del mismo corte no encuentra nada que pagar.
 */
export async function registerPayout(partnerId: string, body: unknown, adminId: string, mailer: PayoutMailer): Promise<{ id: string; amountUsd: number; items: number }> {
  const v = partnerPayoutSchema.parse(body);
  const client = await getClient();
  let out: { id: string; amountUsd: number; items: number };
  let mailTo: { email: string; name: string; language: 'es' | 'en' } | null = null;
  let method: PartnerPayoutMethod | null = null;
  try {
    await client.query('BEGIN');
    const partner = (
      await client.query<{ email: string; name: string; language: 'es' | 'en' }>(
        'SELECT u.email, u.name, p.language FROM partners p JOIN users u ON u.id = p.user_id WHERE p.id = $1 FOR UPDATE OF p',
        [partnerId]
      )
    ).rows[0];
    if (!partner) throw new AppError(404, 'Partner not found', 'NOT_FOUND');
    // web-86: sin documento fiscal aprobado o sin método de pago no sale el pago; lo aprobado sigue acumulado
    const ready = (await partnerPayoutReadiness([partnerId], client)).get(partnerId);
    if (!ready || ready.blockers.length) {
      throw new AppError(409, 'Payout blocked: approved tax document and payout method required', 'PAYOUT_NOT_READY', {
        blockers: ready?.blockers ?? ['missing_document', 'missing_method'],
      });
    }
    method = ready.method;
    const rows = await client.query<{ id: string; amount_usd: string }>(
      `SELECT id, amount_usd FROM partner_commissions WHERE partner_id = $1 AND status = 'approved' FOR UPDATE`,
      [partnerId]
    );
    const totalCents = rows.rows.reduce((acc, r) => acc + Math.round(Number(r.amount_usd) * 100), 0);
    if (totalCents <= 0) {
      throw new AppError(409, 'Nothing to pay: the total is zero or negative and carries over', 'NOTHING_TO_PAY', { totalUsd: totalCents / 100 });
    }
    if (Math.round(v.amountUsd * 100) !== totalCents) {
      throw new AppError(409, 'The amount must be the approved total', 'AMOUNT_MISMATCH', { totalUsd: totalCents / 100 });
    }
    const payout = await client.query<{ id: string }>(
      `INSERT INTO partner_payouts (partner_id, amount_usd, paid_at, reference, note, created_by, method)
       VALUES ($1, $2, $3, $4, NULLIF($5, ''), $6, $7) RETURNING id`,
      [partnerId, (totalCents / 100).toFixed(2), v.paidAt, v.reference, v.note, adminId, method]
    );
    const payoutId = payout.rows[0]!.id;
    await client.query(
      `UPDATE partner_commissions SET status = 'paid', paid_at = $2::date, payout_id = $3, updated_at = NOW()
       WHERE id = ANY($1::uuid[])`,
      [rows.rows.map((r) => r.id), v.paidAt, payoutId]
    );
    await client.query('COMMIT');
    out = { id: payoutId, amountUsd: totalCents / 100, items: rows.rows.length };
    mailTo = partner;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  await notifyPayoutOnce(out.id, mailTo, { amountUsd: out.amountUsd, paidAt: v.paidAt, reference: v.reference, method }, mailer);
  return out;
}

/**
 * web-86: el correo del pago sale una sola vez por pago: se reclama `notified_at` (solo si está vacío) y
 * después se envía. Si el envío falla se libera, para no marcar como avisado un correo que no salió.
 */
export async function notifyPayoutOnce(
  payoutId: string,
  to: { email: string; name: string; language: 'es' | 'en' },
  payout: { amountUsd: number; paidAt: string; reference: string; method: PartnerPayoutMethod | null },
  mailer: PayoutMailer
): Promise<boolean> {
  const claim = await query('UPDATE partner_payouts SET notified_at = NOW() WHERE id = $1 AND notified_at IS NULL RETURNING id', [payoutId]);
  if (!claim.rowCount) return false;
  try {
    await mailer.paid(to, payout);
    return true;
  } catch (err) {
    console.error('[partners] Payout email failed:', (err as Error).message);
    await query('UPDATE partner_payouts SET notified_at = NULL WHERE id = $1', [payoutId]).catch(() => undefined);
    return false;
  }
}
