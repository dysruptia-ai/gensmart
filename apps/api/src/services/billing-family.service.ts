/**
 * web-60 (decisión 6): las subcuentas son de agencias que revenden. La madre paga su plan y ese plan
 * cubre a sus subcuentas.
 *
 * - **Familia** = la madre más sus subcuentas. Una organización sin enlace es su propia familia.
 * - La subcuenta **refleja** `plan`, `subscription_status` e `is_suspended` de la madre
 *   (`syncSubAccountsFromParent`), así que todo lo que lee el plan de la propia organización
 *   (modelos, herramientas, traspaso, canales, suspensión) ve el de la madre sin tocarlo.
 * - Los **topes** (mensajes, agentes, contactos y archivos) se cuentan sobre `orgIds` contra el plan
 *   de `billingOrgId`.
 */
import type { PoolClient } from 'pg';
import { systemQuery } from '../config/database';
import { withSystemContext } from '../config/rls-context';
import { redis } from '../config/redis';
import { getIO } from '../config/websocket';

export interface BillingFamily {
  /** La organización que paga: la madre, o la propia organización si no es subcuenta. */
  billingOrgId: string;
  /** La madre primero y luego sus subcuentas por fecha de creación. */
  orgIds: string[];
}

export const BILLING_FAMILY_TTL_SECONDS = 60;
/** La madre y sus subcuentas son organizaciones distintas: aquí se cruzan a propósito. */
const query = systemQuery('billing-family');

const cacheKey = (orgId: string): string => `billing-family:${orgId}`;

function parseCached(raw: string | null): BillingFamily | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<BillingFamily>;
    if (typeof v.billingOrgId === 'string' && Array.isArray(v.orgIds) && v.orgIds.every((x) => typeof x === 'string')) {
      return { billingOrgId: v.billingOrgId, orgIds: v.orgIds };
    }
  } catch {
    /* entrada rota: se vuelve a leer */
  }
  return null;
}

/** La familia de facturación de una organización, con caché corta en Redis (60 s). */
export async function billingFamily(orgId: string): Promise<BillingFamily> {
  try {
    const cached = parseCached(await redis.get(cacheKey(orgId)));
    if (cached) return cached;
  } catch {
    /* sin Redis se consulta la base */
  }
  const r = await query<{ billing_org_id: string; children: string[] | null }>(
    `WITH p AS (
       SELECT COALESCE(
         (SELECT parent_organization_id FROM sub_accounts WHERE child_organization_id = $1 LIMIT 1),
         $1::uuid
       ) AS id
     )
     SELECT p.id AS billing_org_id,
            ARRAY(SELECT child_organization_id FROM sub_accounts
                   WHERE parent_organization_id = p.id ORDER BY created_at ASC, id ASC) AS children
       FROM p`,
    [orgId]
  );
  const row = r.rows[0];
  const billingOrgId = row?.billing_org_id ?? orgId;
  const family: BillingFamily = { billingOrgId, orgIds: [billingOrgId, ...(row?.children ?? [])] };
  try {
    await redis.set(cacheKey(orgId), JSON.stringify(family), 'EX', BILLING_FAMILY_TTL_SECONDS);
  } catch {
    /* ignore */
  }
  return family;
}

/** Se llama al crear o borrar una subcuenta: la madre, la subcuenta y sus hermanas. */
export async function invalidateBillingFamily(orgIds: string[]): Promise<void> {
  const keys = [...new Set(orgIds)].map(cacheKey);
  if (keys.length === 0) return;
  try {
    await redis.del(...keys);
  } catch {
    /* ignore: vence sola en 60 s */
  }
}

export async function isSubAccount(orgId: string): Promise<boolean> {
  return (await billingFamily(orgId)).billingOrgId !== orgId;
}

type Runner = Pick<PoolClient, 'query'> | null | undefined;

/**
 * Copia `plan`, `subscription_status` e `is_suspended` de la madre a sus subcuentas (y deja
 * `trial_ends_at` en NULL). Con `client`, dentro de la transacción del escritor. Sin subcuentas no
 * cambia ninguna fila. Devuelve los ids de **todas** las subcuentas de esa madre.
 */
export async function syncSubAccountsFromParent(parentId: string, client?: Runner): Promise<string[]> {
  const sql = `WITH upd AS (
       UPDATE organizations c
          SET plan = p.plan,
              subscription_status = p.subscription_status,
              is_suspended = p.is_suspended,
              trial_ends_at = NULL,
              updated_at = NOW()
         FROM sub_accounts sa
         JOIN organizations p ON p.id = sa.parent_organization_id
        WHERE sa.parent_organization_id = $1
          AND c.id = sa.child_organization_id
          AND (c.plan IS DISTINCT FROM p.plan
               OR c.subscription_status IS DISTINCT FROM p.subscription_status
               OR c.is_suspended IS DISTINCT FROM p.is_suspended
               OR c.trial_ends_at IS NOT NULL)
       RETURNING c.id
     )
     SELECT child_organization_id AS id FROM sub_accounts WHERE parent_organization_id = $1
     UNION SELECT id FROM upd`;
  const r = client
    ? ((await withSystemContext('billing-family', () => client.query(sql, [parentId]))) as unknown as { rows: Array<{ id: string }> })
    : await query<{ id: string }>(sql, [parentId]);
  return r.rows.map((x) => x.id);
}

/** Las subcuentas de una organización, sin caché (para emitir eventos justo después de un cambio). */
export async function subAccountIds(parentId: string): Promise<string[]> {
  const r = await query<{ id: string }>(
    'SELECT child_organization_id AS id FROM sub_accounts WHERE parent_organization_id = $1',
    [parentId]
  );
  return r.rows.map((x) => x.id);
}

/**
 * Emite un evento a la sala de la organización y a la de cada subcuenta. `childIds` evita la
 * consulta cuando el llamador ya los tiene (por ejemplo, de `syncSubAccountsFromParent`).
 */
export async function emitToFamily(
  orgId: string,
  event: string,
  payload: Record<string, unknown>,
  childIds?: string[]
): Promise<void> {
  let children: string[] = childIds ?? [];
  if (!childIds) {
    try {
      children = await subAccountIds(orgId);
    } catch {
      children = [];
    }
  }
  let targets = [orgId, ...children];
  // web-92: `org:reactivated` solo a las que de verdad quedaron activas. Con una suspensión manual de
  // Admin, el trigger de la migración 112 deja `is_suspended = true` aunque el camino haya "reactivado".
  if (event === 'org:reactivated') {
    try {
      const r = await query<{ id: string }>('SELECT id FROM organizations WHERE id = ANY($1::uuid[]) AND NOT is_suspended', [targets]);
      const active = new Set(r.rows.map((x) => x.id));
      targets = targets.filter((id) => active.has(id));
    } catch {
      /* sin base: como antes */
    }
  }
  for (const id of targets) {
    try {
      getIO().to(`org:${id}`).emit(event, payload);
    } catch {
      /* WebSocket sin iniciar (tests, scripts) */
    }
  }
}
