/**
 * web-110: pedidos pagados en las tiendas en línea conectadas (`store_orders`). Hoy solo llega Tiendanube;
 * otra tienda solo tiene que resolver su organización y llamar a `recordPaidStoreOrder`.
 * Solo se guardan los pedidos de quien ya es contacto: GenSmart no es el registro de ventas de la tienda.
 */
import { query, systemQuery } from '../config/database';
import { getOrgTimezone } from './conversation-events.service';
import { phoneCountryOfTimezone, phoneDigits, samePhone } from './phone-match';
import { decryptHeaders, type EncryptedHeader } from './mcp-headers.service';
import { GOAL_ORDER_DAYS } from './proactive-goal.service';
import { systemScoped } from '../config/rls-context';

/** Plataformas cuyos pedidos llegan a `store_orders`. */
export type StorePlatform = 'tiendanube';

export type StoreOrganization =
  | { kind: 'found'; organizationId: string }
  | { kind: 'none' }
  /** La misma tienda en varias organizaciones: no se adivina de quién es el pedido. */
  | { kind: 'ambiguous'; organizationIds: string[] };

/**
 * La organización de una tienda Tiendanube: la que se cobra por Tiendanube o la que la conectó en un agente
 * (herramienta MCP, id de la tienda cifrado en el header X-Store-ID). Las conexiones apagadas solo cuentan si
 * no hay ninguna otra.
 */
async function findTiendanubeOrganizationUnscoped(storeId: string): Promise<StoreOrganization> {
  const [billing, tools] = await Promise.all([
    query<{ id: string }>(`SELECT id FROM organizations WHERE billing_source = 'tiendanube' AND external_subscription_id = $1`, [storeId]),
    query<{ organization_id: string; is_enabled: boolean; headers: EncryptedHeader[] | null }>(
      `SELECT a.organization_id, t.is_enabled, t.config->'headers' AS headers
       FROM agent_tools t JOIN agents a ON a.id = t.agent_id
       WHERE t.type = 'mcp' AND t.config->>'providerId' = 'tiendanube'`
    ),
  ]);
  const connected = tools.rows.filter((t) => {
    // Solo ese header: los demás no hacen falta
    const header = (Array.isArray(t.headers) ? t.headers : []).filter((h) => h?.key?.toLowerCase() === 'x-store-id');
    return Object.values(decryptHeaders(header)).some((v) => v.trim() === storeId);
  });
  const active = new Set([...billing.rows.map((o) => o.id), ...connected.filter((t) => t.is_enabled).map((t) => t.organization_id)]);
  const ids = [...(active.size > 0 ? active : new Set(connected.map((t) => t.organization_id)))];
  if (ids.length === 0) return { kind: 'none' };
  return ids.length === 1 ? { kind: 'found', organizationId: ids[0]! } : { kind: 'ambiguous', organizationIds: ids };
}

/** web-111: busca de qué organización es una tienda */
export const findTiendanubeOrganization = systemScoped('webhook-lookup', findTiendanubeOrganizationUnscoped);

/** Todos los contactos de la organización con ese correo o teléfono (uno por canal), el más reciente primero. */
export async function findContactsOfBuyer(
  organizationId: string,
  buyer: { email?: string | null; phone?: string | null }
): Promise<Array<{ id: string; funnel_stage: string | null }>> {
  const email = buyer.email?.trim().toLowerCase() || null;
  const digits = phoneDigits(buyer.phone ?? '');
  const tail = digits.length >= 8 ? digits.slice(-8) : null;
  if (!email && !tail) return [];
  // La base acota por los últimos 8 dígitos; `samePhone` decide
  const r = await query<{ id: string; funnel_stage: string | null; phone: string | null; source_channel: string | null; by_email: boolean; wa_phones: string[] | null }>(
    `SELECT ct.id, ct.funnel_stage, ct.phone, ct.source_channel, COALESCE(LOWER(TRIM(ct.email)) = $2, false) AS by_email, wa.phones AS wa_phones
     FROM contacts ct
     LEFT JOIN LATERAL (
       SELECT array_agg(DISTINCT c.channel_metadata->>'wa_from') AS phones FROM conversations c
       WHERE c.contact_id = ct.id AND c.organization_id = $1 AND RIGHT(c.channel_metadata->>'wa_from', 8) = $3
     ) wa ON $3::text IS NOT NULL
     WHERE ct.organization_id = $1
       AND (LOWER(TRIM(ct.email)) = $2 OR RIGHT(REGEXP_REPLACE(ct.phone, '\\D', '', 'g'), 8) = $3 OR wa.phones IS NOT NULL)
     ORDER BY ct.created_at DESC`,
    [organizationId, email, tail]
  );
  const country = tail ? phoneCountryOfTimezone(await getOrgTimezone(organizationId)) : null;
  const matches = (value: string, international: boolean): boolean => samePhone({ value: buyer.phone ?? '' }, { value, international }, country);
  return r.rows
    .filter(
      (c) =>
        c.by_email ||
        (tail !== null &&
          ((c.phone !== null && matches(c.phone, c.source_channel === 'whatsapp' && phoneDigits(c.phone).length > 10)) ||
            (c.wa_phones ?? []).some((p) => matches(p, true))))
    )
    .map(({ id, funnel_stage }) => ({ id, funnel_stage }));
}

export interface PaidStoreOrder {
  organizationId: string;
  platform: StorePlatform;
  storeId: string;
  externalOrderId: string;
  contactIds: string[];
  total?: number | null;
  currency?: string | null;
  paidAt?: Date | null;
}

/**
 * Guarda un pedido pagado y lo relaciona con sus contactos. Idempotente por (plataforma, tienda, pedido): el
 * aviso repetido solo completa lo que faltaba. Se le cuenta a una sola conversación: la del último seguimiento
 * enviado antes de la compra o, si no hubo, la más reciente. `null`: el pedido ya es de otra organización.
 */
export async function recordPaidStoreOrder(order: PaidStoreOrder): Promise<{ id: string; created: boolean } | null> {
  const now = new Date();
  const paidAt = order.paidAt && order.paidAt < now ? order.paidAt : now;
  const conversation = await query<{ id: string }>(
    `SELECT c.id FROM conversations c
     LEFT JOIN LATERAL (
       SELECT MAX(f.sent_at) AS at FROM agent_followups f
       WHERE f.conversation_id = c.id AND f.status = 'sent' AND f.sent_at < $3 AND f.sent_at > $3::timestamptz - INTERVAL '${GOAL_ORDER_DAYS} days'
     ) f ON true
     WHERE c.organization_id = $1 AND c.contact_id = ANY($2::uuid[])
     ORDER BY f.at DESC NULLS LAST, c.last_message_at DESC NULLS LAST, c.id LIMIT 1`,
    [order.organizationId, order.contactIds, paidAt.toISOString()]
  );
  // El mismo pedido puede estar guardado por otra organización: el WHERE del upsert decide
  const saved = await systemQuery('store-order-upsert')<{ id: string; created: boolean }>(
    `WITH o AS (
       INSERT INTO store_orders AS so (organization_id, platform, store_id, external_order_id, conversation_id, total, currency, paid_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (platform, store_id, external_order_id) DO UPDATE
         SET conversation_id = COALESCE(so.conversation_id, EXCLUDED.conversation_id),
             total = COALESCE(so.total, EXCLUDED.total), currency = COALESCE(so.currency, EXCLUDED.currency)
         WHERE so.organization_id = EXCLUDED.organization_id
       RETURNING so.id, so.xmax = 0 AS created
     ), links AS (
       INSERT INTO store_order_contacts (store_order_id, contact_id, organization_id)
       SELECT o.id, ct.id, $1 FROM o JOIN contacts ct ON ct.id = ANY($9::uuid[]) AND ct.organization_id = $1
       ON CONFLICT DO NOTHING
     )
     SELECT id, created FROM o`,
    [
      order.organizationId, order.platform, order.storeId, order.externalOrderId, conversation.rows[0]?.id ?? null,
      order.total ?? null, order.currency ?? null, paidAt.toISOString(), order.contactIds,
    ]
  );
  return saved.rows[0] ?? null;
}
