/**
 * web-94: coexistencia de WhatsApp (A2). Conecta un número que ya usa la app WhatsApp Business, pide las dos
 * sincronizaciones de Meta (contactos e historial: cada una una sola vez y dentro de 24 h) y guarda crudo lo
 * que llega por los campos de webhook de coexistencia.
 *
 * Duplica a propósito pasos de `POST /api/whatsapp/embedded-signup-complete` (intercambio del código,
 * debug_token) para no tocar esa ruta; unificarlos queda para después del piloto.
 * Nunca se registran tokens ni payloads completos.
 */
import crypto from 'crypto';
import { query as dbQuery } from '../config/database';
import { env } from '../config/env';
import { AppError } from '../middleware/errorHandler';
import { clearChannelHealth } from './channel-health.service';
import { getWhatsAppToken } from './platform-settings.service';
import { encryptAccessToken, getPhoneNumberInfo } from './whatsapp.service';
import { phoneIdentityConfig } from './whatsapp-templates.service';
import { WA_ID_RE, isPhoneUniqueViolation, phoneAlreadyConnectedError } from './whatsapp-phone-unique';
import { withSystemContext } from '../config/rls-context';

const GRAPH = 'https://graph.facebook.com/v21.0';
export const COEXISTENCE_EVENT = 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING';
export const SYNC_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Meta: el dueño apagó "compartir historial" en la app. No se puede reintentar. */
export const HISTORY_SHARING_OFF_CODE = 2593109;

export type CoexistenceSyncType = 'contacts' | 'history';
/** web-95: `declined` = el dueño no compartió el historial desde la app (error 2593109); no se reintenta. */
export type CoexistenceSyncStatus = 'pending' | 'requested' | 'failed' | 'completed' | 'declined';
export interface CoexistenceSyncEntry {
  status: CoexistenceSyncStatus;
  request_id?: string;
  requested_at?: string;
  completed_at?: string;
  error?: string;
  /** web-106: `no_data` = Meta no envió nada para importar. */
  note?: string;
  counts?: Record<string, number>;
}
export type CoexistenceSyncState = Record<CoexistenceSyncType, CoexistenceSyncEntry>;

const SYNC_TYPE_PARAM: Record<CoexistenceSyncType, string> = {
  contacts: 'smb_app_state_sync',
  history: 'history',
};

type QueryFn = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<{ rows: T[]; rowCount: number | null }>;

export interface CoexistenceDeps {
  query: QueryFn;
  getPlatformToken: () => Promise<string>;
  clearHealth: (agentId: string) => Promise<void>;
  appId: () => string | undefined;
  appSecret: () => string | undefined;
  now: () => Date;
}

export const defaultDeps: CoexistenceDeps = {
  query: dbQuery,
  getPlatformToken: getWhatsAppToken,
  clearHealth: (agentId) => clearChannelHealth(agentId, 'whatsapp'),
  appId: () => env.FACEBOOK_APP_ID,
  appSecret: () => env.FACEBOOK_APP_SECRET,
  now: () => new Date(),
};

/** El error de Meta sin datos sensibles: código y mensaje, recortado. */
function metaErrorText(body: unknown, status: number): string {
  const e = (body as { error?: { code?: unknown; message?: unknown; error_user_msg?: unknown } } | null)?.error;
  const code = typeof e?.code === 'number' || typeof e?.code === 'string' ? String(e.code) : String(status);
  const msg = typeof e?.error_user_msg === 'string' ? e.error_user_msg : typeof e?.message === 'string' ? e.message : '';
  return `${code}${msg ? `: ${msg}` : ''}`.slice(0, 300);
}

async function readJson(res: Response): Promise<unknown> {
  return res.json().catch(() => ({}));
}

export interface CoexistenceSignupInput {
  orgId: string;
  agentId: string;
  fbCode: string;
  signupEvent?: unknown;
}

export interface CoexistenceSignupResult {
  success: true;
  phoneNumber: string;
  displayPhone: string | null;
  verifiedName: string | null;
  phoneNumberId: string;
  wabaId: string;
  historySyncQueued: boolean;
}

/** La pista de WABA del popup: solo del evento de fin de coexistencia y con forma de ID. */
export function coexistenceWabaHint(signupEvent: unknown): string | null {
  if (!signupEvent || typeof signupEvent !== 'object') return null;
  const ev = signupEvent as { event?: unknown; waba_id?: unknown; data?: { waba_id?: unknown } };
  if (ev.event !== COEXISTENCE_EVENT) return null;
  const raw = typeof ev.waba_id === 'string' ? ev.waba_id : ev.data?.waba_id;
  return typeof raw === 'string' && WA_ID_RE.test(raw) ? raw : null;
}

type DebugData = {
  is_valid?: boolean;
  app_id?: string;
  type?: string;
  expires_at?: number;
  granular_scopes?: Array<{ scope: string; target_ids?: string[] }>;
};

type WabaPhone = {
  id: string;
  display_phone_number?: string;
  verified_name?: string;
  is_on_biz_app?: boolean;
  platform_type?: string;
};

export async function completeCoexistenceSignup(
  input: CoexistenceSignupInput,
  deps: CoexistenceDeps = defaultDeps,
): Promise<CoexistenceSignupResult> {
  const { orgId, agentId, fbCode } = input;

  // 1. El agente es de la organización y no está conectado
  const agentRes = await deps.query<{ id: string; whatsapp_config: Record<string, unknown> | null }>(
    'SELECT id, whatsapp_config FROM agents WHERE id = $1 AND organization_id = $2',
    [agentId, orgId],
  );
  const agent = agentRes.rows[0];
  if (!agent) throw new AppError(404, 'Agent not found', 'NOT_FOUND');
  if (agent.whatsapp_config?.['connected'] === true) {
    throw new AppError(409, 'This agent already has WhatsApp connected', 'AGENT_ALREADY_CONNECTED');
  }

  // 2. Código → token de negocio del cliente
  const appId = deps.appId();
  const appSecret = deps.appSecret();
  if (!appId || !appSecret) {
    throw new AppError(503, 'Facebook App credentials not configured on this server', 'NOT_CONFIGURED');
  }
  const exchangeRes = await fetch(
    `${GRAPH}/oauth/access_token?client_id=${encodeURIComponent(appId)}&client_secret=${encodeURIComponent(appSecret)}&code=${encodeURIComponent(fbCode)}`,
  );
  const exchangeBody = (await readJson(exchangeRes)) as { access_token?: string };
  if (!exchangeRes.ok || !exchangeBody.access_token) {
    console.error(`[coexistence] Code exchange failed for agent ${agentId}: ${metaErrorText(exchangeBody, exchangeRes.status)}`);
    throw new AppError(401, 'Failed to exchange authorization code. Please try connecting again.', 'CODE_EXCHANGE_FAILED');
  }
  const businessToken = exchangeBody.access_token;

  // 3. debug_token con el token de plataforma
  const platformToken = await deps.getPlatformToken().catch(() => '');
  if (!platformToken) {
    throw new AppError(503, 'Platform WhatsApp token not configured. Contact admin.', 'NOT_CONFIGURED');
  }
  const debugRes = await fetch(
    `${GRAPH}/debug_token?input_token=${encodeURIComponent(businessToken)}&access_token=${encodeURIComponent(platformToken)}`,
  );
  const debugBody = (await readJson(debugRes)) as { data?: DebugData };
  if (!debugRes.ok) {
    console.error(`[coexistence] debug_token failed: ${metaErrorText(debugBody, debugRes.status)}`);
    throw new AppError(500, 'Failed to validate Facebook token', 'DEBUG_TOKEN_FAILED');
  }
  const debug = debugBody.data;
  if (!debug?.is_valid) throw new AppError(401, 'Facebook token is invalid or expired', 'INVALID_FB_TOKEN');
  if (debug.app_id !== appId) throw new AppError(401, 'Facebook token was not issued for this app', 'INVALID_FB_TOKEN');

  const scopeIds = (scope: string): string[] =>
    (debug.granular_scopes?.find((s) => s.scope === scope)?.target_ids ?? []).filter((id) => WA_ID_RE.test(id));
  let sharedWabaIds = scopeIds('whatsapp_business_management');
  if (sharedWabaIds.length === 0) sharedWabaIds = scopeIds('whatsapp_business_messaging');

  // 4. WABA: pista del popup si está entre las compartidas; si no, la única compartida
  const hint = coexistenceWabaHint(input.signupEvent);
  let wabaId: string | null = null;
  if (hint && sharedWabaIds.includes(hint)) {
    wabaId = hint;
  } else {
    if (hint) console.warn(`[coexistence] Ignoring waba_id hint for agent ${agentId}: not among shared WABAs`);
    if (sharedWabaIds.length === 1) wabaId = sharedWabaIds[0]!;
  }
  if (!wabaId) {
    throw new AppError(400, 'Could not find your WhatsApp Business Account.', 'NO_WABA_SHARED');
  }

  // 5. Teléfono en la app WhatsApp Business
  const phonesRes = await fetch(
    `${GRAPH}/${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name,is_on_biz_app,platform_type`,
    { headers: { Authorization: `Bearer ${businessToken}` } },
  );
  const phonesBody = (await readJson(phonesRes)) as { data?: WabaPhone[] };
  if (!phonesRes.ok) {
    console.error(`[coexistence] phone_numbers failed for WABA ${wabaId}: ${metaErrorText(phonesBody, phonesRes.status)}`);
  }
  const phones = (phonesRes.ok ? phonesBody.data ?? [] : []).filter((p) => typeof p.id === 'string' && WA_ID_RE.test(p.id));
  if (phones.length === 0) throw new AppError(400, 'No phone number found in your WhatsApp Business Account.', 'NO_PHONE_FOUND');
  const onApp = phones.filter((p) => p.is_on_biz_app === true);
  if (onApp.length === 0) {
    throw new AppError(400, 'This number is not using the WhatsApp Business app.', 'NOT_ON_BUSINESS_APP');
  }
  if (onApp.length > 1) {
    console.warn(`[coexistence] WABA ${wabaId} has ${onApp.length} numbers on the business app; using the first`);
  }
  const phone = onApp[0]!;
  const phoneNumberId = phone.id;

  // 6. Teléfono usado por otro agente (cualquier organización, sin decir cuál)
  const inUse = await withSystemContext('channel-in-use', () =>
    deps.query<{ id: string }>(
      `SELECT id FROM agents WHERE whatsapp_config->>'phone_number_id' = $1 AND id <> $2 LIMIT 1`,
      [phoneNumberId, agentId],
    ),
  );
  if (inUse.rows.length > 0) throw phoneAlreadyConnectedError();

  // 7. Webhooks de la WABA con el token de negocio. 8. Sin register: el número ya está registrado en la app.
  const subRes = await fetch(`${GRAPH}/${wabaId}/subscribed_apps`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${businessToken}` },
  });
  if (!subRes.ok) {
    console.error(`[coexistence] subscribed_apps failed for WABA ${wabaId}: ${metaErrorText(await readJson(subRes), subRes.status)}`);
    throw new AppError(500, 'Failed to subscribe webhooks for this WhatsApp Business Account.', 'WEBHOOK_SUBSCRIBE_FAILED');
  }

  let displayPhone = phone.display_phone_number || null;
  let verifiedName = phone.verified_name || null;
  if (!displayPhone || !verifiedName) {
    try {
      const info = await getPhoneNumberInfo(phoneNumberId, businessToken);
      displayPhone = displayPhone || info.display_phone_number || null;
      verifiedName = verifiedName || info.verified_name || null;
    } catch {
      console.warn(`[coexistence] Could not read identity of phone ${phoneNumberId}`);
    }
  }

  // 9. Guardar whatsapp_config
  const nowIso = deps.now().toISOString();
  const tokenExpiresAtSec = debug.expires_at ?? 0;
  const sync: CoexistenceSyncState = { contacts: { status: 'pending' }, history: { status: 'pending' } };
  try {
    await deps.query(
      `UPDATE agents SET whatsapp_config = $1::jsonb, updated_at = NOW() WHERE id = $2`,
      [
        JSON.stringify({
          phone_number_id: phoneNumberId,
          waba_id: wabaId,
          verify_token: crypto.randomUUID(),
          access_token_encrypted: encryptAccessToken(businessToken),
          connected: true,
          token_expires_at: tokenExpiresAtSec > 0 ? new Date(tokenExpiresAtSec * 1000).toISOString() : null,
          token_type: debug.type ?? null,
          token_checked_at: nowIso,
          ...phoneIdentityConfig(displayPhone, verifiedName),
          connection_mode: 'coexistence',
          coexistence_connected_at: nowIso,
          coexistence_sync: sync,
        }),
        agentId,
      ],
    );
  } catch (saveErr) {
    if (isPhoneUniqueViolation(saveErr)) throw phoneAlreadyConnectedError();
    throw saveErr;
  }

  // 10. Canal y salud
  await deps.query(
    `UPDATE agents
     SET channels = (
       SELECT jsonb_agg(DISTINCT elem ORDER BY elem)
       FROM jsonb_array_elements_text(COALESCE(channels, '[]'::jsonb) || '["whatsapp"]'::jsonb) elem
     )
     WHERE id = $1`,
    [agentId],
  );
  void deps.clearHealth(agentId).catch(() => undefined);
  console.log(`[coexistence] Agent ${agentId} connected by coexistence (WABA ${wabaId}, phone ${phoneNumberId})`);

  // 11. Las dos sincronizaciones ya: contactos y después historial. Si fallan, la conexión sigue hecha.
  await requestCoexistenceSync(agentId, 'contacts', { phoneNumberId, token: businessToken }, deps);
  const history = await requestCoexistenceSync(agentId, 'history', { phoneNumberId, token: businessToken }, deps);

  return {
    success: true,
    phoneNumber: displayPhone || phoneNumberId,
    displayPhone,
    verifiedName,
    phoneNumberId,
    wabaId,
    historySyncQueued: history.status === 'requested',
  };
}

/** Escribe una entrada de coexistence_sync sin pisar la otra (jsonb_set atómico). */
async function writeSyncEntry(
  deps: CoexistenceDeps,
  agentId: string,
  type: CoexistenceSyncType,
  entry: CoexistenceSyncEntry,
): Promise<void> {
  await deps.query(
    `UPDATE agents
     SET whatsapp_config = jsonb_set(
       jsonb_set(whatsapp_config, '{coexistence_sync}', COALESCE(whatsapp_config->'coexistence_sync', '{}'::jsonb)),
       ARRAY['coexistence_sync', $2::text], $3::jsonb)
     WHERE id = $1`,
    [agentId, type, JSON.stringify(entry)],
  );
}

/**
 * Pide una sincronización a Meta (`smb_app_data`). Nunca dos veces: se reserva de forma atómica solo si no
 * está `requested` ni `completed`. Si Meta falla queda `failed` con su error (sin token).
 * `creds` evita descifrar el token cuando el llamador ya lo tiene.
 */
export async function requestCoexistenceSync(
  agentId: string,
  type: CoexistenceSyncType,
  creds?: { phoneNumberId: string; token: string },
  deps: CoexistenceDeps = defaultDeps,
): Promise<CoexistenceSyncEntry> {
  const requestedAt = deps.now().toISOString();
  const claim = await deps.query<{ phone_number_id: string | null; token_enc: string | null }>(
    `UPDATE agents
     SET whatsapp_config = jsonb_set(
       jsonb_set(whatsapp_config, '{coexistence_sync}', COALESCE(whatsapp_config->'coexistence_sync', '{}'::jsonb)),
       ARRAY['coexistence_sync', $2::text], $3::jsonb)
     WHERE id = $1
       AND COALESCE(whatsapp_config->'coexistence_sync'->$2->>'status', 'pending') NOT IN ('requested', 'completed')
     RETURNING whatsapp_config->>'phone_number_id' AS phone_number_id,
               whatsapp_config->>'access_token_encrypted' AS token_enc`,
    [agentId, type, JSON.stringify({ status: 'requested', requested_at: requestedAt })],
  );
  const row = claim.rows[0];
  if (!row) {
    return { status: 'requested' };
  }

  const phoneNumberId = creds?.phoneNumberId ?? row.phone_number_id ?? '';
  let token = creds?.token ?? '';
  if (!token && row.token_enc) {
    const { decryptAccessToken } = await import('./whatsapp.service');
    try {
      token = decryptAccessToken(row.token_enc);
    } catch {
      token = '';
    }
  }
  if (!phoneNumberId || !token) {
    const failed: CoexistenceSyncEntry = { status: 'failed', requested_at: requestedAt, error: 'MISSING_CREDENTIALS' };
    await writeSyncEntry(deps, agentId, type, failed);
    return failed;
  }

  try {
    const res = await fetch(`${GRAPH}/${phoneNumberId}/smb_app_data`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ messaging_product: 'whatsapp', sync_type: SYNC_TYPE_PARAM[type] }),
    });
    const body = (await readJson(res)) as { request_id?: unknown };
    if (!res.ok) {
      const failed: CoexistenceSyncEntry = { status: 'failed', requested_at: requestedAt, error: metaErrorText(body, res.status) };
      console.error(`[coexistence] ${type} sync request failed for agent ${agentId}: ${failed.error}`);
      await writeSyncEntry(deps, agentId, type, failed);
      return failed;
    }
    const entry: CoexistenceSyncEntry = {
      status: 'requested',
      requested_at: requestedAt,
      ...(typeof body.request_id === 'string' ? { request_id: body.request_id } : {}),
    };
    // web-106: solo agrega el request_id. El webhook puede llegar (y completar la sincronización) antes que esta
    // respuesta; escribir la entrada entera la devolvía a `requested` para siempre.
    if (entry.request_id) {
      await deps.query(
        `UPDATE agents
         SET whatsapp_config = jsonb_set(whatsapp_config, ARRAY['coexistence_sync', $2::text, 'request_id'], to_jsonb($3::text))
         WHERE id = $1 AND whatsapp_config->'coexistence_sync'->$2 IS NOT NULL`,
        [agentId, type, entry.request_id],
      );
    }
    return entry;
  } catch (err) {
    const failed: CoexistenceSyncEntry = {
      status: 'failed',
      requested_at: requestedAt,
      error: `NETWORK: ${(err as Error).message}`.slice(0, 300),
    };
    console.error(`[coexistence] ${type} sync request error for agent ${agentId}: ${failed.error}`);
    await writeSyncEntry(deps, agentId, type, failed);
    return failed;
  }
}

/** Ya no se puede reintentar: la sincronización de historial fue rechazada por el dueño en la app. */
function isFinalFailure(entry: CoexistenceSyncEntry | undefined): boolean {
  return entry?.status === 'declined' || entry?.error === 'HISTORY_SHARING_OFF';
}

export interface RetryResult {
  coexistenceSync: CoexistenceSyncState;
  retried: CoexistenceSyncType[];
}

/** Reintenta solo las que estén `failed`, y solo dentro de las 24 h desde la conexión. */
export async function retryFailedCoexistenceSync(
  agentId: string,
  orgId: string,
  deps: CoexistenceDeps = defaultDeps,
): Promise<RetryResult> {
  const res = await deps.query<{ whatsapp_config: Record<string, unknown> | null }>(
    'SELECT whatsapp_config FROM agents WHERE id = $1 AND organization_id = $2',
    [agentId, orgId],
  );
  const cfg = res.rows[0]?.whatsapp_config;
  if (!res.rows[0]) throw new AppError(404, 'Agent not found', 'NOT_FOUND');
  if (!cfg || cfg['connected'] !== true || cfg['connection_mode'] !== 'coexistence') {
    throw new AppError(409, 'This agent is not connected by coexistence', 'NOT_COEXISTENCE');
  }
  if (!isWithinSyncWindow(cfg, deps.now())) {
    throw new AppError(409, 'The 24-hour window to import WhatsApp Business app data has passed', 'SYNC_WINDOW_EXPIRED');
  }
  const current = readSyncState(cfg);
  const retried: CoexistenceSyncType[] = [];
  for (const type of ['contacts', 'history'] as const) {
    if (current[type].status === 'failed' && !isFinalFailure(current[type])) {
      current[type] = await requestCoexistenceSync(agentId, type, undefined, deps);
      retried.push(type);
    }
  }
  return { coexistenceSync: current, retried };
}

export function isWithinSyncWindow(cfg: Record<string, unknown>, now: Date): boolean {
  const at = typeof cfg['coexistence_connected_at'] === 'string' ? Date.parse(cfg['coexistence_connected_at']) : NaN;
  return Number.isFinite(at) && now.getTime() - at < SYNC_WINDOW_MS;
}

export function readSyncState(cfg: Record<string, unknown>): CoexistenceSyncState {
  const raw = (cfg['coexistence_sync'] ?? {}) as Partial<Record<CoexistenceSyncType, CoexistenceSyncEntry>>;
  const pick = (e: CoexistenceSyncEntry | undefined): CoexistenceSyncEntry => ({ ...(e ?? {}), status: e?.status ?? 'pending' });
  return { contacts: pick(raw.contacts), history: pick(raw.history) };
}

export interface PublicSyncEntry {
  status: CoexistenceSyncStatus;
  /** web-106: terminó sin nada que importar. */
  noData?: true;
}

/** `no_data` vale mientras no haya llegado nada después (un contacto agregado en el celular suma conteos). */
function publicEntry(e: CoexistenceSyncEntry): PublicSyncEntry {
  const empty = e.status === 'completed' && e.note === 'no_data' && Object.values(e.counts ?? {}).every((n) => !Number(n));
  return { status: e.status, ...(empty ? { noData: true as const } : {}) };
}

/** Para `GET /status`: los dos estados sin `request_id`, y si aún se puede reintentar. */
export function publicCoexistenceSync(
  cfg: Record<string, unknown>,
  now: Date = new Date(),
): { contacts: PublicSyncEntry; history: PublicSyncEntry; canRetry: boolean } | null {
  if (cfg['connected'] !== true || cfg['connection_mode'] !== 'coexistence') return null;
  const s = readSyncState(cfg);
  const retryable = (['contacts', 'history'] as const).some((t) => s[t].status === 'failed' && !isFinalFailure(s[t]));
  return {
    contacts: publicEntry(s.contacts),
    history: publicEntry(s.history),
    canRetry: retryable && isWithinSyncWindow(cfg, now),
  };
}

// ── Webhooks de coexistencia: guardar crudo ─────────────────────────────────

export const COEXISTENCE_FIELDS = ['smb_message_echoes', 'history', 'smb_app_state_sync', 'account_update'] as const;
export type CoexistenceField = (typeof COEXISTENCE_FIELDS)[number];

export function isCoexistenceField(field: string): field is CoexistenceField {
  return (COEXISTENCE_FIELDS as readonly string[]).includes(field);
}

type HistoryValue = {
  history?: Array<{
    metadata?: { phase?: unknown; progress?: unknown };
    errors?: Array<{ code?: unknown }>;
  }>;
};

/**
 * Qué dice un payload sobre el avance de su sincronización:
 * - history: `history[].metadata.progress` = 100 → completada; error 2593109 → el dueño no comparte historial.
 * - smb_app_state_sync: Meta no manda progreso; el primer lote recibido marca la de contactos como completada
 *   (uno vacío lo cierra processContactsPayload, con la nota `no_data`).
 */
export function syncOutcome(field: CoexistenceField, value: unknown): { type: CoexistenceSyncType; entry: 'completed' | 'sharing_off' } | null {
  if (field === 'smb_app_state_sync') {
    const v = value as { state_sync?: unknown };
    return Array.isArray(v?.state_sync) && v.state_sync.length > 0 ? { type: 'contacts', entry: 'completed' } : null;
  }
  if (field === 'history') {
    const items = (value as HistoryValue)?.history ?? [];
    if (!Array.isArray(items)) return null;
    if (items.some((h) => (h?.errors ?? []).some((e) => Number(e?.code) === HISTORY_SHARING_OFF_CODE))) {
      return { type: 'history', entry: 'sharing_off' };
    }
    if (items.some((h) => Number(h?.metadata?.progress) >= 100)) return { type: 'history', entry: 'completed' };
  }
  return null;
}

/**
 * Guarda `change.value` completo en coexistence_sync_payloads (processed_at NULL) y, para history y
 * smb_app_state_sync, marca la sincronización como completada. No crea mensajes, contactos ni
 * conversaciones, no llama al agente y no cuenta uso (eso lo hace el worker de web-95).
 * Devuelve el id de la fila guardada, o null si no hay agente.
 */
export async function storeCoexistenceChange(
  entryId: string | undefined,
  field: CoexistenceField,
  value: unknown,
  deps: Pick<CoexistenceDeps, 'query' | 'now'> = defaultDeps,
): Promise<string | null> {
  const v = (value ?? {}) as { metadata?: { phone_number_id?: unknown }; waba_info?: { waba_id?: unknown } };
  const phoneId = typeof v.metadata?.phone_number_id === 'string' ? v.metadata.phone_number_id : null;
  const wabaRaw = typeof v.waba_info?.waba_id === 'string' ? v.waba_info.waba_id : entryId;
  const wabaId = typeof wabaRaw === 'string' && wabaRaw ? wabaRaw : null;

  let agent: { id: string; organization_id: string; waba_id: string | null; phone_number_id: string | null } | undefined;
  if (phoneId) {
    agent = (await deps.query<{ id: string; organization_id: string; waba_id: string | null; phone_number_id: string | null }>(
      `SELECT id, organization_id, whatsapp_config->>'waba_id' AS waba_id, whatsapp_config->>'phone_number_id' AS phone_number_id
       FROM agents WHERE whatsapp_config->>'phone_number_id' = $1 LIMIT 1`,
      [phoneId],
    )).rows[0];
  }
  if (!agent && wabaId) {
    for (const id of new Set([entryId, wabaId].filter((x): x is string => !!x))) {
      agent = (await deps.query<{ id: string; organization_id: string; waba_id: string | null; phone_number_id: string | null }>(
        `SELECT id, organization_id, whatsapp_config->>'waba_id' AS waba_id, whatsapp_config->>'phone_number_id' AS phone_number_id
         FROM agents WHERE whatsapp_config->>'waba_id' = $1
         ORDER BY ((whatsapp_config->>'connection_mode') = 'coexistence') DESC NULLS LAST, updated_at DESC
         LIMIT 1`,
        [id],
      )).rows[0];
      if (agent) break;
    }
  }
  if (!agent) {
    console.warn(`[coexistence] ${field} webhook without a matching agent (phone ${phoneId ?? '-'}, waba ${wabaId ?? '-'})`);
    return null;
  }

  const inserted = await deps.query<{ id: string }>(
    `INSERT INTO coexistence_sync_payloads (organization_id, agent_id, phone_number_id, waba_id, field, payload)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb) RETURNING id`,
    [agent.organization_id, agent.id, phoneId ?? agent.phone_number_id, wabaId ?? agent.waba_id, field, JSON.stringify(value ?? {})],
  );

  const outcome = syncOutcome(field, value);
  if (outcome) {
    const entry = outcome.entry === 'completed'
      ? { status: 'completed', completed_at: deps.now().toISOString() }
      : { status: 'declined', error: 'HISTORY_SHARING_OFF' };
    // Solo sobre una sincronización pedida y no cerrada; conserva request_id y requested_at
    await deps.query(
      `UPDATE agents
       SET whatsapp_config = jsonb_set(whatsapp_config, ARRAY['coexistence_sync', $2::text],
             (whatsapp_config->'coexistence_sync'->$2) || $3::jsonb)
       WHERE id = $1
         AND whatsapp_config->'coexistence_sync'->$2->>'status' IN ('requested', 'failed', 'pending')`,
      [agent.id, outcome.type, JSON.stringify(entry)],
    );
  }
  return inserted.rows[0]?.id ?? null;
}

// ── web-97: un número de coexistencia nunca pasa por el registro de la Cloud API ──

export const USE_COEXISTENCE_MESSAGE =
  'This number is on the WhatsApp Business app. Connect it with the WhatsApp Business app card.';

/**
 * Guardia de `embedded-signup-complete` y de `/connect`, antes de cualquier escritura y del registro del
 * número (paso 7): registrar en la Cloud API un número de la app WhatsApp Business puede sacarlo de la app
 * del celular. Cuida **el número de la app**, no al agente (web-97b):
 *   1. Agente conectado en coexistencia → 409 `USE_COEXISTENCE`.
 *   2. Agente que estuvo en coexistencia (desconectado) y elige **el mismo** número → 409, diga lo que diga Meta.
 *   3. Cualquier otro caso → `is_on_biz_app` en Meta: `true` → 409; `false` o la consulta falla → se permite
 *      (decisión de web-97: no romper conexiones normales por un fallo de Meta).
 */
export async function assertNotCoexistencePhone(
  agentId: string,
  phoneNumberId: string,
  businessToken: string,
  knownOnBizApp?: boolean,
): Promise<void> {
  const cfg = (await dbQuery<{ whatsapp_config: Record<string, unknown> | null }>(
    'SELECT whatsapp_config FROM agents WHERE id = $1',
    [agentId],
  )).rows[0]?.whatsapp_config;
  const fail = (): never => {
    throw new AppError(409, USE_COEXISTENCE_MESSAGE, 'USE_COEXISTENCE');
  };
  if (cfg?.['connection_mode'] === 'coexistence') {
    if (cfg['connected'] === true) fail(); // 1
    if (cfg['phone_number_id'] === phoneNumberId) fail(); // 2
  }
  let onBizApp = knownOnBizApp; // 3
  if (onBizApp === undefined) {
    try {
      const res = await fetch(`${GRAPH}/${encodeURIComponent(phoneNumberId)}?fields=is_on_biz_app`, {
        headers: { Authorization: `Bearer ${businessToken}` },
      });
      if (res.ok) onBizApp = ((await res.json()) as { is_on_biz_app?: unknown }).is_on_biz_app === true;
      else console.warn(`[whatsapp] is_on_biz_app lookup failed: status=${res.status}`);
    } catch (err) {
      console.warn('[whatsapp] is_on_biz_app lookup threw:', (err as Error).message);
    }
  }
  if (onBizApp === true) fail();
}
