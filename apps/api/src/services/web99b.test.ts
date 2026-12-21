/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-99b: tiempos personalizados por agente y presets editables en Admin, con las reglas de Meta como límite.
 * - Sin variables: validateCadence / normalizeCadence / presets de Admin (puras) y revisión del código.
 * - Con WEB99_DB_TEST=1: base local (resolución personalizado → Admin → código, rutas, reprogramación).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CADENCE_LIMITS,
  DEFAULT_PROACTIVE_CADENCE,
  PROACTIVE_CADENCE,
  cadenceOffsetsMs,
  normalizeCadence,
  parseAdminPresets,
  validateAdminPresets,
  validateCadence,
  type ProactiveCadence,
} from '@gensmart/shared';

const H = 60;
const D = 24 * H;
const cad = (a1: number, a2: number | null, a3: number | null): ProactiveCadence => ({
  attempt1: { afterAgentReplyMin: a1 },
  attempt2: a2 === null ? null : { afterCustomerMin: a2 },
  attempt3: a3 === null ? null : { afterCustomerMin: a3 },
});
const codes = (c: unknown) => validateCadence(c).map((e) => e.code);
const src = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf8');

test('validateCadence: cada límite en el borde', () => {
  assert.deepEqual(codes(cad(15, 20 * H, 3 * D)), []);
  assert.deepEqual(codes(cad(14, 20 * H, 3 * D)), ['attempt1_min']);
  assert.deepEqual(codes(cad(22 * H, 23 * H, 3 * D)), []);
  assert.deepEqual(codes(cad(22 * H + 1, null, 3 * D)), ['attempt1_max']);
  assert.deepEqual(codes(cad(30, 23 * H, 3 * D)), []);
  assert.deepEqual(codes(cad(30, 23 * H + 1, 3 * D)), ['attempt2_max']);
  assert.deepEqual(codes(cad(30, 20 * H, 24 * H)), []);
  assert.deepEqual(codes(cad(30, 20 * H, 24 * H - 1)), ['attempt3_min']);
  assert.deepEqual(codes(cad(30, 20 * H, 7 * D)), []);
  assert.deepEqual(codes(cad(30, 20 * H, 7 * D + 1)), ['attempt3_max']);
  // 1 h entre intentos (peor caso: el cliente escribió justo antes de la respuesta del agente)
  assert.deepEqual(codes(cad(2 * H, 3 * H, 3 * D)), []);
  assert.deepEqual(codes(cad(2 * H, 3 * H - 1, 3 * D)), ['attempt2_gap']);
  assert.deepEqual(CADENCE_LIMITS, { attempt1: { min: 15, max: 1320 }, attempt2: { max: 1380 }, attempt3: { min: 1440, max: 10080 }, gap: 60 });
});

test('validateCadence: intentos desactivados y datos inválidos', () => {
  assert.deepEqual(codes(cad(30, null, null)), []);
  assert.deepEqual(codes(cad(30, null, 2 * D)), [], 'el 3 puede ir solo después del 1');
  assert.deepEqual(codes(cad(30, 20 * H, null)), []);
  assert.deepEqual(codes(cad(-5, 20 * H, null)), ['invalid']);
  assert.deepEqual(codes(cad(30, 20.5, null)), ['invalid'], 'minutos enteros');
  assert.deepEqual(codes({ attempt1: { afterAgentReplyMin: '30' }, attempt2: null, attempt3: null }), ['invalid']);
  assert.deepEqual(codes({ attempt1: { afterAgentReplyMin: 30 } }), ['invalid'], 'faltan el 2 y el 3 (null para desactivar)');
  assert.deepEqual(codes(null), ['invalid']);
  assert.deepEqual(codes('x'), ['invalid']);
  assert.deepEqual(codes({ attempt1: { afterAgentReplyMin: Number.NaN }, attempt2: null, attempt3: null }), ['invalid']);
});

test('los presets del código cumplen las reglas', () => {
  for (const [k, c] of Object.entries(DEFAULT_PROACTIVE_CADENCE)) assert.deepEqual(validateCadence(c), [], k);
  assert.deepEqual(cadenceOffsetsMs(DEFAULT_PROACTIVE_CADENCE.sales), [...PROACTIVE_CADENCE.sales]);
});

test('normalizeCadence: una cadencia editada a mano se ajusta y nunca deja texto fuera de la ventana', () => {
  const n = normalizeCadence(cad(1, 40 * H, 30 * D));
  assert.deepEqual(n, cad(15, 23 * H, 7 * D));
  assert.deepEqual(validateCadence(n), []);
  assert.deepEqual(normalizeCadence(cad(22 * H, 22 * H, 22 * H)), cad(22 * H, 23 * H, 24 * H));
  assert.deepEqual(normalizeCadence(cad(30, null, 2)), cad(30, null, 24 * H));
  assert.deepEqual(normalizeCadence('basura', DEFAULT_PROACTIVE_CADENCE.leads), DEFAULT_PROACTIVE_CADENCE.leads);
  // Al azar: siempre válida, y el 2 nunca pasa de 23 h
  for (let i = 0; i < 300; i += 1) {
    const r = () => Math.round((Math.random() - 0.2) * 20000);
    const c = normalizeCadence(cad(r(), Math.random() < 0.2 ? null : r(), Math.random() < 0.2 ? null : r()));
    assert.deepEqual(validateCadence(c), [], JSON.stringify(c));
    assert.ok(!c.attempt2 || c.attempt2.afterCustomerMin <= 23 * H);
  }
});

test('presets de Admin: JSON parcial, ilegible y validación', () => {
  assert.deepEqual(parseAdminPresets(null), DEFAULT_PROACTIVE_CADENCE);
  assert.deepEqual(parseAdminPresets('{no json'), DEFAULT_PROACTIVE_CADENCE);
  const p = parseAdminPresets(JSON.stringify({ sales: cad(60, 10 * H, 2 * D), leads: cad(1, 99 * H, null) }));
  assert.deepEqual(p.sales, cad(60, 10 * H, 2 * D));
  assert.deepEqual(p.leads, cad(15, 23 * H, null), 'se normaliza');
  assert.deepEqual(p.other, DEFAULT_PROACTIVE_CADENCE.other);
  assert.deepEqual(validateAdminPresets({ sales: cad(60, 10 * H, 2 * D) }), []);
  assert.deepEqual(
    validateAdminPresets({ sales: cad(5, 10 * H, 2 * D), nope: cad(60, null, null) }).map((e) => `${e.objective}:${e.code}`),
    ['sales:attempt1_min', 'nope:invalid']
  );
});

test('código: una sola regla en todas partes', () => {
  const svc = src('services/proactive-followup.service.ts');
  assert.match(svc, /export async function getCadenceForAgent[\s\S]*?normalizeCadence\(config\.custom_cadence[\s\S]*?normalizeCadence\(preset/);
  assert.match(svc, /async function scheduleNext[\s\S]*?cadenceOffsetsMs\(await getCadenceForAgent\(ctx\.config\)\)/);
  assert.match(svc, /export async function rescheduleFollowups[\s\S]*?RESCHEDULE_MIN_LEAD_MS/);
  assert.match(src('routes/agents.ts'), /validateCadence\(parsed\.data\.custom_cadence\)[\s\S]*?'INVALID_CADENCE'/);
  assert.match(src('routes/admin.ts'), /validateAdminPresets\(parsedJson\)[\s\S]*?'INVALID_CADENCE'/);
  const ui = readFileSync(join(__dirname, '../../../web/components/app/AgentEditor/CadenceEditor.tsx'), 'utf8');
  assert.match(ui, /validateCadence\(value\)/);
});

// ── Con la base ──────────────────────────────────────────────────────────────

const dbEnabled = process.env['WEB99_DB_TEST'] === '1';

test('web-99b con la base', { skip: !dbEnabled }, async (t) => {
  const { startInboxFixture, errorCode } = await import('./inbox-test-fixture');
  const svc = await import('./proactive-followup.service');
  const { redis } = await import('../config/redis');
  const fx = await startInboxFixture('iweb99b');
  const q = fx.query;
  const jobs = new Map<string, { id: string; delay: number }>();
  svc.setFollowupQueueForTests({
    add: async (jobId, followupId, delay) => {
      jobs.set(jobId, { id: followupId, delay });
    },
    remove: async (jobId) => {
      jobs.delete(jobId);
    },
  });
  svc.setProactiveGlobalForTests(true);
  const prevPresets = await q<{ value: string }>(`SELECT value FROM platform_settings WHERE key = 'proactive_presets'`);
  const setPresets = async (v: string) => {
    await q(`UPDATE platform_settings SET value = $1 WHERE key = 'proactive_presets'`, [v]);
    await redis.del('platform_setting:proactive_presets');
  };

  try {
    const proOrg = await fx.makeOrg('pro');
    const starterOrg = await fx.makeOrg('starter');
    const owner = await fx.makeUser(proOrg, 'Duena', 'owner');
    const member = await fx.makeUser(proOrg, 'Asesor', 'member');
    const starterOwner = await fx.makeUser(starterOrg, 'Otra', 'owner');
    const agent = await fx.makeAgent(proOrg, 'Camila');
    const starterAgent = await fx.makeAgent(starterOrg);
    await q(`UPDATE agents SET status = 'active' WHERE id = ANY($1::uuid[])`, [[agent, starterAgent]]);
    const setConfig = async (cfg: Record<string, unknown>) =>
      q(`UPDATE agents SET proactive_config = $2::jsonb WHERE id = $1`, [
        agent,
        JSON.stringify({ enabled: true, objective: 'sales', preset: 'sales', quiet_hours: { start: '00:00', end: '00:00' }, ...cfg }),
      ]);

    await t.test('resolución: personalizado → Admin → código', async () => {
      await setPresets('');
      const base = { preset: 'sales' as const, cadence_mode: 'preset' as const, custom_cadence: null };
      assert.deepEqual(await svc.getCadenceForAgent(base), DEFAULT_PROACTIVE_CADENCE.sales);
      await setPresets(JSON.stringify({ sales: cad(60, 10 * H, 2 * D) }));
      assert.deepEqual(await svc.getCadenceForAgent(base), cad(60, 10 * H, 2 * D));
      assert.deepEqual(await svc.getCadenceForAgent({ ...base, cadence_mode: 'custom', custom_cadence: cad(20, 5 * H, null) }), cad(20, 5 * H, null));
      // personalizado guardado a mano fuera de límites: se ajusta
      assert.deepEqual(await svc.getCadenceForAgent({ ...base, cadence_mode: 'custom', custom_cadence: cad(1, 30 * H, null) }), cad(15, 23 * H, null));
      await setPresets('');
    });

    await t.test('motor: intentos desactivados no se programan; el 2 nunca pasa la ventana', async () => {
      // el 2 desactivado: después del 1 viene el 3
      await setConfig({ cadence_mode: 'custom', custom_cadence: cad(30, null, 2 * D) });
      const conv = await fx.makeConversation(proOrg, agent);
      await q(`UPDATE conversations SET channel = 'whatsapp' WHERE id = $1`, [conv]);
      await svc.onAgentReplied({ conversationId: conv, agentId: agent, organizationId: proOrg, channel: 'whatsapp', plan: 'pro', partnerDemoOf: null });
      const first = await q<{ id: string; attempt: number; scheduled_for: string }>(
        `SELECT id, attempt, scheduled_for FROM agent_followups WHERE conversation_id = $1 AND status = 'scheduled'`,
        [conv]
      );
      assert.equal(first.rows[0]!.attempt, 1);
      const delay = new Date(first.rows[0]!.scheduled_for).getTime() - Date.now();
      assert.ok(delay > 28 * 60_000 && delay < 32 * 60_000, `30 min (${delay})`);
      // simula el envío del 1 y pide el siguiente
      await q(`UPDATE agent_followups SET status = 'sent', sent_at = NOW(), decided_at = NOW() WHERE id = $1`, [first.rows[0]!.id]);
      await svc.scheduleAfterFollowup(first.rows[0]!.id);
      const next = await q<{ attempt: number }>(`SELECT attempt FROM agent_followups WHERE conversation_id = $1 AND status = 'scheduled'`, [conv]);
      assert.deepEqual(next.rows.map((r) => r.attempt), [3]);

      // edición manual fuera de límites: el 2 queda en 23 h desde el cliente, nunca después
      await setConfig({ cadence_mode: 'custom', custom_cadence: cad(30, 40 * H, null) });
      const conv2 = await fx.makeConversation(proOrg, agent);
      await q(`UPDATE conversations SET channel = 'whatsapp' WHERE id = $1`, [conv2]);
      await svc.onAgentReplied({ conversationId: conv2, agentId: agent, organizationId: proOrg, channel: 'whatsapp', plan: 'pro', partnerDemoOf: null });
      const r1 = await q<{ id: string }>(`SELECT id FROM agent_followups WHERE conversation_id = $1 AND status = 'scheduled'`, [conv2]);
      await q(`UPDATE agent_followups SET status = 'sent', sent_at = NOW(), decided_at = NOW() WHERE id = $1`, [r1.rows[0]!.id]);
      await svc.scheduleAfterFollowup(r1.rows[0]!.id);
      const r2 = await q<{ attempt: number; scheduled_for: string }>(
        `SELECT attempt, scheduled_for FROM agent_followups WHERE conversation_id = $1 AND status = 'scheduled'`,
        [conv2]
      );
      const lastCustomer = await q<{ at: string }>(`SELECT MAX(created_at) AS at FROM messages WHERE conversation_id = $1 AND role = 'user'`, [conv2]);
      assert.equal(r2.rows[0]!.attempt, 2);
      const gap = new Date(r2.rows[0]!.scheduled_for).getTime() - new Date(lastCustomer.rows[0]!.at).getTime();
      assert.ok(gap <= 23 * 3_600_000 + 1000, `dentro de la ventana (${gap / 3_600_000} h)`);
    });

    await t.test('API del agente: INVALID_CADENCE, permisos, plan; al guardar se reprograma', async () => {
      await setConfig({ cadence_mode: 'preset' });
      const conv = await fx.makeConversation(proOrg, agent);
      await q(`UPDATE conversations SET channel = 'whatsapp' WHERE id = $1`, [conv]);
      await svc.onAgentReplied({ conversationId: conv, agentId: agent, organizationId: proOrg, channel: 'whatsapp', plan: 'pro', partnerDemoOf: null });
      const before = (await q<{ scheduled_for: string }>(`SELECT scheduled_for FROM agent_followups WHERE conversation_id = $1 AND status = 'scheduled'`, [conv]))
        .rows[0]!;

      const body = (custom: ProactiveCadence) => ({
        enabled: true,
        objective: 'sales',
        quiet_hours: { start: '00:00', end: '00:00' },
        cadence_mode: 'custom',
        custom_cadence: custom,
      });
      const bad = await fx.call(owner.token, 'PUT', `/agents/${agent}/proactive`, body(cad(5, 30 * H, null)));
      assert.equal(bad.status, 400);
      assert.equal(errorCode(bad), 'INVALID_CADENCE');
      const details = JSON.stringify(bad.json);
      assert.ok(details.includes('attempt1_min') && details.includes('attempt2_max'), details);
      assert.equal((await fx.call(member.token, 'PUT', `/agents/${agent}/proactive`, body(cad(20, 5 * H, null)))).status, 403);
      assert.equal(errorCode(await fx.call(starterOwner.token, 'PUT', `/agents/${starterAgent}/proactive`, body(cad(20, 5 * H, null)))), 'PLAN_LIMIT');

      // 20 min en vez de 45: lo programado se mueve, pero nunca a menos de 15 min de ahora
      const ok = await fx.call(owner.token, 'PUT', `/agents/${agent}/proactive`, body(cad(20, 5 * H, null)));
      assert.equal(ok.status, 200);
      assert.deepEqual((ok.json['config'] as { custom_cadence: unknown }).custom_cadence, cad(20, 5 * H, null));
      assert.deepEqual(ok.json['cadence'], cad(20, 5 * H, null));
      const after = (await q<{ scheduled_for: string }>(`SELECT scheduled_for FROM agent_followups WHERE conversation_id = $1 AND status = 'scheduled'`, [conv]))
        .rows[0]!;
      assert.notEqual(after.scheduled_for, before.scheduled_for);
      assert.ok(new Date(after.scheduled_for).getTime() >= Date.now() + 14.5 * 60_000, 'nunca a menos de 15 min');
      // el GET trae los presets recomendados (Admin o código) y la cadencia del agente
      const get = await fx.call(owner.token, 'GET', `/agents/${agent}/proactive`);
      assert.deepEqual((get.json['presets'] as Record<string, unknown>)['sales'], DEFAULT_PROACTIVE_CADENCE.sales);
      assert.deepEqual(get.json['cadence'], cad(20, 5 * H, null));
    });

    await t.test('Admin: solo superadmin, validación, restaurar; reprograma lo de modo preset', async () => {
      const express = (await import('express')).default;
      const adminRouter = (await import('../routes/admin')).default;
      const { errorHandler } = await import('../middleware/errorHandler');
      const { generateAccessToken } = await import('../config/jwt');
      const app = express();
      app.use(express.json());
      app.use('/api/admin', adminRouter);
      app.use(errorHandler);
      const server = app.listen(0);
      try {
        const port = (server.address() as { port: number }).port;
        const put = (token: string, value: string) =>
          fetch(`http://127.0.0.1:${port}/api/admin/settings/proactive_presets`, {
            method: 'PUT',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ value }),
          });
        const superToken = generateAccessToken({ userId: owner.id, orgId: proOrg, role: 'owner', email: 'su@example.com', isSuperAdmin: true });
        const good = JSON.stringify({ leads: cad(90, 12 * H, 3 * D) });
        assert.equal((await put(owner.token, good)).status, 403);
        const bad = await put(superToken, JSON.stringify({ leads: cad(90, 30 * H, 3 * D) }));
        assert.equal(bad.status, 400);
        assert.equal(((await bad.json()) as { error: { code: string } }).error.code, 'INVALID_CADENCE');
        assert.equal((await put(superToken, '{no json')).status, 400);

        // un intento programado de un agente en modo preset (leads) se mueve con los tiempos nuevos
        await setConfig({ objective: 'leads', preset: 'leads', cadence_mode: 'preset' });
        const conv = await fx.makeConversation(proOrg, agent);
        await q(`UPDATE conversations SET channel = 'whatsapp' WHERE id = $1`, [conv]);
        await svc.onAgentReplied({ conversationId: conv, agentId: agent, organizationId: proOrg, channel: 'whatsapp', plan: 'pro', partnerDemoOf: null });
        const at = async () =>
          new Date((await q<{ s: string }>(`SELECT scheduled_for AS s FROM agent_followups WHERE conversation_id = $1 AND status = 'scheduled'`, [conv])).rows[0]!.s).getTime();
        const before = await at();

        assert.equal((await put(superToken, good)).status, 200);
        assert.deepEqual(await svc.getCadenceForAgent({ preset: 'leads', cadence_mode: 'preset', custom_cadence: null }), cad(90, 12 * H, 3 * D), 'caché invalidada');
        const updatedBy = await q<{ updated_by: string }>(`SELECT updated_by FROM platform_settings WHERE key = 'proactive_presets'`);
        assert.equal(updatedBy.rows[0]!.updated_by, owner.id, 'auditoría');
        const moved = await at();
        // Leads: 4 h por defecto → 90 min (desde la respuesta del agente)
        assert.ok(moved < before - 2 * 3_600_000, '90 min en vez de 4 h');
        assert.ok(moved >= Date.now() + 14.5 * 60_000);

        // restaurar: valor vacío = los del código
        assert.equal((await put(superToken, '')).status, 200);
        assert.deepEqual(await svc.getCadenceForAgent({ preset: 'leads', cadence_mode: 'preset', custom_cadence: null }), DEFAULT_PROACTIVE_CADENCE.leads);
      } finally {
        server.close();
      }
    });
  } finally {
    svc.setFollowupQueueForTests(null);
    svc.setProactiveGlobalForTests(null);
    await q(`UPDATE platform_settings SET value = $1, updated_by = NULL WHERE key = 'proactive_presets'`, [prevPresets.rows[0]?.value ?? '']);
    await redis.del('platform_setting:proactive_presets');
    await fx.cleanup();
    redis.disconnect();
  }
});
