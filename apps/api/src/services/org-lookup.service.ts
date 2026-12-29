/**
 * web-111: de qué organización es algo que llega sin sesión (un webhook, un trabajo de cola, el widget).
 *
 * La búsqueda es lo único que corre con contexto de sistema; lo demás va con el de la organización
 * encontrada. Si no se encuentra, `withOrgOf` usa una organización que no existe: el código sigue su camino
 * normal de "no encontrado" sin ver nada de nadie.
 */
import type { NextFunction, Request, Response } from 'express';
import { query } from '../config/database';
import { withOrgContext, withOrigin, withSystemContext } from '../config/rls-context';

/** No es el id de ninguna organización (gen_random_uuid nunca lo genera). */
export const NO_ORG = '00000000-0000-0000-0000-000000000000';

const LOOKUPS = {
  agent: 'SELECT organization_id FROM agents WHERE id = $1',
  conversation: 'SELECT organization_id FROM conversations WHERE id = $1',
  followup: 'SELECT organization_id FROM agent_followups WHERE id = $1',
  appointment: 'SELECT organization_id FROM appointments WHERE id = $1',
  appointmentReminder: 'SELECT organization_id FROM appointment_reminders WHERE id = $1',
  coexistencePayload: 'SELECT organization_id FROM coexistence_sync_payloads WHERE id = $1',
  whatsappPhoneNumberId: "SELECT organization_id FROM agents WHERE whatsapp_config->>'phone_number_id' = $1 LIMIT 1",
  facebookPageId: "SELECT organization_id FROM agents WHERE facebook_config->>'page_id' = $1 LIMIT 1",
  instagramAccountId: "SELECT organization_id FROM agents WHERE instagram_config->>'instagram_id' = $1 LIMIT 1",
} as const;

export type OrgLookup = keyof typeof LOOKUPS;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function orgIdOf(kind: OrgLookup, id: string | null | undefined): Promise<string | null> {
  if (!id) return null;
  const r = await withSystemContext('org-lookup', () => query<{ organization_id: string | null }>(LOOKUPS[kind], [id]));
  return r.rows[0]?.organization_id ?? null;
}

/** Ejecuta `fn` con el contexto de la organización dueña de `id`. */
export async function withOrgOf<T>(kind: OrgLookup, id: string | null | undefined, fn: () => Promise<T>): Promise<T> {
  const orgId = await orgIdOf(kind, id);
  return withOrgContext(orgId ?? NO_ORG, fn);
}

/**
 * Un trabajo de cola. `orgId` viene en sus datos; si no (un trabajo viejo), se busca por la conversación.
 */
export async function runOrgJob<T>(worker: string, orgId: string | undefined, conversationId: string | null, fn: () => Promise<T>): Promise<T> {
  return withOrigin(`worker:${worker}`, async () => {
    const id = orgId ?? (await orgIdOf('conversation', conversationId));
    return withOrgContext(id ?? NO_ORG, fn);
  });
}

// El widget consulta por agente en cada petición, y un agente no cambia de organización
const agentOrgCache = new Map<string, { orgId: string; expiresAt: number }>();
const AGENT_ORG_TTL_MS = 10 * 60 * 1000;
const AGENT_ORG_MAX = 5000;

/** Middleware de las rutas públicas con `:agentId`: el resto de la petición corre con la organización del agente. */
export function agentOrgContext(req: Request, _res: Response, next: NextFunction): void {
  const agentId = String(req.params['agentId'] ?? '');
  const hit = agentOrgCache.get(agentId);
  if (hit && hit.expiresAt > Date.now()) {
    withOrgContext(hit.orgId, () => next());
    return;
  }
  const lookup = UUID_RE.test(agentId) ? orgIdOf('agent', agentId.toLowerCase()) : Promise.resolve(null);
  lookup.then(
    (orgId) => {
      if (orgId) {
        if (agentOrgCache.size >= AGENT_ORG_MAX) agentOrgCache.delete(agentOrgCache.keys().next().value as string);
        agentOrgCache.set(agentId, { orgId, expiresAt: Date.now() + AGENT_ORG_TTL_MS });
      }
      withOrgContext(orgId ?? NO_ORG, () => next());
    },
    (err: unknown) => next(err)
  );
}
