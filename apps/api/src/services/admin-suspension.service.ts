/**
 * web-92: suspender y quitar la suspensión de una organización a mano, desde Admin (solo superadmin).
 *
 * - `is_suspended` sigue siendo la única compuerta (reply-gate, widget, entrenamiento, middleware/suspension).
 * - La suspensión manual se marca con `suspended_by_admin_at` (+ motivo interno y superadmin). Mientras
 *   esté puesta, el trigger `organizations_keep_admin_suspension` (migración 112) impide que cualquier
 *   otro camino (webhooks de Stripe, Cambiar plan, socios, cuenta interna, subcuentas) ponga
 *   `is_suspended = false`; lo que ese camino quería queda en `suspended_before_admin`.
 * - Quitarla deja `is_suspended` como estaría sin ella: `suspended_before_admin` (el estado de facturación
 *   por debajo) o, si la prueba venció mientras tanto sin un pago, suspendida por falta de pago (como el
 *   cron `expireTrials`, que se salta las cuentas ya suspendidas). Una subcuenta queda como su madre.
 * - No toca Stripe. Cada acción se registra en `billing_events` (`admin_suspend` / `admin_unsuspend`).
 */
import type { PoolClient } from 'pg';
import { isUuid } from './widget-input';

type Db = Pick<PoolClient, 'query'>;

export const SUSPENSION_REASON_MAX = 500;

/** $1 org id, $2 motivo, $3 superadmin. Sin efecto si ya tiene una suspensión manual. */
export const SQL_ADMIN_SUSPEND = `WITH prev AS (
       SELECT id, is_suspended, suspended_by_admin_at, stripe_subscription_id, subscription_status
         FROM organizations
        WHERE id = $1
        FOR UPDATE
     ),
     upd AS (
       UPDATE organizations o
          SET suspended_by_admin_at = NOW(), suspended_by_admin_reason = $2,
              suspended_by_admin_user_id = $3::uuid, suspended_before_admin = prev.is_suspended,
              is_suspended = true, updated_at = NOW()
         FROM prev
        WHERE o.id = prev.id AND prev.suspended_by_admin_at IS NULL
       RETURNING o.id
     ),
     audit AS (
       INSERT INTO billing_events (organization_id, stripe_event_id, event_type, amount, metadata, created_at)
       SELECT prev.id, NULL, 'admin_suspend', NULL,
              jsonb_build_object(
                'reason', $2::text,
                'admin_user_id', $3::text,
                'was_suspended', prev.is_suspended,
                'stripe_subscription_id', prev.stripe_subscription_id,
                'subscription_status', prev.subscription_status
              ),
              NOW()
         FROM prev JOIN upd ON upd.id = prev.id
       RETURNING id
     )
SELECT prev.id, prev.is_suspended AS was_suspended, EXISTS (SELECT 1 FROM upd) AS updated,
       (SELECT id FROM audit) AS audit_event_id
  FROM prev`;

/**
 * $1 org id, $2 superadmin. `trial_expired`: la prueba venció sin una suscripción sana (y no es subcuenta
 * ni cuenta interna): queda suspendida por falta de pago y se borra `trial_ends_at`, como en `expireTrials`.
 */
export const SQL_ADMIN_UNSUSPEND = `WITH prev AS (
       SELECT o.id, o.suspended_by_admin_at, o.suspended_by_admin_reason, o.suspended_before_admin,
              p.is_suspended AS parent_suspended,
              (o.trial_ends_at IS NOT NULL AND o.trial_ends_at < NOW()
               AND NOT (o.stripe_subscription_id IS NOT NULL AND o.subscription_status IN ('active', 'trialing'))
               AND o.billing_source <> 'internal' AND sa.child_organization_id IS NULL) AS trial_expired
         FROM organizations o
         LEFT JOIN sub_accounts sa ON sa.child_organization_id = o.id
         LEFT JOIN organizations p ON p.id = sa.parent_organization_id
        WHERE o.id = $1
        FOR UPDATE OF o
     ),
     upd AS (
       UPDATE organizations o
          SET suspended_by_admin_at = NULL, suspended_by_admin_reason = NULL,
              suspended_by_admin_user_id = NULL, suspended_before_admin = NULL,
              is_suspended = CASE
                WHEN prev.parent_suspended IS NOT NULL THEN prev.parent_suspended
                ELSE COALESCE(prev.suspended_before_admin, false) OR prev.trial_expired
              END,
              trial_ends_at = CASE WHEN prev.trial_expired THEN NULL ELSE o.trial_ends_at END,
              updated_at = NOW()
         FROM prev
        WHERE o.id = prev.id AND prev.suspended_by_admin_at IS NOT NULL
       RETURNING o.id, o.is_suspended
     ),
     audit AS (
       INSERT INTO billing_events (organization_id, stripe_event_id, event_type, amount, metadata, created_at)
       SELECT prev.id, NULL, 'admin_unsuspend', NULL,
              jsonb_build_object(
                'reason', prev.suspended_by_admin_reason,
                'admin_user_id', $2::text,
                'suspended_at', prev.suspended_by_admin_at,
                'still_suspended', upd.is_suspended,
                'billing_reason', CASE
                  WHEN NOT upd.is_suspended THEN NULL
                  WHEN prev.parent_suspended IS NOT NULL THEN 'parent'
                  WHEN prev.trial_expired THEN 'trial_expired'
                  ELSE 'billing'
                END
              ),
              NOW()
         FROM prev JOIN upd ON upd.id = prev.id
       RETURNING id
     )
SELECT prev.id, EXISTS (SELECT 1 FROM upd) AS updated, COALESCE((SELECT is_suspended FROM upd), true) AS still_suspended,
       prev.trial_expired, (prev.parent_suspended IS NOT NULL) AS is_sub_account,
       (SELECT id FROM audit) AS audit_event_id
  FROM prev`;

export interface SuspendRow {
  id: string;
  was_suspended: boolean;
  updated: boolean;
  audit_event_id: string | null;
}

export interface UnsuspendRow {
  id: string;
  updated: boolean;
  still_suspended: boolean;
  trial_expired: boolean;
  is_sub_account: boolean;
  audit_event_id: string | null;
}

export interface AdminSuspensionDeps {
  /** SQL_ADMIN_SUSPEND + subcuentas, en una transacción. null si la organización no existe. */
  suspend: (orgId: string, reason: string, adminUserId: string) => Promise<SuspendRow | null>;
  /** SQL_ADMIN_UNSUSPEND + subcuentas, en una transacción. null si la organización no existe. */
  unsuspend: (orgId: string, adminUserId: string) => Promise<UnsuspendRow | null>;
  /** Prueba vencida de un socio aprobado: pasa a `partner` en lugar de quedar suspendida (como expireTrials). */
  movePartnerTrial: (orgId: string) => Promise<boolean>;
  emit: (orgId: string, event: 'org:suspended' | 'org:reactivated', payload: Record<string, unknown>) => void;
  log: { info: (msg: string) => void };
}

export type SuspendOutcome =
  | { kind: 'not_found' }
  | { kind: 'invalid_reason' }
  | { kind: 'already' }
  | { kind: 'ok' };

export type UnsuspendOutcome =
  | { kind: 'not_found' }
  | { kind: 'not_suspended' }
  /** `stillSuspended`: la cuenta sigue suspendida por falta de pago (o por su madre). */
  | { kind: 'ok'; stillSuspended: boolean; billingReason: 'trial_expired' | 'billing' | 'parent' | null };

export function cleanReason(reason: unknown): string | null {
  if (typeof reason !== 'string') return null;
  const r = reason.trim();
  return r.length > 0 && r.length <= SUSPENSION_REASON_MAX ? r : null;
}

export async function suspendOrganization(
  input: { orgId: string; reason: unknown; adminUserId: string },
  deps: AdminSuspensionDeps
): Promise<SuspendOutcome> {
  if (!isUuid(input.orgId)) return { kind: 'not_found' };
  const reason = cleanReason(input.reason);
  if (!reason) return { kind: 'invalid_reason' };
  const row = await deps.suspend(input.orgId, reason, input.adminUserId);
  if (!row) return { kind: 'not_found' };
  if (!row.updated) return { kind: 'already' };
  // La madre y sus subcuentas lo notan en la web. El motivo es interno: no viaja al cliente.
  deps.emit(row.id, 'org:suspended', { reason: 'admin' });
  // Ids solamente: ni nombres ni el motivo en el log
  deps.log.info(`[admin] manual suspension org ${row.id} by admin ${input.adminUserId} (was suspended: ${row.was_suspended}, audit ${row.audit_event_id ?? 'none'})`);
  return { kind: 'ok' };
}

export async function unsuspendOrganization(
  input: { orgId: string; adminUserId: string },
  deps: AdminSuspensionDeps
): Promise<UnsuspendOutcome> {
  if (!isUuid(input.orgId)) return { kind: 'not_found' };
  const row = await deps.unsuspend(input.orgId, input.adminUserId);
  if (!row) return { kind: 'not_found' };
  if (!row.updated) return { kind: 'not_suspended' };

  let stillSuspended = row.still_suspended;
  if (stillSuspended && row.trial_expired && (await deps.movePartnerTrial(row.id))) stillSuspended = false;

  const billingReason: 'trial_expired' | 'billing' | 'parent' | null = !stillSuspended
    ? null
    : row.is_sub_account
      ? 'parent'
      : row.trial_expired
        ? 'trial_expired'
        : 'billing';
  // Sigue suspendida: la web cambia al aviso de falta de pago; si no, se reactiva
  if (stillSuspended) deps.emit(row.id, 'org:suspended', { reason: billingReason === 'trial_expired' ? 'trial_expired' : 'billing' });
  else deps.emit(row.id, 'org:reactivated', {});
  deps.log.info(`[admin] manual suspension lifted org ${row.id} by admin ${input.adminUserId} (still suspended: ${stillSuspended}, audit ${row.audit_event_id ?? 'none'})`);
  return { kind: 'ok', stillSuspended, billingReason };
}

/** Ejecuta un SQL de suspensión y sincroniza las subcuentas en la misma transacción. */
export async function runInFamilyTransaction<T extends { updated: boolean }>(
  getClient: () => Promise<PoolClient>,
  sql: string,
  params: unknown[],
  orgId: string,
  sync: (parentId: string, client: Db) => Promise<string[]>
): Promise<T | null> {
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const r = await client.query<T & Record<string, unknown>>(sql, params);
    const row = r.rows[0] ?? null;
    if (row?.updated) await sync(orgId, client);
    await client.query('COMMIT');
    return row;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
