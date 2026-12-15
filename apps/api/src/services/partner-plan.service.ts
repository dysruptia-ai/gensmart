/**
 * web-65: el plan interno `partner` y el agente de demo frente al estado del socio.
 *
 * La organización del socio es la de su usuario (`users.organization_id`) cuando el usuario es su
 * dueño (`user_organizations.role = 'owner'`). Reglas:
 * - Aprobar: si la organización no tiene suscripción de Stripe activa ni una prueba vigente, pasa a
 *   `partner` (activa, sin cobro). Con suscripción no se toca. Con prueba vigente la conserva hasta que
 *   venza; entonces `expireTrials` la pasa a `partner` en lugar de suspenderla.
 * - Comprar un plan: el webhook escribe el plan pagado (`updateOrgSubscription`), que reemplaza a `partner`.
 * - Cancelar: si el dueño sigue aprobado, vuelve a `partner` en lugar de suspenderse.
 * - Rechazar, suspender o dejar el programa: el agente de demo se pausa (borrador, no se borra) y, si la
 *   organización estaba en `partner`, vuelve a su plan anterior suspendida (como una prueba vencida).
 */
import type { PoolClient } from 'pg';
import { PARTNER_PLAN_ID } from '@gensmart/shared';
import { query } from '../config/database';
import { emitToFamily, syncSubAccountsFromParent } from './billing-family.service';

type Db = Pick<PoolClient, 'query'>;
const defaultDb: Db = { query: query as unknown as Db['query'] };

/** SQL: la organización `alias` tiene un dueño que es socio aprobado. */
export function approvedPartnerOwnerSql(alias: string): string {
  return `EXISTS (
    SELECT 1 FROM partners p
    JOIN user_organizations uo ON uo.user_id = p.user_id AND uo.role = 'owner'
    WHERE uo.organization_id = ${alias}.id AND p.status = 'approved'
  )`;
}

/** Organización del socio (la de su usuario, si es su dueño), o null. */
export async function partnerOrganizationId(partnerId: string, db: Db = defaultDb): Promise<string | null> {
  const r = await db.query<{ organization_id: string }>(
    `SELECT u.organization_id FROM partners p
     JOIN users u ON u.id = p.user_id
     JOIN user_organizations uo ON uo.user_id = u.id AND uo.organization_id = u.organization_id AND uo.role = 'owner'
     WHERE p.id = $1`,
    [partnerId]
  );
  return r.rows[0]?.organization_id ?? null;
}

export type PartnerPlanOutcome = 'to_partner' | 'kept_paid' | 'kept_trial' | 'kept_internal' | 'no_org' | 'already_partner';

/** Al aprobar (o reactivar) al socio. */
export async function applyApprovedPartnerPlan(partnerId: string, db: Db = defaultDb): Promise<PartnerPlanOutcome> {
  const orgId = await partnerOrganizationId(partnerId, db);
  if (!orgId) return 'no_org';
  const org = (
    await db.query<{ plan: string; stripe_subscription_id: string | null; subscription_status: string | null; trial_ends_at: string | null; billing_source?: string }>(
      'SELECT plan, stripe_subscription_id, subscription_status, trial_ends_at, billing_source FROM organizations WHERE id = $1 FOR UPDATE',
      [orgId]
    )
  ).rows[0];
  if (!org) return 'no_org';
  if (org.plan === PARTNER_PLAN_ID) return 'already_partner';
  // web-88: una cuenta interna de GenSmart conserva su plan asignado
  if (org.billing_source === 'internal') return 'kept_internal';
  if (org.stripe_subscription_id && (org.subscription_status === 'active' || org.subscription_status === 'trialing')) return 'kept_paid';
  if (org.trial_ends_at && new Date(org.trial_ends_at).getTime() > Date.now()) return 'kept_trial';
  await toPartnerPlan(orgId, db);
  return 'to_partner';
}

/** Pasa la organización a `partner` (activa y sin cobro), guardando el plan que tenía. */
export async function toPartnerPlan(orgId: string, db: Db = defaultDb): Promise<void> {
  await db.query(
    `UPDATE organizations
     SET plan_before_partner = CASE WHEN plan = $2 THEN plan_before_partner ELSE plan END,
         plan = $2, is_suspended = false, trial_ends_at = NULL, subscription_status = 'active', updated_at = NOW()
     WHERE id = $1`,
    [orgId, PARTNER_PLAN_ID]
  );
  const childIds = await syncSubAccountsFromParent(orgId, db);
  await emitToFamily(orgId, 'org:reactivated', {}, childIds).catch(() => undefined);
}

/**
 * Al rechazar, suspender o sacar al socio del programa: pausa su agente de demo y, si la organización
 * estaba en `partner`, la devuelve a su plan anterior, suspendida (los avisos y el pago de siempre).
 */
export async function leavePartnerPlan(partnerId: string, db: Db = defaultDb): Promise<{ demoPaused: boolean; leftPartnerPlan: boolean }> {
  const paused = await db.query(
    `UPDATE agents SET status = 'draft', updated_at = NOW() WHERE partner_demo_of = $1 AND status <> 'draft'`,
    [partnerId]
  );
  const orgId = await partnerOrganizationId(partnerId, db);
  let left = false;
  if (orgId) {
    const r = await db.query(
      `UPDATE organizations
       SET plan = COALESCE(plan_before_partner, 'solo'), plan_before_partner = NULL, is_suspended = true,
           subscription_status = 'canceled', updated_at = NOW()
       WHERE id = $1 AND plan = $2`,
      [orgId, PARTNER_PLAN_ID]
    );
    left = (r.rowCount ?? 0) > 0;
    if (left) {
      const childIds = await syncSubAccountsFromParent(orgId, db);
      await emitToFamily(orgId, 'org:suspended', { reason: 'partner_left' }, childIds).catch(() => undefined);
    }
  }
  return { demoPaused: (paused.rowCount ?? 0) > 0, leftPartnerPlan: left };
}

/** ¿El dueño de esta organización es un socio aprobado? (cancelación y fin de la prueba). */
export async function orgOwnedByApprovedPartner(orgId: string, db: Db = defaultDb): Promise<boolean> {
  const r = await db.query<{ ok: boolean }>(`SELECT ${approvedPartnerOwnerSql('o')} AS ok FROM organizations o WHERE o.id = $1`, [orgId]);
  return !!r.rows[0]?.ok;
}

/**
 * Fin de la prueba (`expireTrials`, cada hora): las organizaciones cuyo dueño es socio aprobado pasan a
 * `partner` en lugar de suspenderse. Mismas condiciones que la suspensión (sin suscripción activa, no
 * subcuenta). Devuelve los ids.
 */
export async function moveExpiredPartnerTrials(db: Db = defaultDb): Promise<string[]> {
  const rows = await db.query<{ id: string }>(
    `SELECT id FROM organizations
     WHERE trial_ends_at IS NOT NULL AND trial_ends_at < NOW() AND is_suspended = false
       AND NOT (stripe_subscription_id IS NOT NULL AND subscription_status IN ('active', 'trialing'))
       AND NOT EXISTS (SELECT 1 FROM sub_accounts sa WHERE sa.child_organization_id = organizations.id)
       AND ${approvedPartnerOwnerSql('organizations')}`
  );
  const moved: string[] = [];
  for (const org of rows.rows) {
    try {
      await toPartnerPlan(org.id, db);
      moved.push(org.id);
    } catch (err) {
      console.error(`[trial-cron] Failed to move org ${org.id} to the partner plan:`, err);
    }
  }
  if (moved.length > 0) console.log(`[trial-cron] Moved ${moved.length} partner orgs to the partner plan:`, moved.join(', '));
  return moved;
}

/** Lo que la sesión necesita saber del socio (AuthTokens.user.partner). */
export interface PartnerSessionInfo {
  status: 'applied' | 'approved' | 'rejected' | 'suspended';
  /**
   * Al iniciar sesión o entrar a /dashboard va directo a Socios (0b y 0c): socio aprobado o en revisión,
   * dueño de la organización, y la organización suspendida, en `partner`, o registrada desde /partners y
   * todavía sin plan pagado.
   */
  home: boolean;
  /** En vez de los avisos de suspensión, el aviso tranquilo de socio (solo el socio, no los demás miembros). */
  calmNotice: boolean;
}

export async function partnerSessionInfo(userId: string, orgId: string, db: Db = defaultDb): Promise<PartnerSessionInfo | null> {
  const r = await db.query<{
    status: PartnerSessionInfo['status'];
    signup_from_partners: boolean;
    is_owner: boolean;
    is_suspended: boolean;
    plan: string;
    has_subscription: boolean;
  }>(
    `SELECT p.status, p.signup_from_partners,
            EXISTS (SELECT 1 FROM user_organizations uo JOIN users u ON u.id = uo.user_id
                    WHERE uo.user_id = p.user_id AND uo.organization_id = $2 AND uo.role = 'owner' AND u.organization_id = $2) AS is_owner,
            o.is_suspended, o.plan, (o.stripe_subscription_id IS NOT NULL) AS has_subscription
     FROM partners p JOIN organizations o ON o.id = $2
     WHERE p.user_id = $1`,
    [userId, orgId]
  );
  const p = r.rows[0];
  if (!p) return null;
  const active = p.is_owner && (p.status === 'applied' || p.status === 'approved');
  const noPaidPlan = p.is_suspended || p.plan === PARTNER_PLAN_ID;
  return {
    status: p.status,
    home: active && (noPaidPlan || (p.signup_from_partners && !p.has_subscription)),
    calmNotice: active && noPaidPlan,
  };
}
