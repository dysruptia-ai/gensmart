/**
 * web-62: ¿puede responder la IA a un mensaje entrante? Una sola regla para el worker de mensajes
 * (que se detiene sin llamar al modelo) y para POST /api/widget/:agentId/message (que le dice al
 * visitante que recibimos su mensaje, `deferred: true`).
 *
 * - Organización suspendida: no responde.
 * - Límite de mensajes del plan (web-60: el de la familia) alcanzado: no responde, salvo que la
 *   clave propia de Enterprise cubra al proveedor del agente (web-59, `byoCoversProvider`).
 */
import { byoCoversProvider, type ByoKeysStored } from './byo-coverage';
import { checkLimit } from './usage.service';

export interface ReplyGateOrg extends ByoKeysStored {
  plan: string;
  is_suspended: boolean;
}

export type ReplyGate =
  | { kind: 'ok'; byoCovered: boolean }
  | { kind: 'suspended' }
  | { kind: 'usage_limit'; current: number; limit: number };

export type CheckLimitFn = (orgId: string, plan: string) => Promise<{ allowed: boolean; current: number; limit: number }>;

export async function replyGate(
  orgId: string,
  org: ReplyGateOrg | null | undefined,
  agentProvider: string | null | undefined,
  check: CheckLimitFn = checkLimit
): Promise<ReplyGate> {
  if (org?.is_suspended) return { kind: 'suspended' };
  const plan = org?.plan ?? 'solo';
  if (byoCoversProvider(plan, agentProvider, org)) return { kind: 'ok', byoCovered: true };
  const usage = await check(orgId, plan);
  if (!usage.allowed) return { kind: 'usage_limit', current: usage.current, limit: usage.limit };
  return { kind: 'ok', byoCovered: false };
}

/** Lee lo que necesita `replyGate` de la base: la organización y el proveedor del agente. */
export const SQL_REPLY_GATE_ORG =
  'SELECT plan, is_suspended, byo_openai_key_encrypted, byo_anthropic_key_encrypted FROM organizations WHERE id = $1';
export const SQL_REPLY_GATE_PROVIDER = 'SELECT llm_provider FROM agents WHERE id = $1 AND organization_id = $2';
