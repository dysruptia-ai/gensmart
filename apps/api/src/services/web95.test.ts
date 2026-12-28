/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-95: importación de coexistencia (contactos, historial, desconexión) contra la base local.
 * Sin Meta, sin LLM y sin sockets reales: las dependencias externas son simuladas.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pool, query } from '../config/database';
import {
  defaultImportDeps,
  historyMessageContent,
  pendingPayloads,
  processCoexistencePayload,
  sortHistoryChunks,
  type ImportDeps,
} from './coexistence-import.service';
import { UNREAD_SQL } from './inbox-query.service';
import { buildHistory, type HistoryRow } from './tool-loop.service';

const NOW = new Date('2026-12-21T10:00:00Z');
const BIZ = '573011111111';
const sec = (d: Date): string => String(Math.floor(d.getTime() / 1000));
const daysAgo = (n: number): Date => new Date(NOW.getTime() - n * 86400000);

interface Spy {
  limitChecks: number;
  notified: number;
  failures: string[];
  emits: Array<{ event: string; payload: Record<string, unknown> }>;
}
function makeDeps(limit: { current: number; limit: number } = { current: 0, limit: -1 }): { deps: ImportDeps; spy: Spy } {
  const spy: Spy = { limitChecks: 0, notified: 0, failures: [], emits: [] };
  const deps: ImportDeps = {
    ...defaultImportDeps,
    checkContactLimit: async () => {
      spy.limitChecks += 1;
      return { allowed: limit.limit < 0 || limit.current < limit.limit, current: limit.current, limit: limit.limit, demoAgentId: null };
    },
    notifyContactLimitReached: async () => {
      spy.notified += 1;
    },
    recordChannelAuthFailure: async (_a, _c, code) => {
      spy.failures.push(code);
    },
    emit: (_org, event, payload) => {
      spy.emits.push({ event, payload });
    },
    now: () => NOW,
  };
  return { deps, spy };
}

const orgIds: string[] = [];
const userIds: string[] = [];
let phoneSeq = 0;
async function setup(cfg: Record<string, unknown> = { connected: true, connection_mode: 'coexistence', phone_number_id: '', display_phone_number: '+57 301 1111111', coexistence_sync: { contacts: { status: 'requested' }, history: { status: 'requested' } } }) {
  const suffix = Math.random().toString(36).slice(2, 10);
  if (cfg['phone_number_id'] === '') cfg = { ...cfg, phone_number_id: `95${Date.now()}${++phoneSeq}` };
  const org = await query<{ id: string }>(`INSERT INTO organizations (name, slug, plan) VALUES ($1, $1, 'pro') RETURNING id`, [`web95-${suffix}`]);
  const orgId = org.rows[0]!.id;
  orgIds.push(orgId);
  const user = await query<{ id: string }>(
    `INSERT INTO users (email, password_hash, name, created_at) VALUES ($1, 'x', 'U', '2020-01-01') RETURNING id`,
    [`web95-${suffix}@example.test`],
  );
  userIds.push(user.rows[0]!.id);
  await query(`INSERT INTO user_organizations (user_id, organization_id, role) VALUES ($1, $2, 'owner')`, [user.rows[0]!.id, orgId]);
  const ag = await query<{ id: string }>(
    `INSERT INTO agents (organization_id, name, system_prompt, llm_provider, llm_model, whatsapp_config, channels)
     VALUES ($1, 'A', 'x', 'openai', 'gpt-4o-mini', $2::jsonb, '["whatsapp"]'::jsonb) RETURNING id`,
    [orgId, JSON.stringify(cfg)],
  );
  return { orgId, agentId: ag.rows[0]!.id, userId: user.rows[0]!.id };
}
async function payload(orgId: string, agentId: string, field: string, value: unknown, receivedAgo = '0 minutes'): Promise<string> {
  const r = await query<{ id: string }>(
    `INSERT INTO coexistence_sync_payloads (organization_id, agent_id, field, payload, received_at)
     VALUES ($1, $2, $3, $4::jsonb, NOW() - $5::interval) RETURNING id`,
    [orgId, agentId, field, JSON.stringify(value), receivedAgo],
  );
  return r.rows[0]!.id;
}
async function cfgOf(agentId: string): Promise<Record<string, unknown>> {
  return (await query<{ whatsapp_config: Record<string, unknown> }>('SELECT whatsapp_config FROM agents WHERE id = $1', [agentId])).rows[0]!.whatsapp_config;
}
interface SyncEntry { status: string; counts: Record<string, number>; progress: Record<string, number> }
async function syncOf(agentId: string, type: 'contacts' | 'history'): Promise<SyncEntry> {
  return ((await cfgOf(agentId))['coexistence_sync'] as Record<string, SyncEntry>)[type]!;
}

after(async () => {
  for (const id of orgIds) await query('DELETE FROM organizations WHERE id = $1', [id]);
  for (const id of userIds) await query('DELETE FROM users WHERE id = $1', [id]);
  await pool.end();
});

const contact = (phone: string | undefined, name: string | null, action = 'add') => ({
  type: 'contact',
  action,
  contact: { ...(name ? { full_name: name, first_name: name.split(' ')[0] } : {}), ...(phone ? { phone_number: phone } : {}), user_id: 'US.1' },
  metadata: { timestamp: sec(NOW) },
});

// ── Contactos ──

test('contactos: crea, completa solo nombres vacíos, omite sin teléfono, ignora remove, idempotente', async () => {
  const { orgId, agentId } = await setup();
  await query(`INSERT INTO contacts (organization_id, phone, name) VALUES ($1, '573000000001', NULL), ($1, '573000000002', 'Ya Tiene')`, [orgId]);
  const value = {
    metadata: { display_phone_number: BIZ, phone_number_id: '999' },
    state_sync: [
      contact('573000000001', 'Ana Pérez'),
      contact('573000000002', 'Otro Nombre'),
      contact('+57 300 000 0003', 'Luis'),
      contact(undefined, 'Sin Teléfono'),
      contact('573000000004', null, 'remove'),
    ],
  };
  const id = await payload(orgId, agentId, 'smb_app_state_sync', value);
  const { deps } = makeDeps();
  assert.equal(await processCoexistencePayload(id, deps), 'processed');

  const rows = (await query<{ phone: string; name: string | null; source_channel: string; agent_id: string | null }>(
    `SELECT phone, name, source_channel, agent_id FROM contacts WHERE organization_id = $1 ORDER BY phone`, [orgId])).rows;
  assert.deepEqual(rows.map((r) => [r.phone, r.name]), [
    ['573000000001', 'Ana Pérez'],
    ['573000000002', 'Ya Tiene'],
    ['573000000003', 'Luis'],
  ]);
  assert.equal(rows[2]!.source_channel, 'whatsapp');
  assert.equal(rows[2]!.agent_id, agentId);
  const c = (await syncOf(agentId, 'contacts'));
  assert.equal(c.status, 'completed');
  assert.deepEqual(c.counts, { created: 1, updated: 1, skipped: 2, no_phone: 1, limit: 0 });

  // Idempotente: reprocesar la misma fila (forzado) no crea nada
  await query('UPDATE coexistence_sync_payloads SET processed_at = NULL WHERE id = $1', [id]);
  await processCoexistencePayload(id, deps);
  assert.equal((await query('SELECT 1 FROM contacts WHERE organization_id = $1', [orgId])).rowCount, 3);
  assert.equal(await processCoexistencePayload(id, deps), 'skipped'); // ya procesada
});

test('contactos: respeta el límite del plan y avisa una sola vez', async () => {
  const { orgId, agentId } = await setup();
  await query(`INSERT INTO contacts (organization_id, phone) VALUES ($1, '573100000009')`, [orgId]);
  const id = await payload(orgId, agentId, 'smb_app_state_sync', {
    state_sync: [contact('573100000001', 'A'), contact('573100000002', 'B'), contact('573100000003', 'C'), contact('573100000009', 'Existente')],
  });
  const { deps, spy } = makeDeps({ current: 8, limit: 9 }); // cabe uno más
  await processCoexistencePayload(id, deps);
  assert.equal(spy.limitChecks, 1);
  assert.equal(spy.notified, 1);
  const n = await query<{ phone: string; name: string | null }>(`SELECT phone, name FROM contacts WHERE organization_id = $1 ORDER BY phone`, [orgId]);
  assert.deepEqual(n.rows.map((r) => r.phone), ['573100000001', '573100000009']);
  assert.equal(n.rows[1]!.name, 'Existente'); // los existentes se siguen actualizando
  assert.equal((await syncOf(agentId, 'contacts')).counts['limit'], 2);
});

// ── Historial ──

function msg(id: string, at: Date, fromCustomer: boolean, extra: Record<string, unknown> = { type: 'text', text: { body: `hola ${id}` } }) {
  return fromCustomer
    ? { from: '573200000001', from_user_id: 'US.9', id, timestamp: sec(at), ...extra, history_context: { status: 'READ' } }
    : { from: BIZ, to: '573200000001', id, timestamp: sec(at), ...extra, history_context: { status: 'DELIVERED' } };
}

test('historial: lotes desordenados, cliente vs. negocio, reciente activa y vieja cerrada, sin no leídos ni duplicados', async () => {
  const { orgId, agentId, userId } = await setup();
  const recent = {
    metadata: { phase: 0, chunk_order: 2, progress: 40 },
    threads: [{
      id: '573200000001',
      context: { wa_id: '573200000001', user_id: 'US.9' },
      messages: [
        msg('wamid.r1', daysAgo(2), true),
        msg('wamid.r2', daysAgo(1.9), false),
        msg('wamid.r3', daysAgo(1.8), true, { type: 'media_placeholder' }),
        msg('wamid.r4', daysAgo(1.7), true, { type: 'image', image: { caption: 'mira esto' } }),
        msg('wamid.r5', daysAgo(1.6), true, { type: 'location', location: {} }),
      ],
    }],
  };
  const old = {
    metadata: { phase: 1, chunk_order: 1, progress: 70 },
    threads: [
      { context: { wa_id: '573200000002' }, messages: [{ ...msg('wamid.o1', daysAgo(40), true), from: '573200000002' }] },
      { context: { user_id: 'US.x', username: '@sinfono' }, messages: [msg('wamid.n1', daysAgo(40), true)] },
    ],
  };
  // Llegan desordenados dentro del payload
  const id = await payload(orgId, agentId, 'history', { metadata: { display_phone_number: BIZ }, history: [old, recent] });
  const { deps, spy } = makeDeps();
  assert.equal(await processCoexistencePayload(id, deps), 'processed');

  const convs = (await query<{ id: string; status: string; message_count: number; created_at: Date; last_message_at: Date; channel_metadata: Record<string, unknown>; handed_off_at: Date | null; phone: string }>(
    `SELECT c.id, c.status, c.message_count, c.created_at, c.last_message_at, c.channel_metadata, c.handed_off_at, co.phone
     FROM conversations c JOIN contacts co ON co.id = c.contact_id WHERE c.agent_id = $1 ORDER BY co.phone`, [agentId])).rows;
  assert.equal(convs.length, 2);
  const [r, o] = convs;
  assert.equal(r!.status, 'active');
  assert.equal(o!.status, 'closed');
  assert.equal(r!.message_count, 5);
  assert.equal(r!.created_at.toISOString(), daysAgo(2).toISOString());
  assert.equal(r!.last_message_at.toISOString(), new Date(Math.floor(daysAgo(1.6).getTime() / 1000) * 1000).toISOString());
  assert.deepEqual(r!.channel_metadata, { wa_from: '573200000001', imported_history: true });
  assert.equal(r!.handed_off_at, null);

  const msgs = (await query<{ role: string; content: string; metadata: Record<string, unknown>; external_id: string }>(
    `SELECT role, content, metadata, external_id FROM messages WHERE conversation_id = $1 ORDER BY created_at`, [r!.id])).rows;
  assert.deepEqual(msgs.map((m) => [m.role, m.content]), [
    ['user', 'hola wamid.r1'],
    ['human', 'hola wamid.r2'],
    ['user', '[Archivo]'],
    ['user', 'mira esto'],
    ['user', '[Mensaje no compatible: location]'],
  ]);
  assert.deepEqual(msgs[1]!.metadata, { imported: true, source: 'business_app' });
  assert.ok(!('sentBy' in msgs[1]!.metadata));
  assert.deepEqual(msgs[2]!.metadata, { imported: true, media_placeholder: true });
  assert.equal(msgs[0]!.external_id, 'wamid.r1');

  // Sin no leídos para el equipo
  const unread = await query(`SELECT 1 FROM conversations c WHERE c.agent_id = $1 AND ${UNREAD_SQL('$2')}`, [agentId, userId]);
  assert.equal(unread.rowCount, 0);

  // Un socket por conversación, no por mensaje
  assert.equal(spy.emits.length, 2);
  assert.ok(spy.emits.every((e) => e.event === 'conversation:update'));

  const h = (await syncOf(agentId, 'history'));
  assert.equal(h.status, 'requested');
  assert.deepEqual(h.progress, { 0: 40, 1: 70 });
  assert.equal(h.counts.skipped_no_phone, 1);
  assert.equal(h.counts.media_placeholders, 1);

  // Reprocesar: sin duplicados
  await query('UPDATE coexistence_sync_payloads SET processed_at = NULL WHERE id = $1', [id]);
  await processCoexistencePayload(id, deps);
  assert.equal((await query(`SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.agent_id = $1`, [agentId])).rowCount, 6);

  // Otro lote del mismo hilo (fase vieja) va a la misma conversación; progreso 100 → completed
  const id2 = await payload(orgId, agentId, 'history', { history: [{ metadata: { phase: 2, chunk_order: 1, progress: 100 }, threads: [
    { id: '573200000001', messages: [msg('wamid.r0', daysAgo(120), true), msg('wamid.r1', daysAgo(2), true)] },
  ] }] });
  await processCoexistencePayload(id2, deps);
  const after2 = (await query<{ n: number; created_at: Date; status: string }>(
    `SELECT COUNT(*)::int AS n, MIN(c.created_at) AS created_at, MIN(c.status) AS status FROM conversations c WHERE c.agent_id = $1 AND c.contact_id = (SELECT id FROM contacts WHERE organization_id = $2 AND phone = '573200000001')`,
    [agentId, orgId])).rows[0]!;
  assert.equal(after2.n, 1);
  assert.equal(after2.status, 'active');
  assert.equal(after2.created_at.toISOString(), new Date(Math.floor(daysAgo(120).getTime() / 1000) * 1000).toISOString());
  const h2 = (await syncOf(agentId, 'history'));
  assert.equal(h2.status, 'completed');
  assert.deepEqual(h2.progress, { 0: 40, 1: 70, 2: 100 });
});

test('historial: error 2593109 → declined', async () => {
  const { orgId, agentId } = await setup();
  const id = await payload(orgId, agentId, 'history', { history: [{ errors: [{ code: 2593109, title: 'History sync is turned off' }] }] });
  await processCoexistencePayload(id, makeDeps().deps);
  assert.equal((await syncOf(agentId, 'history')).status, 'declined');
  assert.equal((await query('SELECT 1 FROM conversations WHERE agent_id = $1', [agentId])).rowCount, 0);
});

test('historial: contenido por tipo y orden de lotes', () => {
  assert.deepEqual(historyMessageContent({ type: 'video', video: {} }), { content: '[Archivo]', mediaPlaceholder: true });
  assert.deepEqual(historyMessageContent({ type: 'document', document: { caption: 'factura' } }), { content: 'factura', mediaPlaceholder: false });
  assert.equal(historyMessageContent({ type: 'reaction' }).content, '[Mensaje no compatible: reaction]');
  const sorted = sortHistoryChunks([
    { metadata: { phase: 1, chunk_order: 2 } }, { metadata: { phase: 0, chunk_order: 3 } }, { metadata: { phase: 1, chunk_order: 1 } },
  ]);
  assert.deepEqual(sorted.map((c) => `${String(c.metadata?.phase)}.${String(c.metadata?.chunk_order)}`), ['0.3', '1.1', '1.2']);
});

test('lo importado nunca llama al LLM ni cuenta uso', () => {
  const src = readFileSync(join(__dirname, 'coexistence-import.service.ts'), 'utf8');
  for (const forbidden of ['incrementMessages', 'incrementWhatsAppMessages', 'messageQueue', 'pushToBuffer', 'llm.service', 'chatCompletion', 'needs_attention', 'handed_off_at']) {
    assert.ok(!src.includes(forbidden), `no debe usar ${forbidden}`);
  }
});

test('contexto: un mensaje human de business_app entra al historial del LLM como los del takeover', () => {
  const rows: HistoryRow[] = [
    { role: 'user', content: 'hola', metadata: { imported: true } },
    { role: 'human', content: 'claro, te ayudo', metadata: { imported: true, source: 'business_app' } },
    { role: 'human', content: 'del takeover', metadata: { sentBy: 'x' } },
    { role: 'user', content: 'gracias', metadata: null },
  ] as HistoryRow[];
  const out = buildHistory(rows, 20);
  assert.deepEqual(out.map((m) => [m.role, m.content]), [
    ['user', 'hola'], ['assistant', '[Message written by a member of the business team (not the customer)]: claro, te ayudo'], ['assistant', '[Message written by a member of the business team (not the customer)]: del takeover'], ['user', 'gracias'],
  ]);
});

// ── Desconexión ──

test('account_update: desconecta solo agentes de coexistencia; ignora WABAs normales y otros eventos', async () => {
  const { orgId, agentId } = await setup();
  const { deps, spy } = makeDeps();
  const ignoredEv = await payload(orgId, agentId, 'account_update', { event: 'PARTNER_ADDED' });
  assert.equal(await processCoexistencePayload(ignoredEv, deps), 'processed');
  assert.equal((await cfgOf(agentId))['connected'], true);

  const reconnected = await payload(orgId, agentId, 'account_update', { event: 'ACCOUNT_RECONNECTED' });
  await processCoexistencePayload(reconnected, deps);
  assert.equal((await cfgOf(agentId))['connected'], true);

  const removed = await payload(orgId, agentId, 'account_update', {
    event: 'PARTNER_REMOVED',
    waba_info: { waba_id: '1', owner_business_id: '2' },
    disconnection_info: { reason: 'COMPANION_INACTIVITY', initiated_by: 'SYSTEM' },
  });
  await processCoexistencePayload(removed, deps);
  const cfg = await cfgOf(agentId);
  assert.equal(cfg['connected'], false);
  assert.equal(cfg['disconnection_reason'], 'COMPANION_INACTIVITY');
  assert.equal(cfg['initiated_by'], 'SYSTEM');
  assert.equal(cfg['coexistence_disconnected_at'], NOW.toISOString());
  assert.ok(cfg['phone_number_id']); // el aviso "desconectado" necesita la cuenta
  assert.deepEqual(spy.failures, ['COEXISTENCE_COMPANION_INACTIVITY']);

  const offboard = await setup();
  await processCoexistencePayload(await payload(offboard.orgId, offboard.agentId, 'account_update', { event: 'ACCOUNT_OFFBOARDED' }), deps);
  assert.equal((await cfgOf(offboard.agentId))['connected'], false);
  assert.equal((await cfgOf(offboard.agentId))['disconnection_reason'], 'ACCOUNT_OFFBOARDED');

  const normal = await setup({ connected: true, phone_number_id: '' });
  await processCoexistencePayload(await payload(normal.orgId, normal.agentId, 'account_update', { event: 'PARTNER_REMOVED' }), deps);
  assert.equal((await cfgOf(normal.agentId))['connected'], true);
  assert.equal(spy.failures.length, 2);
});

// ── Worker ──

test('worker: error guardado sin datos personales, reintento hasta 3 y barrido (sin ecos ni recientes)', async () => {
  const { orgId, agentId } = await setup();
  const { deps } = makeDeps();
  let fail = true;
  const flaky: ImportDeps = {
    ...deps,
    query: (async (text: string, params?: unknown[]) => {
      if (fail && text.startsWith('SELECT id, name FROM contacts')) throw Object.assign(new Error('boom 573300000001'), { code: '40001' });
      return deps.query(text, params);
    }) as ImportDeps['query'],
  };
  const id = await payload(orgId, agentId, 'smb_app_state_sync', { state_sync: [contact('573300000001', 'X')] }, '3 minutes');
  const echo = await payload(orgId, agentId, 'smb_message_echoes', { message_echoes: [] }, '3 minutes');
  const fresh = await payload(orgId, agentId, 'history', { history: [] }, '0 minutes');

  assert.equal(await processCoexistencePayload(id, flaky), 'failed');
  let row = (await query<{ error: string; processed_at: Date | null }>('SELECT error, processed_at FROM coexistence_sync_payloads WHERE id = $1', [id])).rows[0]!;
  assert.equal(row.error, '1|PG_40001');
  assert.equal(row.processed_at, null);

  let pending = (await pendingPayloads()).map((p) => p.id);
  assert.ok(pending.includes(id));
  assert.ok(!pending.includes(echo));
  assert.ok(!pending.includes(fresh));
  assert.equal(await processCoexistencePayload(echo, deps), 'skipped');

  await processCoexistencePayload(id, flaky);
  await processCoexistencePayload(id, flaky);
  row = (await query<{ error: string; processed_at: Date | null }>('SELECT error, processed_at FROM coexistence_sync_payloads WHERE id = $1', [id])).rows[0]!;
  assert.equal(row.error, '3|PG_40001');
  pending = (await pendingPayloads()).map((p) => p.id);
  assert.ok(!pending.includes(id));
  fail = false;
  assert.equal(await processCoexistencePayload(id, flaky), 'skipped');

  // Un intento que se recupera limpia el error
  await query(`UPDATE coexistence_sync_payloads SET error = '1|PG_40001' WHERE id = $1`, [id]);
  assert.equal(await processCoexistencePayload(id, flaky), 'processed');
  row = (await query<{ error: string; processed_at: Date | null }>('SELECT error, processed_at FROM coexistence_sync_payloads WHERE id = $1', [id])).rows[0]!;
  assert.equal(row.error, null);
  assert.ok(row.processed_at);
});
