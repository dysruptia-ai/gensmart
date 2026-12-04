import { redis } from '../config/redis';
import { query } from '../config/database';
import { PARTNER_PROGRAM, USAGE_WARNING_PERCENT, planLimitsOf } from '@gensmart/shared';
import { createNotification } from './notification.service';
import { billingFamily } from './billing-family.service';


function getMonthKey(orgId: string): string {
  const now = new Date();
  const yearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  return `usage:${orgId}:${yearMonth}:messages`;
}

function getWhatsAppMonthKey(orgId: string): string {
  const now = new Date();
  const yearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  return `usage:${orgId}:${yearMonth}:whatsapp_messages`;
}

function getMonthSuffix(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

async function getOrgPlan(orgId: string): Promise<string> {
  const result = await query<{ plan: string }>(
    `SELECT plan FROM organizations WHERE id = $1`,
    [orgId]
  );
  return result.rows[0]?.plan ?? 'solo';
}

export async function incrementMessages(orgId: string): Promise<number> {
  const key = getMonthKey(orgId);
  const count = await redis.incr(key);
  // Set TTL of 35 days for new keys
  if (count === 1) {
    await redis.expire(key, 35 * 24 * 60 * 60);
  }
  // Check usage thresholds and notify (fire and forget)
  checkUsageThresholds(orgId, count).catch((err) =>
    console.error('[usage] Failed to check usage thresholds:', err)
  );
  return count;
}

// ── web-65: agente de demo del socio ─────────────────────────────────────────
// Sus mensajes NO suman al uso del plan: contador propio por agente y mes, con su tope
// (`PARTNER_PROGRAM.demoAgent.messagesPerMonth`).

export function demoUsageKey(agentId: string): string {
  return `usage:demo:${agentId}:${getMonthSuffix()}:messages`;
}

export async function incrementDemoMessages(agentId: string): Promise<number> {
  const key = demoUsageKey(agentId);
  const count = await redis.incr(key);
  if (count === 1) await redis.expire(key, 35 * 24 * 60 * 60);
  return count;
}

export async function getDemoMessageUsage(agentId: string): Promise<{ used: number; limit: number }> {
  const raw = await redis.get(demoUsageKey(agentId));
  return { used: raw ? parseInt(raw, 10) || 0 : 0, limit: PARTNER_PROGRAM.demoAgent.messagesPerMonth };
}

export async function checkDemoLimit(agentId: string): Promise<{ allowed: boolean; current: number; limit: number }> {
  const usage = await getDemoMessageUsage(agentId);
  return { allowed: usage.used < usage.limit, current: usage.used, limit: usage.limit };
}

// Independent of PLAN_LIMITS.messagesPerMonth — this tracks the Meta-side cost threshold on
// WhatsApp service conversations, which applies regardless of GenSmart plan/LLM provider (even
// BYO-key Enterprise orgs pay Meta for WhatsApp, so this counts every WhatsApp message — see
// message.worker.ts, which calls this without the hasByoKey guard used for incrementMessages()).
const WHATSAPP_META_THRESHOLD = 800;

export async function incrementWhatsAppMessages(orgId: string): Promise<number> {
  const key = getWhatsAppMonthKey(orgId);
  const count = await redis.incr(key);
  if (count === 1) {
    await redis.expire(key, 35 * 24 * 60 * 60);
  }
  checkWhatsAppMetaThreshold(orgId, count).catch((err) =>
    console.error('[usage] Failed to check WhatsApp Meta threshold:', err)
  );
  return count;
}

export async function getWhatsAppMessageCount(orgId: string): Promise<number> {
  const key = getWhatsAppMonthKey(orgId);
  const count = await redis.get(key);
  return count ? parseInt(count, 10) : 0;
}

async function checkWhatsAppMetaThreshold(orgId: string, newCount: number): Promise<void> {
  if (newCount < WHATSAPP_META_THRESHOLD) return;
  const monthSuffix = getMonthSuffix();
  const notifKey = `notif:whatsapp_meta_800:${orgId}:${monthSuffix}`;
  const already = await redis.get(notifKey);
  if (already) return;
  await redis.set(notifKey, '1', 'EX', 35 * 86400);
  await createNotification({
    organizationId: orgId,
    type: 'whatsapp_meta_cost_threshold',
    title: 'Aviso de costo de Meta en WhatsApp',
    message: 'A partir del mensaje de servicio 1.000 del mes, Meta cobra directamente a tu cuenta de WhatsApp Business — es un costo de Meta hacia tu negocio, no un cargo de GenSmart. No se agrega ningún markup ni comisión de nuestra parte.',
    data: { used: newCount, threshold: WHATSAPP_META_THRESHOLD },
    sendEmail: false,
  });
}

async function checkUsageThresholds(orgId: string, _newCount: number): Promise<void> {
  // web-60: el umbral es de la familia (madre + subcuentas) y avisa a la madre. Sin subcuentas,
  // la suma es el propio contador que se acaba de incrementar.
  const usage = await getFamilyMessageUsage(orgId);
  const notifyOrgId = usage.billingOrgId;
  const newCount = usage.used;
  const limit = usage.limit;
  const monthSuffix = getMonthSuffix();

  const percent = Math.round((newCount / limit) * 100);

  // Notify at USAGE_WARNING_PERCENT (80%, in-app only, once per billing period)
  if (percent >= USAGE_WARNING_PERCENT && percent < 100) {
    const notifKey = `notif:usage80:${notifyOrgId}:${monthSuffix}`;
    // SET NX: una sola vez aunque dos subcuentas crucen el umbral a la vez
    const first = await redis.set(notifKey, '1', 'EX', 35 * 86400, 'NX');
    if (first) {
      await createNotification({
        organizationId: notifyOrgId,
        type: 'plan_usage_80',
        title: 'Usage Alert: 80% of messages used',
        message: `You've used ${newCount} of ${limit} messages this month.`,
        data: { used: newCount, limit, percent },
        sendEmail: false,
      });
    }
  }

  // Notify at 100% (in-app + email, once per billing period)
  if (percent >= 100) {
    const notifKey = `notif:usage100:${notifyOrgId}:${monthSuffix}`;
    const first = await redis.set(notifKey, '1', 'EX', 35 * 86400, 'NX');
    if (first) {
      await createNotification({
        organizationId: notifyOrgId,
        type: 'plan_usage_100',
        title: 'Message limit reached',
        message: `You've used all ${limit} messages. Upgrade your plan or purchase add-on messages.`,
        data: { used: newCount, limit, percent: 100 },
        sendEmail: true,
      });
    }
  }
}

export async function getMessageCount(orgId: string): Promise<number> {
  const key = getMonthKey(orgId);
  const count = await redis.get(key);
  return count ? parseInt(count, 10) : 0;
}

export interface FamilyMessageUsage {
  /** La organización que paga (la madre, o la propia). */
  billingOrgId: string;
  /** Plan de la madre. */
  plan: string;
  /** Suma de la familia este mes. */
  used: number;
  /** Lo que gastó la organización pedida. */
  ownUsed: number;
  /** Mensajes por organización, en el orden de la familia (la madre primero). */
  perOrg: Array<{ orgId: string; messages: number }>;
  /** Extra comprados por la madre este mes. */
  addonMessages: number;
  /** Plan + extra de la madre (Infinity si el plan no tiene tope). */
  limit: number;
}

/**
 * web-60: los mensajes del mes de la familia contra el plan de la madre. Un solo MGET con los
 * contadores de cada organización (la clave de siempre, `usage:<org>:<AAAA-MM>:messages`) y los
 * extra de la madre.
 */
export async function getFamilyMessageUsage(orgId: string, plan?: string): Promise<FamilyMessageUsage> {
  const family = await billingFamily(orgId);
  const billingPlan = family.billingOrgId === orgId && plan !== undefined ? plan : await getOrgPlan(family.billingOrgId);
  const planLimit = planLimitsOf(billingPlan).messagesPerMonth;
  const monthSuffix = getMonthSuffix();
  const keys = [
    ...family.orgIds.map((id) => `usage:${id}:${monthSuffix}:messages`),
    `usage:${family.billingOrgId}:${monthSuffix}:addon_messages`,
  ];
  const values = await redis.mget(...keys);
  const num = (v: string | null | undefined): number => (v ? parseInt(v, 10) || 0 : 0);
  const perOrg = family.orgIds.map((id, i) => ({ orgId: id, messages: num(values[i]) }));
  const addonMessages = num(values[values.length - 1]);
  const used = perOrg.reduce((a, b) => a + b.messages, 0);
  return {
    billingOrgId: family.billingOrgId,
    plan: billingPlan,
    used,
    ownUsed: perOrg.find((p) => p.orgId === orgId)?.messages ?? 0,
    perOrg,
    addonMessages,
    limit: planLimit + addonMessages,
  };
}

/**
 * ¿Puede la organización gastar otro mensaje? web-60: cuenta toda la familia contra el plan de la
 * madre más sus extra. `current` es la suma de la familia. Sin subcuentas, el mismo resultado que antes.
 */
export async function checkLimit(
  orgId: string,
  plan: string
): Promise<{ allowed: boolean; current: number; limit: number }> {
  const usage = await getFamilyMessageUsage(orgId, plan);
  return { allowed: usage.used < usage.limit, current: usage.used, limit: usage.limit };
}

// web-61: aquí había un flushToDb que escribía en usage_logs columnas que la tabla no tiene
// (period_start/period_end) y descartaba el error: nunca guardó una fila. Nadie más lee usage_logs
// (Admin lee Redis), así que se quitó. La tabla sigue en la base (migración 020).

/** web-60: el aviso va a la madre (la que paga), una vez cada 30 días. */
export async function notifyContactLimitReached(
  orgId: string,
  current: number,
  limit: number,
  demoAgentId: string | null = null
): Promise<void> {
  // web-65: tope propio del agente de demo (límite suave, como el del plan): un aviso al mes por agente
  // que recuerda "Limpiar datos de la demo"
  if (demoAgentId) {
    const demoKey = `notif:demo_contacts_over_limit:${demoAgentId}:${getMonthSuffix()}`;
    if (!(await redis.set(demoKey, '1', 'EX', 35 * 86400, 'NX'))) return;
    const lang = await query<{ language: string | null }>("SELECT settings->>'language' AS language FROM organizations WHERE id = $1", [orgId]);
    const en = lang.rows[0]?.language === 'en';
    await createNotification({
      organizationId: orgId,
      type: 'demo_contact_limit_reached',
      title: en ? 'Your demo agent reached its contact limit' : 'Tu agente de demo llegó a su tope de contactos',
      message: en
        ? `Your demo agent has ${current} contacts (its limit is ${limit}). New contacts are still created; use "Clear demo data" in Partners to start from scratch.`
        : `Tu agente de demo tiene ${current} contactos (su tope es ${limit}). Los contactos nuevos se siguen creando; usa "Limpiar datos de la demo" en Socios para empezar de cero.`,
      data: { used: current, limit, agentId: demoAgentId },
      sendEmail: false,
    });
    return;
  }
  const { billingOrgId } = await billingFamily(orgId);
  const notifKey = `notif:contacts_over_limit:${billingOrgId}`;
  const first = await redis.set(notifKey, '1', 'EX', 30 * 86400, 'NX');
  if (!first) return;
  await createNotification({
    organizationId: billingOrgId,
    type: 'contact_limit_reached',
    title: 'Límite de contactos alcanzado',
    message: `Tu organización superó el límite de ${limit} contactos de tu plan actual (tenés ${current}). Los contactos nuevos se siguen creando con normalidad — considerá subir de plan si esto es permanente.`,
    data: { used: current, limit },
    sendEmail: false,
  });
}
