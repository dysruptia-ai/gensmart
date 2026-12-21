/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-94: coexistencia de WhatsApp (A2). Contra la base local (migración 113) y con `fetch` simulado:
 * nunca se llama a Meta.
 */
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pool, query } from '../config/database';
import { AppError } from '../middleware/errorHandler';
import {
  completeCoexistenceSignup,
  defaultDeps,
  publicCoexistenceSync,
  retryFailedCoexistenceSync,
  syncOutcome,
  type CoexistenceDeps,
} from './whatsapp-coexistence.service';
import { dispatchWhatsAppWebhook } from '../routes/whatsapp';

const APP_ID = '111111';
const WABA = '222222222';
const PHONE = '333333333';
let clock = new Date('2026-12-21T10:00:00Z');
const deps: CoexistenceDeps = {
  ...defaultDeps,
  getPlatformToken: async () => 'platform-token',
  clearHealth: async () => undefined,
  appId: () => APP_ID,
  appSecret: () => 'secret',
  now: () => clock,
};

// ── fetch simulado ──
type Reply = { status?: number; body: unknown } | (() => { status?: number; body: unknown });
interface Call { url: string; method: string; body: unknown }
let calls: Call[] = [];
let routes: Array<[RegExp, Reply]> = [];
const realFetch = globalThis.fetch;

function okRoutes(over: Array<[RegExp, Reply]> = []): Array<[RegExp, Reply]> {
  let n = 0;
  return [
    ...over,
    [/oauth\/access_token/, { body: { access_token: 'biz-token' } }],
    [/debug_token/, { body: { data: { is_valid: true, app_id: APP_ID, type: 'SYSTEM_USER', expires_at: 0,
      granular_scopes: [{ scope: 'whatsapp_business_management', target_ids: [WABA, '444444444'] }] } } }],
    [/\/phone_numbers\?/, { body: { data: [
      { id: '555555555', display_phone_number: '+57 300 0000000', is_on_biz_app: false },
      { id: PHONE, display_phone_number: '+57 301 1111111', verified_name: 'Tienda', is_on_biz_app: true, platform_type: 'CLOUD_API' },
    ] } }],
    [/subscribed_apps/, { body: { success: true } }],
    [/smb_app_data/, () => ({ body: { messaging_product: 'whatsapp', request_id: `req-${++n}` } })],
  ];
}

before(() => {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    assert.ok(url.startsWith('https://graph.facebook.com/'), `unexpected fetch ${url}`);
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const hit = routes.find(([re]) => re.test(url));
    if (!hit) return new Response(JSON.stringify({ error: { message: 'no route' } }), { status: 500 });
    const r = typeof hit[1] === 'function' ? hit[1]() : hit[1];
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as typeof fetch;
});

// ── datos ──
const orgIds: string[] = [];
async function newAgent(cfg: Record<string, unknown> = {}): Promise<{ orgId: string; agentId: string }> {
  // Cada prueba conecta el mismo teléfono: se libera de los agentes de pruebas anteriores
  if (orgIds.length) {
    await query(`UPDATE agents SET whatsapp_config = '{}'::jsonb WHERE organization_id = ANY($1::uuid[])`, [orgIds]);
  }
  const suffix = Math.random().toString(36).slice(2, 10);
  const org = await query<{ id: string }>(
    `INSERT INTO organizations (name, slug, plan) VALUES ($1, $1, 'pro') RETURNING id`, [`web94-${suffix}`]);
  const orgId = org.rows[0]!.id;
  orgIds.push(orgId);
  const ag = await query<{ id: string }>(
    `INSERT INTO agents (organization_id, name, system_prompt, llm_provider, llm_model, whatsapp_config)
     VALUES ($1, 'A', 'x', 'openai', 'gpt-4o-mini', $2::jsonb) RETURNING id`, [orgId, JSON.stringify(cfg)]);
  return { orgId, agentId: ag.rows[0]!.id };
}
async function cfgOf(agentId: string): Promise<Record<string, unknown>> {
  return (await query<{ whatsapp_config: Record<string, unknown> }>('SELECT whatsapp_config FROM agents WHERE id = $1', [agentId])).rows[0]!.whatsapp_config;
}
const EVENT = { event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', waba_id: WABA };

async function expectCode(p: Promise<unknown>, code: string): Promise<void> {
  await assert.rejects(p, (e: unknown) => e instanceof AppError && e.code === code);
}

after(async () => {
  globalThis.fetch = realFetch;
  for (const id of orgIds) await query('DELETE FROM organizations WHERE id = $1', [id]);
  await pool.end();
});

function reset(over: Array<[RegExp, Reply]> = []): void {
  calls = [];
  routes = okRoutes(over);
  clock = new Date('2026-12-21T10:00:00Z');
}

test('éxito: WABA por pista, teléfono en la app, sin /register, dos smb_app_data en orden', async () => {
  reset();
  const { orgId, agentId } = await newAgent();
  const r = await completeCoexistenceSignup({ orgId, agentId, fbCode: 'code', signupEvent: EVENT }, deps);
  assert.equal(r.phoneNumberId, PHONE);
  assert.equal(r.wabaId, WABA);
  assert.equal(r.displayPhone, '+57 301 1111111');
  assert.equal(r.verifiedName, 'Tienda');
  assert.equal(r.historySyncQueued, true);
  assert.ok(!calls.some((c) => c.url.includes('/register')));
  const syncs = calls.filter((c) => c.url.includes('smb_app_data'));
  assert.deepEqual(syncs.map((c) => (c.body as { sync_type: string }).sync_type), ['smb_app_state_sync', 'history']);
  assert.ok(syncs.every((c) => c.url.includes(`/v21.0/${PHONE}/`) && c.method === 'POST'));
  const cfg = await cfgOf(agentId);
  assert.equal(cfg['connected'], true);
  assert.equal(cfg['connection_mode'], 'coexistence');
  assert.equal(cfg['phone_number_id'], PHONE);
  assert.equal(typeof cfg['access_token_encrypted'], 'string');
  assert.notEqual(cfg['access_token_encrypted'], 'biz-token');
  assert.equal(cfg['coexistence_connected_at'], clock.toISOString());
  const sync = cfg['coexistence_sync'] as Record<string, { status: string; request_id?: string }>;
  assert.equal(sync['contacts']!.status, 'requested');
  assert.equal(sync['contacts']!.request_id, 'req-1');
  assert.equal(sync['history']!.request_id, 'req-2');
  const ch = await query<{ channels: string[] }>('SELECT channels FROM agents WHERE id = $1', [agentId]);
  assert.ok(ch.rows[0]!.channels.includes('whatsapp'));
  // /status no expone request_id
  const pub = publicCoexistenceSync(cfg, clock);
  assert.deepEqual(pub, { contacts: { status: 'requested' }, history: { status: 'requested' }, canRetry: false });
  // retry no vuelve a pedir lo que ya está requested
  calls = [];
  const retry = await retryFailedCoexistenceSync(agentId, orgId, deps);
  assert.deepEqual(retry.retried, []);
  assert.equal(calls.length, 0);
});

test('errores del contrato', async () => {
  reset();
  const a = await newAgent({ connected: true, phone_number_id: '999999999' });
  await expectCode(completeCoexistenceSignup({ orgId: a.orgId, agentId: a.agentId, fbCode: 'c', signupEvent: EVENT }, deps), 'AGENT_ALREADY_CONNECTED');

  const b = await newAgent();
  await expectCode(completeCoexistenceSignup({ orgId: a.orgId, agentId: b.agentId, fbCode: 'c' }, deps), 'NOT_FOUND');

  // dos WABAs y sin pista → NO_WABA_SHARED; pista no compartida → igual
  reset();
  await expectCode(completeCoexistenceSignup({ orgId: b.orgId, agentId: b.agentId, fbCode: 'c' }, deps), 'NO_WABA_SHARED');
  await expectCode(completeCoexistenceSignup({ orgId: b.orgId, agentId: b.agentId, fbCode: 'c',
    signupEvent: { event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', waba_id: '777777777' } }, deps), 'NO_WABA_SHARED');
  // pista de otro evento se ignora
  await expectCode(completeCoexistenceSignup({ orgId: b.orgId, agentId: b.agentId, fbCode: 'c',
    signupEvent: { event: 'FINISH', waba_id: WABA } }, deps), 'NO_WABA_SHARED');

  reset([[/\/phone_numbers\?/, { body: { data: [{ id: PHONE, is_on_biz_app: false }] } }]]);
  await expectCode(completeCoexistenceSignup({ orgId: b.orgId, agentId: b.agentId, fbCode: 'c', signupEvent: EVENT }, deps), 'NOT_ON_BUSINESS_APP');

  reset([[/\/phone_numbers\?/, { body: { data: [] } }]]);
  await expectCode(completeCoexistenceSignup({ orgId: b.orgId, agentId: b.agentId, fbCode: 'c', signupEvent: EVENT }, deps), 'NO_PHONE_FOUND');

  reset([[/oauth\/access_token/, { status: 400, body: { error: { message: 'expired' } } }]]);
  await expectCode(completeCoexistenceSignup({ orgId: b.orgId, agentId: b.agentId, fbCode: 'c', signupEvent: EVENT }, deps), 'CODE_EXCHANGE_FAILED');

  reset([[/debug_token/, { body: { data: { is_valid: false } } }]]);
  await expectCode(completeCoexistenceSignup({ orgId: b.orgId, agentId: b.agentId, fbCode: 'c', signupEvent: EVENT }, deps), 'INVALID_FB_TOKEN');
  reset([[/debug_token/, { body: { data: { is_valid: true, app_id: '9', granular_scopes: [] } } }]]);
  await expectCode(completeCoexistenceSignup({ orgId: b.orgId, agentId: b.agentId, fbCode: 'c', signupEvent: EVENT }, deps), 'INVALID_FB_TOKEN');

  reset([[/subscribed_apps/, { status: 400, body: { error: { message: 'no' } } }]]);
  await expectCode(completeCoexistenceSignup({ orgId: b.orgId, agentId: b.agentId, fbCode: 'c', signupEvent: EVENT }, deps), 'WEBHOOK_SUBSCRIBE_FAILED');
  assert.equal((await cfgOf(b.agentId))['connected'], undefined);

  // teléfono ya usado por un agente de otra organización
  reset();
  await newAgent({ connected: true, phone_number_id: PHONE });
  await expectCode(completeCoexistenceSignup({ orgId: b.orgId, agentId: b.agentId, fbCode: 'c', signupEvent: EVENT }, deps), 'PHONE_ALREADY_CONNECTED');
  await query(`UPDATE agents SET whatsapp_config = '{}'::jsonb WHERE whatsapp_config->>'phone_number_id' = $1`, [PHONE]);
});

test('smb_app_data falla: la conexión queda hecha, estado failed; reintento dentro y fuera de 24 h', async () => {
  reset([[/smb_app_data/, { status: 400, body: { error: { code: 100, message: 'bad' } } }]]);
  const { orgId, agentId } = await newAgent();
  const r = await completeCoexistenceSignup({ orgId, agentId, fbCode: 'c', signupEvent: EVENT }, deps);
  assert.equal(r.historySyncQueued, false);
  let cfg = await cfgOf(agentId);
  assert.equal(cfg['connected'], true);
  const sync = cfg['coexistence_sync'] as Record<string, { status: string; error?: string }>;
  assert.equal(sync['contacts']!.status, 'failed');
  assert.equal(sync['history']!.error, '100: bad');
  assert.ok(!JSON.stringify(cfg['coexistence_sync']).includes('biz-token'));
  assert.equal(publicCoexistenceSync(cfg, clock)?.canRetry, true);

  // solo contactos se reintenta con éxito; historial falla otra vez
  let n = 0;
  routes = okRoutes([[/smb_app_data/, () => (++n === 1 ? { body: { request_id: 'r-ok' } } : { status: 500, body: {} })]]);
  calls = [];
  clock = new Date('2026-12-22T09:00:00Z');
  const retry = await retryFailedCoexistenceSync(agentId, orgId, deps);
  assert.deepEqual(retry.retried, ['contacts', 'history']);
  assert.equal(retry.coexistenceSync.contacts.status, 'requested');
  assert.equal(retry.coexistenceSync.history.status, 'failed');
  // el token guardado (cifrado) se usó
  assert.ok(calls.every((c) => c.url.includes(`/${PHONE}/smb_app_data`)));

  calls = [];
  routes = okRoutes();
  const again = await retryFailedCoexistenceSync(agentId, orgId, deps);
  assert.deepEqual(again.retried, ['history']);
  assert.equal(calls.length, 1);

  // marcar historial fallado otra vez y pasar las 24 h
  await query(`UPDATE agents SET whatsapp_config = jsonb_set(whatsapp_config, '{coexistence_sync,history,status}', '"failed"') WHERE id = $1`, [agentId]);
  clock = new Date('2026-12-22T10:00:01Z');
  await expectCode(retryFailedCoexistenceSync(agentId, orgId, deps), 'SYNC_WINDOW_EXPIRED');
  cfg = await cfgOf(agentId);
  assert.equal(publicCoexistenceSync(cfg, clock)?.canRetry, false);
});

test('syncOutcome: progreso 100, historial apagado y contactos', () => {
  assert.deepEqual(syncOutcome('history', { history: [{ metadata: { phase: 2, chunk_order: 3, progress: 100 } }] }), { type: 'history', entry: 'completed' });
  assert.equal(syncOutcome('history', { history: [{ metadata: { phase: 1, progress: 40 } }] }), null);
  assert.deepEqual(syncOutcome('history', { history: [{ errors: [{ code: 2593109 }] }] }), { type: 'history', entry: 'sharing_off' });
  assert.deepEqual(syncOutcome('smb_app_state_sync', { state_sync: [{ type: 'contact', action: 'add' }] }), { type: 'contacts', entry: 'completed' });
  assert.equal(syncOutcome('smb_message_echoes', { message_echoes: [] }), null);
});

test('dispatcher: los 4 campos guardan una fila; un fallo no detiene el resto; messages sigue igual', async () => {
  reset();
  const { orgId, agentId } = await newAgent();
  await completeCoexistenceSignup({ orgId, agentId, fbCode: 'c', signupEvent: EVENT }, deps);
  const meta = { display_phone_number: '573011111111', phone_number_id: PHONE };
  await dispatchWhatsAppWebhook({
    object: 'whatsapp_business_account',
    entry: [{
      id: WABA,
      changes: [
        { field: 'smb_message_echoes', value: { messaging_product: 'whatsapp', metadata: meta, message_echoes: [{ id: 'wamid.1', type: 'text', text: { body: 'hola' } }] } },
        { field: 'history', value: { messaging_product: 'whatsapp', metadata: meta, history: [{ metadata: { phase: 2, chunk_order: 1, progress: 100 }, threads: [] }] } },
        // payload que no se puede serializar como jsonb válido (\u0000) → falla el INSERT y sigue
        { field: 'smb_message_echoes', value: { metadata: meta, bad: 'x\u0000y' } },
        { field: 'smb_app_state_sync', value: { messaging_product: 'whatsapp', metadata: meta, state_sync: [{ type: 'contact', action: 'add', contact: { phone_number: '16505551234' } }] } },
        // sin metadata: se ubica por entry.id (WABA)
        { field: 'account_update', value: { event: 'PARTNER_REMOVED', waba_info: { waba_id: WABA } } },
        // messages sin mensajes ni statuses: no hace nada y no guarda
        { field: 'messages', value: { metadata: meta } },
      ],
    }],
  });
  const rows = await query<{ field: string; n: string }>(
    `SELECT field, count(*) AS n FROM coexistence_sync_payloads WHERE agent_id = $1 GROUP BY field ORDER BY field`, [agentId]);
  assert.deepEqual(rows.rows.map((r) => [r.field, Number(r.n)]), [
    ['account_update', 1], ['history', 1], ['smb_app_state_sync', 1], ['smb_message_echoes', 1],
  ]);
  const one = await query<{ organization_id: string; processed_at: string | null; waba_id: string; payload: { message_echoes?: unknown[] } }>(
    `SELECT organization_id, processed_at, waba_id, payload FROM coexistence_sync_payloads WHERE agent_id = $1 AND field = 'smb_message_echoes'`, [agentId]);
  assert.equal(one.rows[0]!.organization_id, orgId);
  // web-96: los ecos se procesan en el momento (antes quedaban sin procesar)
  assert.ok(one.rows[0]!.processed_at);
  assert.equal(one.rows[0]!.payload.message_echoes?.length, 1);
  // nada de mensajes ni conversaciones
  const conv = await query('SELECT 1 FROM conversations WHERE agent_id = $1', [agentId]);
  assert.equal(conv.rows.length, 0);
  // estados de sincronización completados, conservando request_id
  const sync = (await cfgOf(agentId))['coexistence_sync'] as Record<string, { status: string; request_id?: string }>;
  assert.equal(sync['history']!.status, 'completed');
  assert.equal(sync['history']!.request_id, 'req-2');
  assert.equal(sync['contacts']!.status, 'completed');

  // sin agente: no rompe
  await dispatchWhatsAppWebhook({ entry: [{ id: '000000001', changes: [{ field: 'history', value: { metadata: { phone_number_id: '000000002' } } }] }] });
});

test('la ruta solo suma lo de coexistencia y embedded-signup-complete conserva /register', () => {
  const src = readFileSync(join(__dirname, '../routes/whatsapp.ts'), 'utf8');
  assert.match(src, /'\/coexistence-signup-complete'/);
  assert.match(src, /'\/coexistence-sync\/:agentId\/retry'/);
  assert.match(src, /if \(isCoexistenceField\(field\)\)/);
  assert.match(src, /'\/embedded-signup-complete'/);
  assert.match(src, /\$\{phoneNumberId\}\/register/);
  const svc = readFileSync(join(__dirname, 'whatsapp-coexistence.service.ts'), 'utf8');
  assert.doesNotMatch(svc, /\/register/);
  assert.doesNotMatch(svc, /console\.\w+\([^)]*(businessToken|platformToken|JSON\.stringify\(value)/);
});
