/**
 * web-88: cuentas internas de GenSmart (sin cobro), p. ej. Dysruptia LLC.
 *
 * La marca es `organizations.billing_source = 'internal'` (columna de la migración 048, VARCHAR(20) sin
 * CHECK: hoy se usan `'stripe'` y `'tiendanube'`; no hace falta migración).
 *
 * - **Marcar** (Admin › Organizaciones › ficha, solo superadmin): solo desde `'stripe'`, nunca una
 *   subcuenta, y nunca con una suscripción de Stripe viva (se pregunta a Stripe: un `past_due` guardado
 *   puede seguir cobrando). En UNA sentencia: `billing_source = 'internal'`, el plan elegido, se limpian
 *   los datos de la suscripción guardados (`stripe_subscription_id`, `subscription_status` vuelve a su
 *   valor por defecto `'active'`, períodos y `cancel_at`), se quitan la prueba y la suspensión (como la
 *   asignación de plan) y se registra `admin_internal_account` en `billing_events`. El
 *   `stripe_customer_id` se conserva (las facturas viejas se siguen viendo).
 * - **Desmarcar**: vuelve a `'stripe'` con el mismo plan (queda en "Plan asignado").
 * - **Efectos**: estado `internal` en Admin (`SQL_ORG_STATUS`), fuera de los KPI de Finanzas, sin
 *   cambiar de plan ni comprar paquetes, webhooks de suscripción solo registrados (con aviso al
 *   superadmin), sin comisión de socio. Los límites son los del plan asignado.
 */
import { ADMIN_PLANS, type AdminPlan } from './admin-plan.service';
import { isUuid } from './widget-input';

export const INTERNAL_BILLING_SOURCE = 'internal';
export const INTERNAL_AUDIT_EVENT = 'admin_internal_account';
/** Evento de Stripe de suscripción que llegó para una organización interna: solo se registra. */
export const INTERNAL_STRIPE_EVENT = 'internal_account_stripe_event';
export const DEFAULT_INTERNAL_PLAN: AdminPlan = 'enterprise';
export { ADMIN_PLANS };

/** Estados de Stripe en los que la suscripción ya no cobra. Cualquier otro (incluido `past_due`) sigue viva. */
const ENDED_STRIPE_STATUSES: ReadonlySet<string> = new Set(['canceled', 'incomplete_expired']);

export function stripeSubscriptionIsLive(status: string | null): boolean {
  return status !== null && !ENDED_STRIPE_STATUSES.has(status);
}

/**
 * Marca una organización como interna. $1 plan, $2 org id, $3 superadmin, $4 la suscripción que se
 * comprobó en Stripe (o NULL): si cambió entretanto (un webhook), no se toca nada y `updated` es false.
 */
export const SQL_MARK_INTERNAL = `WITH prev AS (
       SELECT id, plan, billing_source, is_suspended, (trial_ends_at IS NOT NULL) AS had_trial,
              stripe_subscription_id, subscription_status
         FROM organizations
        WHERE id = $2
        FOR UPDATE
     ),
     upd AS (
       UPDATE organizations o
          SET billing_source = 'internal', plan = $1,
              stripe_subscription_id = NULL, subscription_status = 'active',
              current_period_start = NULL, current_period_end = NULL, cancel_at = NULL,
              trial_ends_at = NULL, is_suspended = false, plan_before_partner = NULL,
              updated_at = NOW()
         FROM prev
        WHERE o.id = prev.id AND prev.billing_source = 'stripe'
          AND prev.stripe_subscription_id IS NOT DISTINCT FROM $4::text
       RETURNING o.id, o.is_suspended
     ),
     audit AS (
       INSERT INTO billing_events (organization_id, stripe_event_id, event_type, amount, metadata, created_at)
       SELECT prev.id, NULL, 'admin_internal_account', NULL,
              jsonb_build_object(
                'action', 'mark',
                'previous_plan', prev.plan,
                'new_plan', $1::text,
                'admin_user_id', $3::text,
                'cleared_subscription_id', prev.stripe_subscription_id,
                'cleared_subscription_status', prev.subscription_status,
                'was_suspended', prev.is_suspended,
                'had_trial', prev.had_trial
              ),
              NOW()
         FROM prev JOIN upd ON upd.id = prev.id
       RETURNING id
     )
SELECT prev.id, prev.plan AS previous_plan, prev.is_suspended AS was_suspended, prev.had_trial,
       COALESCE((SELECT is_suspended FROM upd), prev.is_suspended) AS now_suspended,
       EXISTS (SELECT 1 FROM upd) AS updated, (SELECT id FROM audit) AS audit_event_id
  FROM prev`;

/** Desmarca (vuelve a `'stripe'`, mismo plan). $1 org id, $2 superadmin. */
export const SQL_UNMARK_INTERNAL = `WITH prev AS (
       SELECT id, plan, billing_source FROM organizations WHERE id = $1 FOR UPDATE
     ),
     upd AS (
       UPDATE organizations o SET billing_source = 'stripe', updated_at = NOW()
         FROM prev WHERE o.id = prev.id AND prev.billing_source = 'internal'
       RETURNING o.id
     ),
     audit AS (
       INSERT INTO billing_events (organization_id, stripe_event_id, event_type, amount, metadata, created_at)
       SELECT prev.id, NULL, 'admin_internal_account', NULL,
              jsonb_build_object('action', 'unmark', 'plan', prev.plan, 'admin_user_id', $2::text), NOW()
         FROM prev JOIN upd ON upd.id = prev.id
       RETURNING id
     )
SELECT prev.id, prev.plan AS previous_plan, false AS was_suspended, false AS had_trial,
       EXISTS (SELECT 1 FROM upd) AS updated, (SELECT id FROM audit) AS audit_event_id
  FROM prev`;

export interface InternalOrgState {
  id: string;
  billingSource: string;
  stripeSubscriptionId: string | null;
  isSubAccount: boolean;
}

export interface InternalChangeRow {
  id: string;
  previous_plan: string;
  was_suspended: boolean;
  /** web-92: después del cambio (una suspensión manual de Admin la mantiene). Sin el campo: false. */
  now_suspended?: boolean;
  had_trial: boolean;
  updated: boolean;
  audit_event_id: string | null;
}

export interface InternalAccountDeps {
  load: (orgId: string) => Promise<InternalOrgState | null>;
  /** Estado actual de la suscripción en Stripe; null si Stripe no la tiene. Lanza si Stripe no responde. */
  stripeStatus: (subscriptionId: string) => Promise<string | null>;
  /** SQL_MARK_INTERNAL (+ subcuentas) en una transacción. */
  mark: (plan: AdminPlan, orgId: string, adminUserId: string, expectedSubId: string | null) => Promise<InternalChangeRow | null>;
  unmark: (orgId: string, adminUserId: string) => Promise<InternalChangeRow | null>;
  emitReactivated: (orgId: string) => void;
  log: { info: (msg: string) => void };
}

export type InternalOutcome =
  | { kind: 'not_found' }
  | { kind: 'sub_account' }
  | { kind: 'already'; internal: boolean }
  | { kind: 'not_stripe'; billingSource: string }
  | { kind: 'stripe_active'; status: string }
  | { kind: 'stripe_unreachable' }
  | { kind: 'conflict' }
  | { kind: 'ok'; internal: boolean; plan: string | null; reactivated: boolean };

export async function setInternalAccount(
  input: { orgId: string; internal: boolean; plan?: AdminPlan; adminUserId: string },
  deps: InternalAccountDeps
): Promise<InternalOutcome> {
  if (!isUuid(input.orgId)) return { kind: 'not_found' };
  const org = await deps.load(input.orgId);
  if (!org) return { kind: 'not_found' };
  if (org.isSubAccount) return { kind: 'sub_account' };

  if (!input.internal) {
    if (org.billingSource !== INTERNAL_BILLING_SOURCE) return { kind: 'already', internal: false };
    const row = await deps.unmark(org.id, input.adminUserId);
    if (!row) return { kind: 'not_found' };
    if (!row.updated) return { kind: 'conflict' };
    deps.log.info(`[admin] org ${org.id} unmarked as internal by admin ${input.adminUserId} (audit ${row.audit_event_id ?? 'none'})`);
    return { kind: 'ok', internal: false, plan: null, reactivated: false };
  }

  if (org.billingSource === INTERNAL_BILLING_SOURCE) return { kind: 'already', internal: true };
  if (org.billingSource !== 'stripe') return { kind: 'not_stripe', billingSource: org.billingSource };

  if (org.stripeSubscriptionId) {
    let status: string | null;
    try {
      status = await deps.stripeStatus(org.stripeSubscriptionId);
    } catch {
      return { kind: 'stripe_unreachable' };
    }
    if (stripeSubscriptionIsLive(status)) return { kind: 'stripe_active', status: status! };
  }

  const plan = input.plan ?? DEFAULT_INTERNAL_PLAN;
  const row = await deps.mark(plan, org.id, input.adminUserId, org.stripeSubscriptionId);
  if (!row) return { kind: 'not_found' };
  if (!row.updated) return { kind: 'conflict' };
  const reactivated = row.was_suspended === true && row.now_suspended !== true;
  if (reactivated) deps.emitReactivated(org.id);
  // Ids y planes: sin datos personales
  deps.log.info(
    `[admin] org ${org.id} marked as internal by admin ${input.adminUserId}: ${row.previous_plan} -> ${plan}` +
      ` (trial cleared: ${row.had_trial}, reactivated: ${reactivated}, audit ${row.audit_event_id ?? 'none'})`
  );
  return { kind: 'ok', internal: true, plan, reactivated };
}

/** Aviso al superadmin de un evento de Stripe para una organización interna (texto en español, como el de costo de IA). */
export function internalStripeEventText(orgName: string, eventType: string, eventId: string): { title: string; message: string } {
  return {
    title: `Evento de Stripe en una cuenta interna: ${orgName}`,
    message:
      `Llegó "${eventType}" (${eventId}) para "${orgName}", marcada como cuenta interna (sin cobro). ` +
      'Se registró sin cambiar el plan. Revisa en Stripe si alguien pagó por error.',
  };
}
