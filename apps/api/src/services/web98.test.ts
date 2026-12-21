/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-98: seguimiento proactivo (B1 + B2 + B3).
 * - Siempre: planes, cadencia, horario silencioso, horario inteligente, ventanas, reglas duras, decisión de la
 *   IA (parser) y revisión del código (dónde se programa y se cancela).
 * - Con WEB98_DB_TEST=1: base local. La cola es simulada (setFollowupQueueForTests), la IA y el envío al canal
 *   también (RunDeps): nunca llama a un modelo ni a Meta.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  PARTNER_PLAN_LIMITS,
  PLAN_LIMITS,
  PROACTIVE_CADENCE,
  limitsForAgent,
  normalizeProactiveConfig,
  proactiveConfigSchema,
} from '@gensmart/shared';
import {
  computeAttemptTime,
  followupJobId,
  hardRuleReason,
  inQuietHours,
  parseDecision,
  parseSmartTime,
  shiftOutOfQuietHours,
  windowVerdict,
  type RunDeps,
} from './proactive-followup.service';

const src = (p: string): string => readFileSync(join(__dirname, '..', p), 'utf8');
const H = 60 * 60 * 1000;
const NO_QUIET = { start: '00:00', end: '00:00' };
const TZ = 'America/Bogota'; // UTC-5, sin horario de verano

// ── Planes ──
test('planes: proactiveFollowups solo en Pro y Enterprise; socio y demo con todo', () => {
  assert.equal(PLAN_LIMITS.solo.proactiveFollowups, false);
  assert.equal(PLAN_LIMITS.starter.proactiveFollowups, false);
  assert.equal(PLAN_LIMITS.pro.proactiveFollowups, true);
  assert.equal(PLAN_LIMITS.enterprise.proactiveFollowups, true);
  assert.equal(PARTNER_PLAN_LIMITS.proactiveFollowups, true);
  assert.equal(limitsForAgent('solo', { partner_demo_of: 'p1' }).proactiveFollowups, true);
  assert.equal(limitsForAgent('partner', { partner_demo_of: 'p1' }).proactiveFollowups, true);
  assert.equal(limitsForAgent('starter', null).proactiveFollowups, false);
});

test('configuración: zod y valores por defecto', () => {
  assert.equal(proactiveConfigSchema.safeParse({ enabled: true, objective: 'sales' }).success, true);
  assert.equal(proactiveConfigSchema.safeParse({ enabled: true, objective: 'nope' }).success, false);
  assert.equal(proactiveConfigSchema.safeParse({ enabled: true, objective: 'sales', quiet_hours: { start: '25:00', end: '08:00' } }).success, false);
  assert.equal(proactiveConfigSchema.safeParse({ enabled: true, objective: 'sales', extra: 1 }).success, false);
  const d = normalizeProactiveConfig({});
  assert.deepEqual(d, { enabled: false, objective: 'other', preset: 'other', quiet_hours: { start: '20:00', end: '08:00' }, template_id: null });
  assert.equal(normalizeProactiveConfig({ enabled: true, objective: 'leads' }).preset, 'leads');
});

test('jobId sin ":" (BullMQ)', () => {
  const id = followupJobId('c1', 2);
  assert.equal(id, 'agent-followup-c1-2');
  assert.equal(id.includes(':'), false);
});

// ── Horario silencioso ──
test('horario silencioso 20:00–08:00 en la zona de la organización', () => {
  const qh = { start: '20:00', end: '08:00' };
  // 2026-12-21 01:00 UTC = 20:00 del 20 en Bogotá → dentro
  assert.equal(inQuietHours(new Date('2026-12-21T01:00:00Z'), TZ, qh), true);
  // 13:00 UTC = 08:00 Bogotá → fuera (end excluido)
  assert.equal(inQuietHours(new Date('2026-12-21T13:00:00Z'), TZ, qh), false);
  // 00:59 UTC = 19:59 → fuera
  assert.equal(inQuietHours(new Date('2026-12-21T00:59:00Z'), TZ, qh), false);
  // 03:30 Bogotá → se corre a las 08:00 Bogotá
  assert.equal(shiftOutOfQuietHours(new Date('2026-12-21T08:30:00Z'), TZ, qh).toISOString(), '2026-12-21T13:00:00.000Z');
  // fuera: igual
  const noon = new Date('2026-12-21T17:00:00Z');
  assert.equal(shiftOutOfQuietHours(noon, TZ, qh).getTime(), noon.getTime());
  // mismo inicio y fin = sin horario silencioso
  assert.equal(inQuietHours(new Date('2026-12-21T01:00:00Z'), TZ, NO_QUIET), false);
});

// ── Cadencia ──
test('cadencia por preset: intento 1 desde el agente, 2 y 3 desde el cliente', () => {
  const now = new Date('2026-12-21T15:00:00Z'); // 10:00 Bogotá
  const lastCustomerAt = new Date('2026-12-21T14:50:00Z');
  for (const preset of Object.keys(PROACTIVE_CADENCE) as Array<keyof typeof PROACTIVE_CADENCE>) {
    const [a1, a2, a3] = PROACTIVE_CADENCE[preset];
    const base = { preset, now, lastAgentAt: now, lastCustomerAt, previousAttemptAt: null, tz: TZ, quietHours: NO_QUIET };
    assert.equal(computeAttemptTime({ ...base, attempt: 1 }).getTime(), now.getTime() + a1, preset);
    assert.equal(computeAttemptTime({ ...base, attempt: 2 }).getTime(), lastCustomerAt.getTime() + a2, preset);
    assert.equal(computeAttemptTime({ ...base, attempt: 3 }).getTime(), lastCustomerAt.getTime() + a3, preset);
  }
  assert.equal(PROACTIVE_CADENCE.dropshipping[0], 25 * 60 * 1000);
  assert.equal(PROACTIVE_CADENCE.leads[1], 22 * H);
});

test('al menos 1 h entre intentos; horario silencioso; horario inteligente', () => {
  const now = new Date('2026-12-21T15:00:00Z');
  const base = { preset: 'dropshipping' as const, now, lastAgentAt: now, lastCustomerAt: new Date('2026-12-21T12:00:00Z'), tz: TZ };
  // dropshipping intento 2 = cliente + 4 h = 16:00 UTC, pero el intento anterior fue a las 15:30 → 16:30
  const at = computeAttemptTime({ ...base, attempt: 2, previousAttemptAt: new Date('2026-12-21T15:30:00Z'), quietHours: NO_QUIET });
  assert.equal(at.toISOString(), '2026-12-21T16:30:00.000Z');
  // cae a las 21:00 Bogotá → 08:00 del día siguiente
  const late = computeAttemptTime({
    ...base,
    now: new Date('2026-12-22T01:30:00Z'),
    lastAgentAt: new Date('2026-12-22T01:30:00Z'),
    attempt: 1,
    previousAttemptAt: null,
    quietHours: { start: '20:00', end: '08:00' },
  });
  assert.equal(late.toISOString(), '2026-12-22T13:00:00.000Z');
  // horario inteligente en vez de la cadencia
  const smart = new Date('2026-12-23T15:00:00Z');
  assert.equal(computeAttemptTime({ ...base, attempt: 2, previousAttemptAt: null, smartAt: smart, quietHours: NO_QUIET }).getTime(), smart.getTime());
  // horario inteligente: futuro y < 14 días
  assert.equal(parseSmartTime('2026-12-23T10:00:00-05:00', now)?.toISOString(), '2026-12-23T15:00:00.000Z');
  assert.equal(parseSmartTime('2026-12-20T10:00:00Z', now), null);
  assert.equal(parseSmartTime('2027-02-01T10:00:00Z', now), null);
  assert.equal(parseSmartTime('mañana', now), null);
  assert.equal(parseSmartTime(null, now), null);
});

// ── Ventanas ──
test('ventana: WhatsApp 2 → 3, el 3 es plantilla (web-99); Instagram/Messenger solo standard; web y Telegram sin ventana', () => {
  const customer = new Date('2026-12-21T00:00:00Z');
  const inside = new Date('2026-12-21T20:00:00Z');
  const outside = new Date('2026-12-22T01:00:00Z');
  assert.deepEqual(windowVerdict('whatsapp', 2, customer, inside), { ok: true, windowOpen: true });
  assert.deepEqual(windowVerdict('whatsapp', 2, customer, outside), { ok: false, reason: 'window_closed', nextAttempt: true });
  assert.deepEqual(windowVerdict('whatsapp', 3, customer, outside), { ok: false, reason: 'template_pending_web99', nextAttempt: false });
  for (const ch of ['instagram', 'facebook']) {
    assert.deepEqual(windowVerdict(ch, 1, customer, inside), { ok: true, windowOpen: true });
    // human_agent (24 h – 7 días) nunca: cerrada y sin más intentos
    assert.deepEqual(windowVerdict(ch, 2, customer, outside), { ok: false, reason: 'window_closed', nextAttempt: false });
  }
  assert.deepEqual(windowVerdict('web', 3, null, outside), { ok: true, windowOpen: null });
  assert.deepEqual(windowVerdict('telegram', 3, customer, new Date('2027-01-10T00:00:00Z')), { ok: true, windowOpen: null });
});

// ── Reglas duras ──
test('reglas duras antes de la IA', () => {
  const now = new Date('2026-12-21T15:00:00Z');
  const ok = {
    conv_status: 'active', snoozed_until: null, human_active_until: null, handoff_active: false, inbox_paused_at: null,
    opted_out_at: null, last_role: 'assistant', agent_status: 'active', planAllows: true, enabled: true, channel: 'whatsapp', attempt: 1,
  };
  const future = '2026-12-21T16:00:00Z';
  assert.equal(hardRuleReason(ok, now), null);
  assert.equal(hardRuleReason({ ...ok, planAllows: false }, now), 'plan');
  assert.equal(hardRuleReason({ ...ok, enabled: false }, now), 'disabled');
  assert.equal(hardRuleReason({ ...ok, channel: 'email' }, now), 'channel');
  assert.equal(hardRuleReason({ ...ok, conv_status: 'closed' }, now), 'closed');
  assert.equal(hardRuleReason({ ...ok, conv_status: 'human_takeover' }, now), 'human_takeover');
  assert.equal(hardRuleReason({ ...ok, snoozed_until: future }, now), 'snoozed');
  assert.equal(hardRuleReason({ ...ok, snoozed_until: '2026-12-21T14:00:00Z' }, now), null);
  assert.equal(hardRuleReason({ ...ok, human_active_until: future }, now), 'owner_active');
  assert.equal(hardRuleReason({ ...ok, inbox_paused_at: '2026-12-01T00:00:00Z' }, now), 'agent_paused');
  assert.equal(hardRuleReason({ ...ok, handoff_active: true }, now), 'handoff_active');
  assert.equal(hardRuleReason({ ...ok, opted_out_at: '2026-12-01T00:00:00Z' }, now), 'opted_out');
  assert.equal(hardRuleReason({ ...ok, last_role: 'user' }, now), 'customer_last');
  assert.equal(hardRuleReason({ ...ok, attempt: 4 }, now), 'max_attempts');
});

// ── Decisión de la IA ──
test('decisión de la IA: JSON validado con zod', () => {
  const good = { should_send: true, stage: 'checkout', reason: 'pending payment', message: 'Hola, ¿pudiste revisar el pedido?', customer_said_when: null, opted_out: false };
  assert.deepEqual(parseDecision(JSON.stringify(good)), good);
  assert.deepEqual(parseDecision('```json\n' + JSON.stringify(good) + '\n```'), good);
  assert.equal(parseDecision('no es json'), null);
  assert.equal(parseDecision(JSON.stringify({ ...good, should_send: 'yes' })), null);
  assert.equal(parseDecision(JSON.stringify({ ...good, message: 'x'.repeat(601) })), null);
  assert.equal(parseDecision(JSON.stringify({ ...good, reason: 'x'.repeat(141) })), null);
  assert.equal(parseDecision(JSON.stringify({ ...good, message: '  ' })), null); // enviar sin texto
  assert.equal(parseDecision(JSON.stringify({ ...good, should_send: false, message: '' }))?.should_send, false);
});

// ── Revisión del código ──
test('código: se programa al final de processMessage y se cancela donde corresponde', () => {
  const worker = src('workers/message.worker.ts');
  const step14 = worker.indexOf('// Step 14: Send via channel');
  const hook = worker.indexOf('await onAgentReplied({');
  assert.ok(step14 > 0 && hook > step14, 'onAgentReplied después del paso 14');
  assert.equal(worker.includes('async function sendToChannel('), false, 'sendToChannel vive en channel-send.service');
  assert.match(src('services/message-buffer.service.ts'), /cancelConversationFollowups\(conversationId, 'customer_message'\)/);
  assert.match(src('services/coexistence-echo.service.ts'), /cancelConversationFollowups\(conversationId, 'owner_echo'\)/);
  assert.match(src('routes/conversations.ts'), /cancelConversationFollowups\(conversationId, 'takeover'\)/);
  assert.match(src('routes/conversations.ts'), /cancelConversationFollowups\(conversationId, 'snoozed'\)/);
  assert.match(src('services/conversation-actions.service.ts'), /cancelConversationFollowups\(conversationId, 'closed'\)/);
  assert.match(src('services/conversation-actions.service.ts'), /cancelConversationFollowups\(conversationId, 'takeover'\)/);
  assert.match(src('routes/agents.ts'), /cancelAgentFollowups\(agentId, 'agent_paused'\)/);
  assert.match(src('index.ts'), /startFollowupWorker\(\)/);
  const mig = src('db/migrations/114_proactive-followups.sql');
  assert.match(mig, /proactive_followup_sent/);
  assert.match(mig, /WHERE status <> 'cancelled'/);
  // Nunca follow_up_* nuevo en conversations
  assert.equal(/ALTER TABLE conversations/i.test(mig), false);
});

// ── Con la base ──
const dbEnabled = process.env['WEB98_DB_TEST'] === '1';

test('web-98 con la base', { skip: !dbEnabled }, async (t) => {
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const svc = await import('./proactive-followup.service');
  const { redis } = await import('../config/redis');
  const { cancelProactiveFollowUp } = await import('./coexistence-echo.service');
  const fx = await startInboxFixture('iweb98');
  const q = fx.query;
  const prevSwitch = process.env['PROACTIVE_FOLLOWUPS_ENABLED'];

  const jobs = new Map<string, string>();
  const removed: string[] = [];
  svc.setFollowupQueueForTests({
    add: async (jobId, followupId) => {
      jobs.set(jobId, followupId);
    },
    remove: async (jobId) => {
      removed.push(jobId);
      jobs.delete(jobId);
    },
  });

  let decision: string = '';
  let decideCalls = 0;
  const sent: Array<{ channel: string; text: string }> = [];
  let sendOutcome: Awaited<ReturnType<RunDeps['send']>> = null;
  const deps: RunDeps = {
    now: () => new Date(),
    decide: async () => {
      decideCalls += 1;
      return { content: decision, usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120, costUsd: 0.0002 }, finishReason: 'stop' } as unknown as Awaited<ReturnType<RunDeps['decide']>>;
    },
    send: async (conv, _id, _agent, text) => {
      sent.push({ channel: conv.channel, text });
      return sendOutcome;
    },
  };

  const month = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
  const redisKeys: string[] = [];

  try {
    const proOrg = await fx.makeOrg('pro');
    const starterOrg = await fx.makeOrg('starter');
    redisKeys.push(`usage:${proOrg}:${month}:messages`, `usage:${proOrg}:${month}:whatsapp_messages`);
    const owner = await fx.makeUser(proOrg, 'Duena', 'owner');
    const member = await fx.makeUser(proOrg, 'Asesor', 'member');
    const starterOwner = await fx.makeUser(starterOrg, 'Otra', 'owner');
    const agent = await fx.makeAgent(proOrg);
    const starterAgent = await fx.makeAgent(starterOrg);
    const config = { enabled: true, objective: 'sales', preset: 'sales', quiet_hours: NO_QUIET };
    await q(`UPDATE agents SET status = 'active', proactive_config = $2::jsonb WHERE id = ANY($1::uuid[])`, [[agent, starterAgent], JSON.stringify(config)]);

    /** Conversación web: cliente hace 10 min, agente después (quieta). */
    const quietConv = async (org = proOrg, ag = agent, channel = 'web'): Promise<string> => {
      const id = await fx.makeConversation(org, ag);
      await q('UPDATE conversations SET channel = $2 WHERE id = $1', [id, channel]);
      await q(`INSERT INTO messages (conversation_id, role, content, created_at) VALUES ($1, 'assistant', 'Te cuento', NOW() - interval '9 minutes')`, [id]);
      return id;
    };
    const fus = async (conv: string) =>
      (await q<{ id: string; attempt: number; status: string; reason: string | null; message_id: string | null; llm_cost_usd: string | null; kind: string }>(
        'SELECT id, attempt, status, reason, message_id, llm_cost_usd, kind FROM agent_followups WHERE conversation_id = $1 ORDER BY created_at, attempt',
        [conv]
      )).rows;
    const replied = (conv: string, org = proOrg, ag = agent, plan = 'pro', channel = 'web') =>
      svc.onAgentReplied({ conversationId: conv, agentId: ag, organizationId: org, channel, plan, partnerDemoOf: null });
    const due = async (id: string) => q(`UPDATE agent_followups SET scheduled_for = NOW() - interval '1 minute' WHERE id = $1`, [id]);

    await t.test('interruptor global apagado: nada se programa', async () => {
      delete process.env['PROACTIVE_FOLLOWUPS_ENABLED'];
      const conv = await quietConv();
      await replied(conv);
      assert.equal((await fus(conv)).length, 0);
      assert.equal(jobs.size, 0);
    });

    process.env['PROACTIVE_FOLLOWUPS_ENABLED'] = 'true';

    await t.test('programa el intento 1 (y no en Starter, ni con el agente apagado, ni por email)', async () => {
      const conv = await quietConv();
      await replied(conv);
      const rows = await fus(conv);
      assert.equal(rows.length, 1);
      assert.equal(rows[0]!.attempt, 1);
      assert.equal(rows[0]!.status, 'scheduled');
      assert.equal(jobs.get(followupJobIdOf(conv, 1)), rows[0]!.id);
      // de nuevo: cancela el anterior y vuelve a programar el 1 (sin duplicar)
      await replied(conv);
      const again = await fus(conv);
      assert.deepEqual(again.map((r) => r.status), ['cancelled', 'scheduled']);
      assert.equal(again.filter((r) => r.status === 'scheduled').length, 1);

      const sConv = await quietConv(starterOrg, starterAgent);
      await replied(sConv, starterOrg, starterAgent, 'starter');
      assert.equal((await fus(sConv)).length, 0);

      const eConv = await quietConv();
      await replied(eConv, proOrg, agent, 'pro', 'email');
      assert.equal((await fus(eConv)).length, 0);
    });

    await t.test('cancelan: cliente, eco, takeover, posponer, cerrar, pausar', async () => {
      const make = async () => {
        const c = await quietConv();
        await replied(c);
        return c;
      };
      const c1 = await make();
      await svc.cancelConversationFollowups(c1, 'customer_message');
      assert.deepEqual((await fus(c1)).map((r) => [r.status, r.reason]), [['cancelled', 'customer_message']]);
      assert.ok(removed.includes(followupJobIdOf(c1, 1)));

      const c2 = await make();
      await cancelProactiveFollowUp(c2);
      assert.equal((await fus(c2))[0]!.reason, 'owner_echo');

      const c3 = await make();
      assert.equal((await fx.call(owner.token, 'POST', `/conversations/${c3}/takeover`)).status, 200);
      assert.equal((await fus(c3))[0]!.reason, 'takeover');

      const c4 = await make();
      const until = new Date(Date.now() + 2 * H).toISOString();
      assert.equal((await fx.call(owner.token, 'POST', `/conversations/${c4}/snooze`, { until })).status, 200);
      assert.equal((await fus(c4))[0]!.reason, 'snoozed');

      const c5 = await make();
      assert.equal((await fx.call(owner.token, 'PUT', `/conversations/${c5}/close`, {})).status, 200);
      assert.equal((await fus(c5))[0]!.reason, 'closed');

      const c6 = await make();
      assert.equal((await fx.call(owner.token, 'PATCH', `/agents/${agent}/inbox-pause`, { paused: true })).status, 200);
      assert.equal((await fus(c6))[0]!.reason, 'agent_paused');
      await fx.call(owner.token, 'PATCH', `/agents/${agent}/inbox-pause`, { paused: false });
    });

    await t.test('IA dice enviar: mensaje assistant con metadata.proactive, uso una vez, evento, siguiente intento', async () => {
      const conv = await quietConv();
      await replied(conv);
      const [row] = await fus(conv);
      await due(row!.id);
      decision = JSON.stringify({ should_send: true, stage: 'checkout', reason: 'pending order', message: '¿Seguimos con tu pedido?', customer_said_when: null, opted_out: false });
      const before = Number((await redis.get(`usage:${proOrg}:${month}:messages`)) ?? 0);
      assert.equal(await svc.runFollowup(row!.id, deps), 'sent');
      const after = Number((await redis.get(`usage:${proOrg}:${month}:messages`)) ?? 0);
      assert.equal(after - before, 1);
      const rows = await fus(conv);
      assert.equal(rows[0]!.status, 'sent');
      assert.ok(rows[0]!.message_id);
      assert.equal(Number(rows[0]!.llm_cost_usd), 0.0002);
      const msg = await q<{ role: string; content: string; metadata: { proactive?: { attempt: number; followupId: string } } }>(
        'SELECT role, content, metadata FROM messages WHERE id = $1', [rows[0]!.message_id]
      );
      assert.equal(msg.rows[0]!.role, 'assistant');
      assert.deepEqual(msg.rows[0]!.metadata.proactive, { attempt: 1, followupId: row!.id });
      assert.equal(sent.at(-1)!.text, '¿Seguimos con tu pedido?');
      const ev = await q('SELECT 1 FROM conversation_events WHERE conversation_id = $1 AND type = $2', [conv, 'proactive_followup_sent']);
      assert.equal(ev.rows.length, 1);
      assert.equal(rows[1]!.attempt, 2);
      assert.equal(rows[1]!.status, 'scheduled');
      // una segunda ejecución del mismo intento no hace nada
      assert.equal(await svc.runFollowup(row!.id, deps), 'not_found');
    });

    await t.test('IA dice no enviar: omitido y siguiente intento (horario inteligente)', async () => {
      const conv = await quietConv();
      await replied(conv);
      const [row] = await fus(conv);
      await due(row!.id);
      const when = new Date(Date.now() + 3 * 24 * H);
      decision = JSON.stringify({ should_send: false, stage: 'thinking', reason: 'customer will decide later', message: '', customer_said_when: when.toISOString(), opted_out: false });
      assert.equal(await svc.runFollowup(row!.id, deps), 'skipped');
      const rows = await fus(conv);
      assert.equal(rows[0]!.status, 'skipped');
      assert.match(rows[0]!.reason ?? '', /^ai: /);
      const next = await q<{ scheduled_for: Date }>('SELECT scheduled_for FROM agent_followups WHERE id = $1', [rows[1]!.id]);
      assert.equal(new Date(next.rows[0]!.scheduled_for).getTime(), when.getTime());
    });

    await t.test('opted_out: guarda el contacto, no envía, no programa más', async () => {
      const conv = await quietConv();
      await replied(conv);
      const [row] = await fus(conv);
      await due(row!.id);
      const sentBefore = sent.length;
      decision = JSON.stringify({ should_send: false, stage: 'lost', reason: 'asked to stop', message: '', customer_said_when: null, opted_out: true });
      assert.equal(await svc.runFollowup(row!.id, deps), 'skipped');
      assert.equal(sent.length, sentBefore);
      const rows = await fus(conv);
      assert.deepEqual(rows.map((r) => [r.status, r.reason]), [['skipped', 'opted_out']]);
      const ct = await q<{ o: Date | null }>('SELECT ct.proactive_opted_out_at AS o FROM conversations c JOIN contacts ct ON ct.id = c.contact_id WHERE c.id = $1', [conv]);
      assert.ok(ct.rows[0]!.o);
    });

    await t.test('JSON inválido: failed y no se envía', async () => {
      const conv = await quietConv();
      await replied(conv);
      const [row] = await fus(conv);
      await due(row!.id);
      const sentBefore = sent.length;
      decision = 'claro, le escribo';
      assert.equal(await svc.runFollowup(row!.id, deps), 'failed');
      assert.equal(sent.length, sentBefore);
      assert.equal((await fus(conv))[0]!.reason, 'invalid_ai_output');
    });

    await t.test('reglas duras en la ejecución: sin IA', async () => {
      const calls = decideCalls;
      const conv = await quietConv();
      await replied(conv);
      const [row] = await fus(conv);
      await due(row!.id);
      await q(`UPDATE conversations SET status = 'closed' WHERE id = $1`, [conv]);
      assert.equal(await svc.runFollowup(row!.id, deps), 'skipped');
      assert.equal((await fus(conv))[0]!.reason, 'closed');

      // el último mensaje es del cliente → cancelado (no consume el intento)
      const conv2 = await quietConv();
      await replied(conv2);
      const [row2] = await fus(conv2);
      await due(row2!.id);
      await q(`INSERT INTO messages (conversation_id, role, content) VALUES ($1, 'user', 'otra cosa')`, [conv2]);
      assert.equal(await svc.runFollowup(row2!.id, deps), 'cancelled');

      // interruptor global apagado en la ejecución
      const conv3 = await quietConv();
      await replied(conv3);
      const [row3] = await fus(conv3);
      await due(row3!.id);
      delete process.env['PROACTIVE_FOLLOWUPS_ENABLED'];
      assert.equal(await svc.runFollowup(row3!.id, deps), 'skipped');
      assert.equal((await fus(conv3))[0]!.reason, 'disabled');
      process.env['PROACTIVE_FOLLOWUPS_ENABLED'] = 'true';
      assert.equal(decideCalls, calls);
    });

    await t.test('WhatsApp: límite por usuario de Meta (131049) → failed sin reintento', async () => {
      const conv = await quietConv(proOrg, agent, 'whatsapp');
      await replied(conv, proOrg, agent, 'pro', 'whatsapp');
      const [row] = await fus(conv);
      await due(row!.id);
      decision = JSON.stringify({ should_send: true, stage: 'x', reason: 'y', message: 'Hola', customer_said_when: null, opted_out: false });
      sendOutcome = { ok: false, error: { code: 131049, title: 'per-user limit', details: null, kind: 'other' } } as typeof sendOutcome;
      assert.equal(await svc.runFollowup(row!.id, deps), 'failed');
      sendOutcome = null;
      const rows = await fus(conv);
      assert.deepEqual(rows.map((r) => [r.status, r.reason]), [['failed', 'meta_per_user_limit']]);
    });

    await t.test('WhatsApp: el intento 2 fuera de la ventana pasa al 3 (plantilla pendiente de web-99)', async () => {
      const conv = await quietConv(proOrg, agent, 'whatsapp');
      // el cliente escribió hace 23 h 50 min: con 1 h tras el intento 1, el 2 cae fuera de la ventana
      await q(`UPDATE messages SET created_at = NOW() - interval '23 hours 50 minutes' WHERE conversation_id = $1 AND role = 'user'`, [conv]);
      await q(
        `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, attempt, status, scheduled_for, decided_at, sent_at, channel)
         VALUES ($1, $2, $3, 1, 'sent', NOW() - interval '30 minutes', NOW() - interval '30 minutes', NOW() - interval '30 minutes', 'whatsapp')`,
        [proOrg, agent, conv]
      );
      await replied(conv, proOrg, agent, 'pro', 'whatsapp');
      const rows = await fus(conv);
      assert.deepEqual(rows.map((r) => [r.attempt, r.status, r.reason, r.kind]), [
        [1, 'sent', null, 'text'],
        [2, 'skipped', 'window_closed', 'text'],
        [3, 'scheduled', null, 'template'],
      ]);
      await due(rows[2]!.id);
      // cuando le toca (días después), la ventana está cerrada
      await q(`UPDATE messages SET created_at = NOW() - interval '3 days' WHERE conversation_id = $1 AND role = 'user'`, [conv]);
      assert.equal(await svc.runFollowup(rows[2]!.id, deps), 'skipped');
      assert.equal((await fus(conv))[2]!.reason, 'template_pending_web99');
    });

    await t.test('Instagram fuera de las 24 h: nada se programa', async () => {
      const conv = await quietConv(proOrg, agent, 'instagram');
      await q(`UPDATE messages SET created_at = NOW() - interval '30 hours' WHERE conversation_id = $1 AND role = 'user'`, [conv]);
      await replied(conv, proOrg, agent, 'pro', 'instagram');
      assert.equal((await fus(conv)).length, 0);
    });

    await t.test('ya hubo 3 intentos: no se programa más', async () => {
      const conv = await quietConv();
      for (const a of [1, 2, 3]) {
        await q(
          `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, attempt, status, scheduled_for, channel) VALUES ($1, $2, $3, $4, 'skipped', NOW(), 'web')`,
          [proOrg, agent, conv, a]
        );
      }
      await replied(conv);
      assert.equal((await fus(conv)).filter((r) => r.status === 'scheduled').length, 0);
    });

    await t.test('ruta GET/PUT /agents/:id/proactive con gating', async () => {
      const get = await fx.call(owner.token, 'GET', `/agents/${agent}/proactive`);
      assert.equal(get.status, 200);
      assert.equal(get.json['planAllows'], true);
      assert.equal(get.json['globalEnabled'], true);
      const put = await fx.call(owner.token, 'PUT', `/agents/${agent}/proactive`, { enabled: true, objective: 'leads', quiet_hours: { start: '21:00', end: '07:30' } });
      assert.equal(put.status, 200);
      assert.equal((put.json['config'] as { preset: string }).preset, 'leads');
      assert.equal((await fx.call(owner.token, 'PUT', `/agents/${agent}/proactive`, { enabled: true, objective: 'x' })).status, 400);
      assert.equal((await fx.call(owner.token, 'PUT', `/agents/${agent}/proactive`, { enabled: true, objective: 'sales', quiet_hours: { start: '8', end: '9' } })).status, 400);
      assert.equal((await fx.call(member.token, 'PUT', `/agents/${agent}/proactive`, { enabled: true, objective: 'sales' })).status, 403);
      const starter = await fx.call(starterOwner.token, 'PUT', `/agents/${starterAgent}/proactive`, { enabled: true, objective: 'sales' });
      assert.equal(starter.status, 403);
      assert.equal((starter.json['error'] as { code?: string }).code, 'PLAN_LIMIT');
      // apagar cancela lo pendiente del agente
      const conv = await quietConv();
      await q(`UPDATE agents SET proactive_config = $2::jsonb WHERE id = $1`, [agent, JSON.stringify(config)]);
      await replied(conv);
      assert.equal((await fx.call(owner.token, 'PUT', `/agents/${agent}/proactive`, { enabled: false, objective: 'sales' })).status, 200);
      assert.equal((await fus(conv))[0]!.reason, 'disabled');
    });
  } finally {
    svc.setFollowupQueueForTests(null);
    if (prevSwitch === undefined) delete process.env['PROACTIVE_FOLLOWUPS_ENABLED'];
    else process.env['PROACTIVE_FOLLOWUPS_ENABLED'] = prevSwitch;
    if (redisKeys.length) await redis.del(...redisKeys);
    await fx.cleanup();
    redis.disconnect();
  }
});

function followupJobIdOf(conv: string, attempt: number): string {
  return followupJobId(conv, attempt);
}
