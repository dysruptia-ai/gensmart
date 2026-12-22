/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-103: qué funciona del seguimiento proactivo, sugerencias de tiempos y panel de Admin.
 * - Sin variables: cortes, franjas en la zona de la organización y cada regla de sugerencia en su borde.
 * - WEB103_DB_TEST=1: la pestaña, descartar y Admin con la base local.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PROACTIVE_CADENCE,
  PROACTIVE_OBJECTIVES,
  applySuggestionChange,
  normalizeProactiveConfig,
  proactiveConfigSchema,
  suggestTiming,
  validateCadence,
  type ProactiveCadence,
  type ProactiveSuggestion,
  type SuggestInput,
} from '@gensmart/shared';
import type { SentRow } from './proactive-attribution.service';
import { attempt1Delays, breakdownOf, slotReader } from './proactive-breakdown';

const dbEnabled = process.env['WEB103_DB_TEST'] === '1';
const DAY = 86_400_000;
const NOW = new Date('2026-12-22T15:00:00Z');
const NOON = new Date('2026-12-10T17:00:00Z'); // 12:00 en Bogotá
const row = (over: Partial<SentRow> = {}): SentRow => ({
  agent_id: 'a', conversation_id: 'c', attempt: 1, sent_at: NOON, channel: 'whatsapp', kind: 'text', with_data: false, rewritten: false, delay_min: 60,
  replied_at: null, advanced_at: null, appointments: 0, booked_at: null, orders: null, bought_at: null, ...over,
});
const slotAt = slotReader('America/Bogota');

test('cortes: intento 3 separado, canales por volumen, datos reales, reescritos y citas + pedidos', () => {
  const b = breakdownOf(
    [
      row({ replied_at: NOON, appointments: 1, orders: [{ currency: 'COP', total: 1, count: 2 }, { currency: 'USD', total: 1, count: 1 }] }),
      row({ attempt: 3, kind: 'template', rewritten: true }),
      row({ attempt: 3, channel: 'telegram', with_data: true }),
      row({ attempt: 2 }),
    ],
    slotAt
  );
  assert.deepEqual(b.attempts, [
    { key: 'attempt1', sent: 1, replied: 1, results: 4 },
    { key: 'attempt2', sent: 1, replied: 0, results: 0 },
    { key: 'attempt3_text', sent: 1, replied: 0, results: 0 },
    { key: 'attempt3_template', sent: 1, replied: 0, results: 0 },
  ]);
  assert.deepEqual(b.channels.map((c) => [c.key, c.sent]), [['whatsapp', 3], ['telegram', 1]]);
  assert.deepEqual(b.data.map((c) => [c.key, c.sent]), [['with', 1], ['without', 3]]);
  assert.deepEqual(b.rewrites.map((c) => [c.key, c.sent]), [['rewritten', 1], ['original', 3]]);
  assert.deepEqual(breakdownOf([], slotAt), { attempts: [], slots: [], channels: [], data: [], rewrites: [] });
});

test('franjas en la zona de la organización: bordes, medianoche, media hora y cambio de horario', () => {
  const at = (iso: string, tz: string) => slotReader(tz)(new Date(iso));
  const bogota: Array<[string, string]> = [
    ['2026-12-11T04:59:00Z', 'evening'], // 23:59 del día anterior en Bogotá; en UTC ya es otro día
    ['2026-12-11T05:00:00Z', 'early'], // 00:00
    ['2026-12-11T12:59:00Z', 'early'], // 07:59
    ['2026-12-11T13:00:00Z', 'morning'], // 08:00
    ['2026-12-11T17:00:00Z', 'midday'],
    ['2026-12-11T20:00:00Z', 'afternoon'],
    ['2026-12-11T23:00:00Z', 'evening'],
  ];
  for (const [iso, slot] of bogota) assert.equal(at(iso, 'America/Bogota'), slot, iso);
  assert.equal(at('2026-12-11T18:29:00Z', 'Asia/Kolkata'), 'evening'); // 23:59
  assert.equal(at('2026-12-11T18:30:00Z', 'Asia/Kolkata'), 'early'); // 00:00
  assert.equal(at('2026-12-11T11:00:00Z', 'Pacific/Auckland'), 'early'); // 00:00 del 12
  assert.equal(at('2026-07-01T16:00:00Z', 'America/New_York'), 'midday'); // 12:00 en verano
  assert.equal(at('2026-12-01T16:00:00Z', 'America/New_York'), 'morning'); // 11:00 en invierno
});

test('espera real del intento 1 por rangos, con su mediana', () => {
  const rows = [58, 60, 65, 119, 120, 600].map((delay_min, i) => row({ delay_min, replied_at: i === 1 ? NOON : null }));
  assert.deepEqual(attempt1Delays([...rows, row({ attempt: 2, delay_min: 60 })]).sort((a, b) => a.range - b.range), [
    { range: 0, sent: 1, replied: 0, medianMin: 58 },
    { range: 1, sent: 3, replied: 1, medianMin: 65 },
    { range: 2, sent: 1, replied: 0, medianMin: 120 },
    { range: 4, sent: 1, replied: 0, medianMin: 600 },
  ]);
});

// ── Sugerencias ──

const CADENCE = DEFAULT_PROACTIVE_CADENCE.other; // 2 h, 20 h, 3 días
const custom = (a1: number, a2: number | null, a3: number | null): ProactiveCadence => ({
  attempt1: { afterAgentReplyMin: a1 },
  attempt2: a2 === null ? null : { afterCustomerMin: a2 },
  attempt3: a3 === null ? null : { afterCustomerMin: a3 },
});
const input = (over: Partial<SuggestInput> = {}): SuggestInput => ({
  sent: 100, attempts: [], slots: [], delays: [], cadence: CADENCE, quietHours: { start: '20:00', end: '08:00' }, now: NOW, ...over,
});
const cut = <K extends string>(key: K, sent: number, replied: number) => ({ key, sent, replied, results: 0 });
const delay = (range: number, sent: number, replied: number, medianMin: number) => ({ range, sent, replied, medianMin });
const one = (over: Partial<SuggestInput>): ProactiveSuggestion | undefined => {
  const { items } = suggestTiming(input(over));
  assert.ok(items.length <= 1);
  return items[0];
};
const template = (sent: number, replied: number) => [cut('attempt3_template', sent, replied)];

test('sin 30 envíos no sugiere nada y dice cuántos faltan', () => {
  assert.deepEqual(suggestTiming(input({ sent: 29, attempts: template(30, 0) })), { sent: 29, needed: 30, items: [] });
  assert.equal(suggestTiming(input({ sent: 30, attempts: template(30, 0) })).items.length, 1);
});

test('plantilla: menos de 3 % con 30 envíos o más; no si ya está apagada o si el intento 3 de texto funciona', () => {
  assert.deepEqual(one({ attempts: template(30, 0) })?.change, { attempt3: null });
  assert.equal(one({ attempts: template(29, 0) }), undefined);
  assert.equal(one({ attempts: template(100, 3) }), undefined, '3 % justo');
  assert.ok(one({ attempts: template(101, 3) }));
  assert.equal(one({ attempts: template(50, 0), cadence: custom(60, 1200, null) }), undefined);
  assert.equal(one({ attempts: [...template(50, 0), cut('attempt3_text', 20, 4)] }), undefined);
  assert.ok(one({ attempts: [...template(50, 0), cut('attempt3_text', 19, 4)] }));
});

test('intento 1: otra espera respondió al menos 10 puntos mejor', () => {
  const s = one({ delays: [delay(2, 30, 6, 125), delay(3, 30, 9, 310)] });
  assert.ok(s?.id === 'attempt1_timing' && s.basis === 'range', '20 % y 30 %: 10 puntos justos');
  assert.deepEqual([s.current, s.better, s.change], [{ min: 120, sent: 30, replied: 6 }, { min: 300, sent: 30, replied: 9 }, { attempt1: 300 }]);
  assert.deepEqual(one({ delays: [delay(2, 30, 6, 125), delay(0, 30, 15, 47)] })?.change, { attempt1: 45 }, 'también adelanta');
  assert.equal(one({ delays: [delay(2, 100, 20, 125), delay(3, 100, 29, 310)] }), undefined, '9 puntos');
  assert.equal(one({ delays: [delay(2, 29, 0, 125), delay(3, 50, 40, 310)] }), undefined, 'la de hoy con 29 envíos');
  assert.equal(one({ delays: [delay(2, 50, 0, 125), delay(3, 29, 29, 310)] }), undefined, 'la otra con 29 envíos');
  // El intento 2 va a las 4 h: no cabe esperar 5
  assert.equal(one({ cadence: custom(60, 240, 1440), delays: [delay(1, 30, 1, 60), delay(3, 30, 15, 300)] }), undefined);
});

test('intento 1 mucho peor que el 2: esperar el doble, solo si esa espera no se ha probado', () => {
  const attempts = [cut('attempt1', 50, 5), cut('attempt2', 50, 15)];
  const s = one({ attempts, delays: [delay(2, 50, 5, 120)] });
  assert.ok(s?.id === 'attempt1_timing' && s.basis === 'attempt2');
  assert.deepEqual([s.better, s.change], [{ min: 1200, sent: 50, replied: 15 }, { attempt1: 240 }]);
  assert.equal(one({ attempts: [cut('attempt2', 50, 9)], delays: [delay(2, 50, 5, 120)] }), undefined, '8 puntos');
  assert.ok(one({ attempts: [cut('attempt2', 30, 15)], delays: [delay(2, 30, 3, 120)] }));
  assert.equal(one({ attempts: [cut('attempt2', 29, 29)], delays: [delay(2, 50, 5, 120)] }), undefined);
  assert.equal(one({ attempts, delays: [delay(2, 50, 5, 120), delay(3, 30, 3, 240)] }), undefined, 'ya se probó y no fue mejor');
  assert.equal(one({ attempts, cadence: custom(240, 1200, null), delays: [delay(2, 50, 5, 120)] }), undefined, 'recién aplicada: no vuelve a doblar');
  assert.equal(one({ attempts, cadence: custom(600, 1200, null), delays: [delay(4, 50, 5, 600)] }), undefined);
  assert.deepEqual(one({ attempts, cadence: custom(25, 240, null), delays: [delay(0, 50, 5, 25)] })?.change, { attempt1: 60 });
});

test('franja: solo informa, con 30 envíos por franja y 10 puntos; nunca trae un cambio', () => {
  const slots = [cut('morning', 30, 12), cut('evening', 30, 9)];
  const s = one({ slots });
  assert.ok(s?.id === 'time_slot');
  assert.deepEqual([s.best.slot, s.worst.slot, s.change], ['morning', 'evening', null]);
  assert.equal(one({ slots: [cut('morning', 100, 40), cut('evening', 100, 31)] }), undefined, '9 puntos');
  assert.equal(one({ slots: [cut('morning', 30, 12), cut('evening', 29, 0)] }), undefined);
  assert.equal(one({ slots: [cut('morning', 29, 29), cut('evening', 30, 0)] }), undefined);
  assert.equal(one({ slots, quietHours: { start: '18:00', end: '08:00' } }), undefined, 'ya silenciada');
  assert.ok(one({ slots, quietHours: { start: '00:00', end: '00:00' } }), 'sin horario silencioso');
});

test('como mucho 2; descartar deja pasar la siguiente y vuelve a los 30 días', () => {
  const all: Partial<SuggestInput> = {
    attempts: template(50, 0),
    delays: [delay(2, 30, 3, 120), delay(3, 30, 15, 300)],
    slots: [cut('morning', 30, 15), cut('evening', 30, 3)],
  };
  const ids = (dismissed?: SuggestInput['dismissed']) => suggestTiming(input({ ...all, dismissed })).items.map((s) => s.id);
  const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
  assert.deepEqual(ids(), ['template_off', 'attempt1_timing']);
  assert.deepEqual(ids([{ id: 'template_off', at: ago(DAY) }]), ['attempt1_timing', 'time_slot']);
  assert.deepEqual(ids([{ id: 'template_off', at: ago(30 * DAY - 1) }]), ['attempt1_timing', 'time_slot']);
  assert.deepEqual(ids([{ id: 'template_off', at: ago(30 * DAY) }]), ['template_off', 'attempt1_timing']);
});

test('atrasar el intento 1 nunca saca un intento de la ventana de 24 h (a cualquier hora del día)', async () => {
  const { computeAttemptTime } = await import('./proactive-followup.service');
  const attempts = [cut('attempt2', 50, 40)];
  let suggested = 0;
  for (const quietHours of [{ start: '20:00', end: '08:00' }, { start: '18:00', end: '10:00' }, { start: '22:00', end: '06:30' }, { start: '00:00', end: '00:00' }]) {
    for (const cadence of [CADENCE, custom(45, 1380, null), custom(240, 1320, 1440), custom(300, null, 1440)]) {
      for (const median of [300, 600, 840, 1000, 1300]) {
        for (const delays of [[delay(0, 50, 5, 45), delay(2, 50, 5, 120), delay(3, 50, 5, 300), delay(4, 50, 45, median)], [delay(0, 50, 5, 45)], [delay(2, 50, 5, 120)], [delay(3, 50, 5, 300)]]) {
          const [s] = suggestTiming(input({ cadence, quietHours, attempts, delays })).items;
          if (!s?.change) continue;
          suggested += 1;
          const next = applySuggestionChange(cadence, s.change);
          const late = (c: ProactiveCadence, minute: number): boolean[] => {
            const customer = new Date(Date.UTC(2026, 11, 10, 5, minute));
            const common = { preset: 'other' as const, now: customer, lastAgentAt: customer, lastCustomerAt: customer, tz: 'America/Bogota', quietHours };
            const offsets: [number, number | null, number | null] = [c.attempt1.afterAgentReplyMin * 60_000, c.attempt2 ? c.attempt2.afterCustomerMin * 60_000 : null, null];
            const first = computeAttemptTime({ ...common, offsets, attempt: 1, previousAttemptAt: null });
            const second = c.attempt2 ? computeAttemptTime({ ...common, offsets, attempt: 2, previousAttemptAt: first }) : first;
            return [first, second].map((at) => at.getTime() - customer.getTime() >= DAY);
          };
          for (let minute = 0; minute < 1440; minute += 5) {
            const before = late(cadence, minute);
            const after = late(next, minute);
            assert.equal(after[0], false, JSON.stringify([cadence, quietHours, s.change, minute]));
            assert.ok(!after[1] || before[1], 'el intento 2 no sale de la ventana por culpa del cambio');
          }
        }
      }
    }
  }
  assert.ok(suggested > 50, String(suggested));
});

test('toda sugerencia pasa validateCadence, sola o aplicada junto con la otra', () => {
  const cadences = [
    ...PROACTIVE_OBJECTIVES.map((o) => DEFAULT_PROACTIVE_CADENCE[o]),
    ...[15, 45, 60, 119, 180, 479, 900, 1320].flatMap((a1) => [custom(a1, null, 1440), custom(a1, a1 + 60, 1440), custom(a1, 1380, 10080)]),
  ];
  let checked = 0;
  for (const cadence of cadences) {
    assert.deepEqual(validateCadence(cadence), []);
    for (let current = 0; current < 5; current++) {
      for (let best = 0; best < 5; best++) {
        const medians = [15, 90, 239, 479, 1700];
        const { items } = suggestTiming(input({
          cadence,
          attempts: [...template(50, 0), cut('attempt2', 50, 40)],
          delays: current === best ? [delay(current, 50, 5, medians[current]!)] : [delay(current, 50, 5, 60), delay(best, 50, 45, medians[best]!)],
        }));
        let both = cadence;
        for (const s of items) {
          assert.ok(s.change);
          assert.deepEqual(validateCadence(applySuggestionChange(cadence, s.change)), [], JSON.stringify([cadence, s]));
          both = applySuggestionChange(both, s.change);
          checked += 1;
        }
        assert.deepEqual(validateCadence(both), []);
      }
    }
  }
  assert.ok(checked > 200, String(checked));
});

test('configuración: las descartadas se conservan, lo que no es válido se ignora y PUT no las acepta', () => {
  const at = NOW.toISOString();
  const dismissed_suggestions = [{ id: 'time_slot', at }, { id: 'otra', at }, { id: 'template_off', at: 'ayer' }, null];
  assert.deepEqual(normalizeProactiveConfig({ dismissed_suggestions }).dismissed_suggestions, [{ id: 'time_slot', at }]);
  assert.equal('dismissed_suggestions' in normalizeProactiveConfig({ dismissed_suggestions: 'x' }), false);
  assert.equal(proactiveConfigSchema.safeParse({ enabled: true, objective: 'sales', dismissed_suggestions: [] }).success, false);
});

test('web-103 con la base', { skip: !dbEnabled }, async (t) => {
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const svc = await import('./proactive-followup.service');
  const { getAdminProactive } = await import('./admin-proactive.service');
  const { generateAccessToken } = await import('../config/jwt');
  const express = (await import('express')).default;
  const adminRouter = (await import('../routes/admin')).default;
  const { errorHandler } = await import('../middleware/errorHandler');
  const fx = await startInboxFixture('iweb103');
  const q = fx.query;
  svc.setProactiveGlobalForTests(true);
  const orgs: string[] = [];
  const app = express();
  app.use('/api/admin', adminRouter);
  app.use(errorHandler);
  const server = app.listen(0);
  const adminUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/admin/proactive`;
  const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);
  try {
    const before = await getAdminProactive();
    const makeOrg = async (name: string, config: Record<string, unknown> = { enabled: true, objective: 'other' }) => {
      const org = await fx.makeOrg('pro');
      orgs.push(org);
      await q(`UPDATE organizations SET settings = settings || '{"timezone":"America/Bogota"}'::jsonb WHERE id = $1`, [org]);
      const agent = await fx.makeAgent(org, name);
      await q(`UPDATE agents SET status = 'active', proactive_config = $2::jsonb WHERE id = $1`, [agent, JSON.stringify(config)]);
      return { org, agent, owner: await fx.makeUser(org, name, 'owner') };
    };
    type Org = Awaited<ReturnType<typeof makeOrg>>;
    const followup = (o: Org, conv: string, f: { minutes: number; status?: string; reason?: string; attempt?: number; cycle?: number; kind?: string; cost?: number; delay?: number; tools?: string[] }) => {
      const at = minutesAgo(f.minutes);
      return q(
        `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, attempt, cycle, status, reason, scheduled_for, sent_at, decided_at, channel, kind, llm_cost_usd, tools_used, created_at)
         VALUES ($1,$2,$3,$4,$5,$6::text,$7,$8,CASE WHEN $6::text = 'sent' THEN $8::timestamptz END,$8,'whatsapp',$9,$10,$11,$12)`,
        [o.org, o.agent, conv, f.attempt ?? 1, f.cycle ?? 1, f.status ?? 'sent', f.reason ?? 'ok', at, f.kind ?? 'text', f.cost ?? null, f.tools ?? [], new Date(at.getTime() - (f.delay ?? 120) * 60_000)]
      );
    };
    const conv = async (o: Org) => {
      const id = await fx.makeConversation(o.org, o.agent);
      await q('DELETE FROM messages WHERE conversation_id = $1', [id]);
      return id;
    };
    const reply = (id: string, minutes: number) => q(`INSERT INTO messages (conversation_id, role, content, created_at) VALUES ($1, 'user', 'hola', $2)`, [id, minutesAgo(minutes)]);

    const a = await makeOrg('Una');
    const b = await makeOrg('Otra');
    const results = async (o: Org, days = 90) => (await fx.call(o.owner.token, 'GET', `/agents/${o.agent}/proactive/results?days=${days}`)).json as unknown as {
      breakdown: ReturnType<typeof breakdownOf>;
      suggestions: ReturnType<typeof suggestTiming>;
    };

    // A: 30 plantillas sin respuesta hace 40 días, y 2 envíos recientes (uno respondido, con datos y reescrito)
    for (let i = 0; i < 30; i++) await followup(a, await conv(a), { minutes: 40 * 1440 + i, attempt: 3, kind: 'template' });
    const c1 = await conv(a);
    await followup(a, c1, { minutes: 300, cost: 0.002, tools: ['check_availability'], reason: 'retry: ok' });
    await reply(c1, 200);
    await q(`INSERT INTO appointments (organization_id, conversation_id, start_time, end_time, status, created_at) VALUES ($1,$2,NOW(),NOW(),'scheduled',$3)`, [a.org, c1, minutesAgo(190)]);
    await followup(a, await conv(a), { minutes: 300, attempt: 3, kind: 'template', cost: 0.001 });
    // B: un pedido y todo tipo de omitidos
    const c2 = await conv(b);
    await followup(b, c2, { minutes: 300, cost: 0.003 });
    await reply(c2, 200);
    await q(`INSERT INTO dropi_orders (organization_id, agent_id, conversation_id, status_local, total, currency, created_at) VALUES ($1,$2,$3,'creada',50000,'COP',$4)`, [b.org, b.agent, c2, minutesAgo(190)]);
    const reasons: Array<[string, string]> = [
      ['skipped', 'ai: no aporta'], ['skipped', 'ai: retry: no'], ['skipped', 'too_similar'], ['skipped', 'goal_reached'], ['cancelled', 'goal_reached'],
      ['skipped', 'opted_out'], ['skipped', 'window_closed'], ['skipped', 'template_limit'], ['skipped', 'closed'], ['cancelled', 'customer_message'], ['failed', 'send_failed'],
    ];
    for (const [i, [status, reason]] of reasons.entries()) await followup(b, await conv(b), { minutes: 100 + i, status, reason });
    await followup(b, await conv(b), { minutes: 31 * 1440, status: 'skipped', reason: 'ai: viejo', cost: 9 });

    await t.test('pestaña: cortes del período elegido, sugerencias siempre con 90 días y nada de otra organización', async () => {
      const d30 = await results(a, 30);
      assert.deepEqual(d30.breakdown.attempts, [
        { key: 'attempt1', sent: 1, replied: 1, results: 1 },
        { key: 'attempt3_template', sent: 1, replied: 0, results: 0 },
      ]);
      assert.deepEqual(d30.breakdown.data.map((c) => [c.key, c.sent]), [['with', 1], ['without', 1]]);
      assert.deepEqual(d30.breakdown.rewrites.map((c) => [c.key, c.sent]), [['rewritten', 1], ['original', 1]]);
      const d90 = await results(a);
      assert.equal(d90.breakdown.attempts.find((c) => c.key === 'attempt3_template')?.sent, 31);
      assert.deepEqual(d30.suggestions, d90.suggestions);
      assert.deepEqual([d30.suggestions.sent, d30.suggestions.items.map((s) => s.id)], [32, ['template_off']]);
      const other = await results(b);
      assert.deepEqual(other.breakdown.attempts, [{ key: 'attempt1', sent: 1, replied: 1, results: 1 }]);
      assert.deepEqual(other.suggestions, { sent: 1, needed: 30, items: [] });
    });

    await t.test('descartar: se guarda, sobrevive a Guardar, vuelve a los 30 días y respeta permisos', async () => {
      const url = `/agents/${a.agent}/proactive/suggestions/template_off/dismiss`;
      assert.equal((await fx.call(b.owner.token, 'POST', url)).status, 404);
      const member = await fx.makeUser(a.org, 'Miembro', 'member');
      assert.equal((await fx.call(member.token, 'POST', url)).status, 403);
      assert.equal((await fx.call(a.owner.token, 'POST', url.replace('template_off', 'otra'))).status, 404);
      assert.equal((await results(a)).suggestions.items.length, 1);

      assert.equal((await fx.call(a.owner.token, 'POST', url)).status, 204);
      assert.equal((await fx.call(a.owner.token, 'POST', url)).status, 204);
      const stored = async () => (await q<{ d: unknown[] }>(`SELECT proactive_config->'dismissed_suggestions' AS d FROM agents WHERE id = $1`, [a.agent])).rows[0]!.d;
      assert.equal((await stored()).length, 1, 'no se repite');
      assert.deepEqual((await results(a)).suggestions.items, []);
      assert.equal((await fx.call(a.owner.token, 'PUT', `/agents/${a.agent}/proactive`, { enabled: true, objective: 'other' })).status, 200);
      assert.equal((await stored()).length, 1, 'guardar no la revive');
      await q(`UPDATE agents SET proactive_config = jsonb_set(proactive_config, '{dismissed_suggestions,0,at}', to_jsonb($2::text)) WHERE id = $1`, [a.agent, minutesAgo(30 * 1440 + 1).toISOString()]);
      assert.equal((await results(a)).suggestions.items.length, 1);
    });

    await t.test('Admin: solo superadmin, totales de las dos organizaciones y sin datos de contactos', async () => {
      const get = (token?: string) => fetch(adminUrl, token ? { headers: { Authorization: `Bearer ${token}` } } : {});
      assert.equal((await get()).status, 401);
      assert.equal((await get(a.owner.token)).status, 403);
      const token = generateAccessToken({ userId: a.owner.id, orgId: a.org, role: 'owner', email: 'x@example.com', isSuperAdmin: true });
      const res = await get(token);
      assert.equal(res.status, 200);
      const text = await res.text();
      assert.ok(!text.includes('Cliente ') && !text.includes(c1), 'ni contactos ni conversaciones');
      const d = JSON.parse(text) as Awaited<ReturnType<typeof getAdminProactive>>;
      // La base local puede tener otros datos: se compara con lo que había antes
      const diff = (pick: (x: typeof d) => number) => Math.round((pick(d) - pick(before)) * 1e6) / 1e6;
      assert.deepEqual(
        [diff((x) => x.sent), diff((x) => x.replied), diff((x) => x.appointments), diff((x) => x.orders), diff((x) => x.templatesSent), diff((x) => x.failed)],
        [3, 2, 1, 1, 1, 1]
      );
      const cop = (x: typeof d) => x.sales.find((s) => s.currency === 'COP')?.total ?? 0;
      assert.equal(diff(cop), 50000);
      assert.deepEqual([diff((x) => x.active.organizations), diff((x) => x.active.agents)], [2, 2]);
      assert.deepEqual([diff((x) => x.aiCost.totalUsd), diff((x) => x.aiCost.attempts)], [0.006, 3]);
      const expected = { ai: 2, repetition: 1, goal: 2, opted_out: 1, window: 1, template: 1, other: 1 };
      for (const [k, n] of Object.entries(expected)) assert.equal(diff((x) => x.skipped.byReason[k as keyof typeof expected]), n, k);
      assert.equal(diff((x) => x.skipped.total), 9);
      const line = (id: string) => d.organizations.find((o) => o.id === id);
      assert.deepEqual([line(a.org)?.sent, line(a.org)?.replied, line(a.org)?.appointments, line(a.org)?.orders, line(a.org)?.activeAgents], [2, 1, 1, 0, 1]);
      assert.deepEqual([line(b.org)?.sent, line(b.org)?.orders, line(b.org)?.aiCostUsd], [1, 1, 0.003]);

      await q(`UPDATE organizations SET plan = 'starter' WHERE id = $1`, [b.org]);
      assert.equal((await getAdminProactive()).active.organizations, before.active.organizations + 1, 'un plan sin la función no cuenta como activo');
    });
  } finally {
    server.close();
    svc.setProactiveGlobalForTests(null);
    for (const o of orgs) await q('DELETE FROM dropi_orders WHERE organization_id = $1', [o]);
    await fx.cleanup();
  }
});
