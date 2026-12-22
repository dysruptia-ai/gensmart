/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-102: qué trajo el seguimiento proactivo.
 * - Sin variables: resultado más alto, monedas separadas, valor estimado, configuración y simulador.
 * - WEB102_DB_TEST=1: la consulta de atribución, las rutas y la tarjeta de Hoy con la base local.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeProactiveConfig, proactiveConfigSchema } from '@gensmart/shared';
import {
  ATTRIBUTION_SQL,
  attributionRows,
  estimateOf,
  recoveredConversations,
  todayProactive,
  topResult,
  totalsOf,
  type AttributionRow,
} from './proactive-attribution.service';
import { DROPI_VOID_STATUS_PATTERN } from './dropi-sales/core';
import { summarizeToolRun } from './proactive-tools.service';

const dbEnabled = process.env['WEB102_DB_TEST'] === '1';
const at = (day: number): Date => new Date(Date.UTC(2026, 11, day));
const row = (over: Partial<AttributionRow> = {}): AttributionRow => ({
  agent_id: 'a', conversation_id: 'c1', attempt: 1, sent_at: at(1), replied_at: null, advanced_at: null, appointments: 0, booked_at: null, orders: null, bought_at: null,
  ...over,
});
const bought = (total: number, currency = 'COP', count = 1) => ({ replied_at: at(2), bought_at: at(3), orders: [{ currency, total, count }] });

test('resultado más alto por seguimiento y una fila por conversación con el intento que funcionó', () => {
  assert.equal(topResult(row()), null);
  assert.equal(topResult(row({ replied_at: at(2), advanced_at: at(3) }))?.result, 'advanced');
  assert.equal(topResult(row({ ...bought(1), booked_at: at(4), appointments: 1 }))?.result, 'bought');
  const list = recoveredConversations([
    row({ replied_at: at(2), booked_at: at(2), appointments: 1 }),
    row({ attempt: 2, sent_at: at(5), replied_at: at(6) }),
    row({ conversation_id: 'c2', attempt: 3, replied_at: at(4) }),
    row({ conversation_id: 'c3' }),
  ]);
  assert.deepEqual(list.map((c) => [c.conversationId, c.attempt, c.result]), [['c2', 3, 'replied'], ['c1', 1, 'booked']]);
});

test('monedas mezcladas: totales separados, nunca una suma', () => {
  const totals = totalsOf([row(bought(200000, 'COP', 2)), row({ conversation_id: 'c2', ...bought(50, 'USD') }), row({ conversation_id: 'c3', ...bought(180000.5) })]);
  assert.deepEqual(totals.sales, [{ currency: 'COP', total: 380000.5 }, { currency: 'USD', total: 50 }]);
  assert.equal(totals.orders, 4);
  assert.equal(totals.recovered, 3);
});

test('valor estimado: null sin valores; cada conversación vale una vez y la que compró no entra', () => {
  const rows = [
    row({ replied_at: at(2), advanced_at: at(2), booked_at: at(3), appointments: 2 }),
    row({ conversation_id: 'c2', replied_at: at(2), advanced_at: at(2) }),
    row({ conversation_id: 'c3', ...bought(90000), advanced_at: at(2), booked_at: at(2), appointments: 1 }),
  ];
  assert.equal(estimateOf(rows, null), null);
  assert.equal(estimateOf(rows, { currency: 'COP' }), null);
  assert.deepEqual(estimateOf(rows, { appointment: 50000, qualified_lead: 10000, currency: 'COP' }), {
    currency: 'COP', total: 110000, appointments: 2, appointmentValue: 50000, leads: 1, leadValue: 10000,
  });
  assert.equal(estimateOf(rows, { qualified_lead: 10000, currency: 'COP' })?.total, 20000, 'sin valor de cita, la que agendó y avanzó vale como lead');
});

test('configuración: valor estimado opcional, positivo y con moneda conocida', () => {
  const base = { enabled: true, objective: 'sales' };
  const ok = (estimated_value: unknown) => proactiveConfigSchema.safeParse({ ...base, estimated_value }).success;
  assert.ok(ok(null) && ok({ appointment: 50000, currency: 'COP' }) && ok({ currency: 'USD' }));
  for (const bad of [{ appointment: -1, currency: 'COP' }, { appointment: 0, currency: 'COP' }, { appointment: 5 }, { appointment: 5, currency: 'XXX' }, { appointment: '5', currency: 'COP' }]) {
    assert.equal(ok(bad), false, JSON.stringify(bad));
  }
  assert.equal('estimated_value' in normalizeProactiveConfig({ estimated_value: { currency: 'USD' } }), false);
  assert.deepEqual(normalizeProactiveConfig({ estimated_value: { qualified_lead: 5, currency: 'USD' } }).estimated_value, { qualified_lead: 5, currency: 'USD' });
});

test('pedidos de Dropi: cancelado, devuelto o rechazado no suma; los demás estados sí', () => {
  const isVoid = (s: string): boolean => new RegExp(DROPI_VOID_STATUS_PATTERN, 'i').test(s);
  for (const s of ['CANCELADO', 'Cancelada', 'ANULADO', 'DEVOLUCION', 'EN PROCESO DE DEVOLUCIÓN', 'DEVUELTO', 'RECHAZADO']) assert.ok(isVoid(s), s);
  for (const s of ['', 'PENDIENTE', 'PENDIENTE CONFIRMACION', 'GUIA_GENERADA', 'EN REPARTO', 'NOVEDAD', 'ENTREGADO']) assert.equal(isVoid(s), false, s);
});

test('simulador: con más de 8 horarios dice cuántos faltan', () => {
  const slots = Array.from({ length: 11 }, (_, i) => `${8 + i}:00`);
  const run = (n: number) => summarizeToolRun('check_availability', { date: '2026-12-24' }, { content: '', isError: false, slots: slots.slice(0, n) });
  assert.deepEqual(run(11), { type: 'slots', date: '2026-12-24', slots: slots.slice(0, 8), more: 3 });
  assert.deepEqual(run(8), { type: 'slots', date: '2026-12-24', slots: slots.slice(0, 8) });
});

test('web-102 con la base', { skip: !dbEnabled }, async (t) => {
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const { pool } = await import('../config/database');
  const svc = await import('./proactive-followup.service');
  const fx = await startInboxFixture('iweb102');
  const q = fx.query;
  svc.setProactiveGlobalForTests(true);
  const orgs: string[] = [];
  const DAY = 86_400_000;
  const ago = (days: number): Date => new Date(Date.now() - days * DAY);
  try {
    const makeOrg = async (plan: string): Promise<string> => {
      const id = await fx.makeOrg(plan);
      orgs.push(id);
      return id;
    };
    const org = await makeOrg('pro');
    const owner = await fx.makeUser(org, 'Duena', 'owner');
    const agent = await fx.makeAgent(org, 'Sofía');
    /** Conversación sin mensajes, con el contacto en `lead` desde hace 60 días. */
    const conv = async (o = org, a = agent, contactId?: string): Promise<{ id: string; contact: string }> => {
      const id = await fx.makeConversation(o, a, contactId ? { contactId } : {});
      await q('DELETE FROM messages WHERE conversation_id = $1', [id]);
      const contact = (await q<{ contact_id: string }>('SELECT contact_id FROM conversations WHERE id = $1', [id])).rows[0]!.contact_id;
      if (!contactId) {
        await q('DELETE FROM contact_stage_history WHERE contact_id = $1', [contact]);
        await stage(contact, null, 'lead', 60, o);
      }
      return { id, contact };
    };
    const sent = (c: string, days: number, attempt = 1, status = 'sent', o = org, a = agent, cycle = 1) =>
      q(
        `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, attempt, cycle, status, scheduled_for, sent_at, channel, created_at) VALUES ($1,$2,$3,$4,$7,$5,$6,$6,'web',$6)`,
        [o, a, c, attempt, status, ago(days), cycle]
      );
    const reply = (c: string, days: number) => q(`INSERT INTO messages (conversation_id, role, content, created_at) VALUES ($1, 'user', 'hola', $2)`, [c, ago(days)]);
    const stage = (contact: string, from: string | null, to: string, days: number, o = org) =>
      q('INSERT INTO contact_stage_history (organization_id, contact_id, from_stage, to_stage, changed_at) VALUES ($1,$2,$3,$4,$5)', [o, contact, from, to, ago(days)]);
    const appointment = async (c: string, days: number, status = 'scheduled', o = org) =>
      q(`INSERT INTO appointments (organization_id, conversation_id, start_time, end_time, status, created_at) VALUES ($1,$2,NOW(),NOW(),$3,$4)`, [o, c, status, ago(days)]);
    const order = (c: string | null, days: number, total: number, currency = 'COP', status = 'creada', o = org, a = agent, cached: string | null = null) =>
      q(`INSERT INTO dropi_orders (organization_id, agent_id, conversation_id, status_local, total, currency, created_at, status_cached) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [o, a, c, status, total, currency, ago(days), cached]);
    const of = async (c: string, o = org): Promise<AttributionRow[]> =>
      (await attributionRows(o, ago(90))).filter((r) => r.conversation_id === c).sort((x, y) => x.sent_at.getTime() - y.sent_at.getTime());

    await t.test('respuesta: dentro de 7 días sí, a los 8 no', async () => {
      const yes = await conv();
      await sent(yes.id, 20);
      await reply(yes.id, 13.1);
      const no = await conv();
      await sent(no.id, 20);
      await reply(no.id, 12);
      const before = await conv();
      await reply(before.id, 21);
      await sent(before.id, 20);
      assert.ok((await of(yes.id))[0]!.replied_at);
      assert.equal(topResult((await of(no.id))[0]!), null);
      assert.equal(topResult((await of(before.id))[0]!), null);
    });

    await t.test('cita y pedido en la misma conversación; canceladas, desconocidos y vista previa no cuentan', async () => {
      const c = await conv();
      await sent(c.id, 10);
      await reply(c.id, 9.5);
      await appointment(c.id, 9.4);
      await appointment(c.id, 9.3, 'cancelled');
      await order(c.id, 9, 180000);
      await order(c.id, 9, 999999, 'COP', 'desconocido');
      await order(c.id, 9, 50, 'USD');
      await order(null, 9, 777777);
      const [r] = await of(c.id);
      assert.equal(r!.appointments, 1);
      assert.equal(topResult(r!)?.result, 'bought');
      assert.deepEqual(totalsOf([r!]).sales, [{ currency: 'COP', total: 180000 }, { currency: 'USD', total: 50 }]);
    });

    await t.test('pedidos cancelados, devueltos o rechazados no suman ni cuentan como compra', async () => {
      const c = await conv();
      await sent(c.id, 10);
      await reply(c.id, 9.5);
      for (const s of ['CANCELADO', 'DEVOLUCION', 'RECHAZADO']) await order(c.id, 9, 500000, 'COP', 'creada', org, agent, s);
      assert.equal(topResult((await of(c.id))[0]!)?.result, 'replied');
      await order(c.id, 9, 120000, 'COP', 'creada', org, agent, 'ENTREGADO');
      await order(c.id, 9, 80000, 'COP', 'creada', org, agent, 'PENDIENTE');
      const totals = totalsOf(await of(c.id));
      assert.deepEqual([totals.orders, totals.sales], [2, [{ currency: 'COP', total: 200000 }]]);
    });

    await t.test('baja como primera respuesta: el ciclo entero queda sin resultados y solo cuenta en Bajas', async () => {
      const said = (c: string, days: number, role: string) => q(`INSERT INTO messages (conversation_id, role, content, created_at) VALUES ($1, $2, 'x', $3)`, [c, role, ago(days)]);
      // Como lo deja web-99: el intento del ciclo siguiente se omite con 'opted_out'
      const optOut = (c: string, days: number, cycle = 2) =>
        q(
          `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, attempt, cycle, status, reason, scheduled_for, decided_at, channel, created_at)
           VALUES ($1,$2,$3,1,$4,'skipped','opted_out',$5,$5,'web',$5)`,
          [org, agent, c, cycle, ago(days)]
        );
      const result = async (c: string) => (await of(c)).map((r) => topResult(r)?.result ?? null);
      const bajas = async () => (await svc.proactiveMetrics(org, agent)).optedOut;
      const before = await bajas();

      // Dos intentos; responde "no me escriban más", el agente se despide y el siguiente intento detecta la baja
      const c = await conv();
      await sent(c.id, 10, 1);
      await appointment(c.id, 9.9);
      await sent(c.id, 9, 2);
      await said(c.id, 8.5, 'user');
      await said(c.id, 8.4, 'assistant');
      await stage(c.contact, 'lead', 'customer', 8.3);
      await order(c.id, 8.2, 90000);
      assert.deepEqual(await result(c.id), ['booked', 'bought'], 'sin detectar la baja');
      await optOut(c.id, 8);
      assert.deepEqual(await result(c.id), [null, null]);
      const totals = totalsOf(await of(c.id));
      assert.deepEqual({ ...totals }, { sent: 2, recovered: 0, advanced: 0, appointments: 0, orders: 0, sales: [] });
      assert.equal(await bajas(), before + 1);

      // Primero respondió con interés y la baja llegó en un turno posterior: sí se retomó
      const later = await conv();
      await sent(later.id, 10);
      await said(later.id, 9.5, 'user');
      await said(later.id, 9.4, 'assistant');
      await said(later.id, 9.3, 'user');
      await optOut(later.id, 9);
      assert.deepEqual(await result(later.id), ['replied']);

      // La baja anula solo su ciclo, no uno anterior que sí se retomó
      const cycles = await conv();
      await sent(cycles.id, 20);
      await said(cycles.id, 19.5, 'user');
      await said(cycles.id, 19.4, 'assistant');
      await sent(cycles.id, 10, 1, 'sent', org, agent, 2);
      await said(cycles.id, 9.5, 'user');
      await optOut(cycles.id, 9, 3);
      assert.deepEqual(await result(cycles.id), ['replied', null]);

      // Botón "No, gracias" de la plantilla: cuenta desde el momento, sin esperar al siguiente intento
      const button = await conv();
      await sent(button.id, 10, 3);
      await q('UPDATE contacts SET proactive_opted_out_at = $2 WHERE id = $1', [button.contact, ago(9)]);
      await said(button.id, 9 - 1 / 86_400, 'user');
      assert.deepEqual(await result(button.id), [null]);
    });

    await t.test('dos intentos: cada resultado va al último enviado antes de él; los no enviados no cuentan', async () => {
      const c = await conv();
      await sent(c.id, 10, 1);
      await sent(c.id, 9, 2);
      await sent(c.id, 8.9, 3, 'skipped');
      await reply(c.id, 8);
      await appointment(c.id, 7.9);
      const rows = await of(c.id);
      assert.deepEqual(rows.map((r) => [r.attempt, topResult(r)?.result ?? null, r.appointments]), [[1, null, 0], [2, 'booked', 1]]);
      const only = await conv();
      for (const [i, s] of ['skipped', 'cancelled', 'failed'].entries()) await sent(only.id, 10 - i, i + 1, s);
      await reply(only.id, 7);
      assert.equal((await of(only.id)).length, 0);
    });

    await t.test('embudo: subir cuenta; bajar, volver a la misma etapa o subir sin responder, no', async () => {
      const cases: Array<[string, Array<[string, string, number]>, boolean, boolean]> = [
        ['sube', [['lead', 'opportunity', 9]], true, true],
        ['baja', [['customer', 'lead', 9]], true, false],
        ['baja y vuelve a la que tenía', [['opportunity', 'lead', 9], ['lead', 'opportunity', 8.9]], true, false],
        ['sube antes de responder', [['lead', 'customer', 9.8]], true, false],
        ['sube sin responder', [['lead', 'customer', 9]], false, false],
        ['sube a los 8 días', [['lead', 'opportunity', 2]], true, false],
      ];
      for (const [name, moves, replies, expected] of cases) {
        const c = await conv();
        await sent(c.id, 10);
        if (replies) await reply(c.id, 9.5);
        for (const [from, to, d] of moves) await stage(c.contact, from, to, d);
        assert.equal((await of(c.id))[0]!.advanced_at !== null, expected, name);
      }
    });

    await t.test('un avance del contacto con dos conversaciones cuenta una vez, para el seguimiento más reciente', async () => {
      const first = await conv();
      const second = await conv(org, agent, first.contact);
      await sent(first.id, 10);
      await reply(first.id, 9.9);
      await sent(second.id, 9);
      await reply(second.id, 8.9);
      await stage(first.contact, 'lead', 'customer', 8);
      assert.equal((await of(first.id))[0]!.advanced_at, null);
      assert.ok((await of(second.id))[0]!.advanced_at);
    });

    await t.test('otra organización nunca aparece: filtros y RLS', async () => {
      const other = await makeOrg('pro');
      const otherAgent = await fx.makeAgent(other, 'Ajeno');
      const c = await conv(other, otherAgent);
      await sent(c.id, 10, 1, 'sent', other, otherAgent);
      await reply(c.id, 9);
      await order(c.id, 9, 123456, 'COP', 'creada', other, otherAgent);
      assert.equal((await attributionRows(other, ago(90))).length, 1);
      assert.ok(!(await attributionRows(org, ago(90))).some((r) => r.conversation_id === c.id));
      // Filas cruzadas a propósito: una cita y un pedido de `org` sobre la conversación ajena no suman a la ajena
      await appointment(c.id, 9, 'scheduled', org);
      await order(c.id, 9, 1, 'COP', 'creada', org, agent);
      const [r] = await attributionRows(other, ago(90));
      assert.equal(r!.appointments, 0);
      assert.deepEqual(totalsOf([r!]).sales, [{ currency: 'COP', total: 123456 }]);
      // RLS: la conexión local es superusuario (se la salta), así que se prueba con un rol sin privilegios
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('CREATE ROLE web102_rls NOLOGIN');
        await client.query('GRANT SELECT ON ALL TABLES IN SCHEMA public TO web102_rls');
        await client.query('SET LOCAL ROLE web102_rls');
        const as = async (current: string): Promise<number> => {
          await client.query(`SELECT set_config('app.current_org_id', $1, true)`, [current]);
          return (await client.query(ATTRIBUTION_SQL, [other, ago(90), null])).rows.length;
        };
        assert.equal(await as(other), 1);
        assert.equal(await as(org), 0);
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
      const otherOwner = await fx.makeUser(other, 'Ajena', 'owner');
      assert.equal((await fx.call(otherOwner.token, 'GET', `/agents/${agent}/proactive/results`)).status, 404);
    });

    await t.test('ruta de la pestaña: 30/90 días, estimado, tienda MCP, últimas conversaciones y permisos', async () => {
      const path = `/agents/${agent}/proactive/results`;
      const put = (body: Record<string, unknown>) => fx.call(owner.token, 'PUT', `/agents/${agent}/proactive`, { enabled: false, objective: 'sales', ...body });
      const old = await conv();
      await sent(old.id, 50);
      await reply(old.id, 49);
      const a = (await fx.call(owner.token, 'GET', path)).json;
      const b = (await fx.call(owner.token, 'GET', `${path}?days=90`)).json;
      assert.equal(a['days'], 30);
      assert.equal(b['recovered'], (a['recovered'] as number) + 1);
      assert.equal(a['estimated'], null);
      assert.equal(a['storeSalesNotCounted'], false);
      const list = a['conversations'] as Array<Record<string, unknown>>;
      assert.ok(list.length > 0 && list.length <= 10);
      assert.deepEqual(Object.keys(list[0]!).sort(), ['at', 'attempt', 'channel', 'contactName', 'conversationId', 'result']);

      assert.equal((await put({ estimated_value: { appointment: 1000, currency: 'COP' } })).status, 200);
      const est = (await fx.call(owner.token, 'GET', path)).json['estimated'] as { total: number; appointments: number };
      assert.equal(est.total, est.appointments * 1000);
      assert.ok(est.appointments > 0);
      const config = async () => (await fx.call(owner.token, 'GET', `/agents/${agent}/proactive`)).json['config'] as Record<string, unknown>;
      await put({});
      assert.deepEqual((await config())['estimated_value'], { appointment: 1000, currency: 'COP' }, 'sin el campo se conserva');
      await put({ estimated_value: null });
      assert.equal('estimated_value' in (await config()), false);
      assert.equal((await put({ estimated_value: { appointment: 5, currency: 'ZZZ' } })).status, 400);

      await q(`INSERT INTO agent_tools (agent_id, type, name, config, is_enabled) VALUES ($1, 'mcp', 'Mi tienda', '{"server_url":"https://woocommerce-mcp.example.invalid/mcp"}'::jsonb, true)`, [agent]);
      assert.equal((await fx.call(owner.token, 'GET', path)).json['storeSalesNotCounted'], true);
      const member = await fx.makeUser(org, 'Miembro', 'member');
      assert.equal((await fx.call(member.token, 'GET', path)).status, 403);
    });

    await t.test('Hoy: con resultados, sin respuestas, sin plan, descubrimiento y global apagado', async () => {
      const setup = async (plan: string): Promise<{ org: string; agent: string; token: string }> => {
        const o = await makeOrg(plan);
        const a = await fx.makeAgent(o, 'Único');
        await q(`UPDATE agents SET status = 'active' WHERE id = $1`, [a]);
        return { org: o, agent: a, token: (await fx.makeUser(o, 'Hoy', 'owner')).token };
      };
      const today = async (token: string) => (await fx.call(token, 'GET', '/dashboard/proactive')).json;
      const pro = await setup('pro');
      assert.deepEqual(await today(pro.token), { state: 'discover', agentId: pro.agent });
      svc.setProactiveGlobalForTests(false);
      assert.deepEqual(await today(pro.token), { state: 'hidden' }, 'global apagado');
      svc.setProactiveGlobalForTests(true);
      await q(`UPDATE agents SET proactive_config = '{"enabled":true}'::jsonb WHERE id = $1`, [pro.agent]);
      assert.deepEqual(await today(pro.token), { state: 'hidden' }, 'activado y sin envíos');

      const minutes = (m: number) => m / 1440;
      const c = await conv(pro.org, pro.agent);
      await sent(c.id, minutes(3), 1, 'sent', pro.org, pro.agent);
      // El primer minuto de cada mes el envío caería en el mes anterior
      const none = await today(pro.token);
      assert.deepEqual([none['state'], none['sent'], none['recovered']], ['results', 1, 0]);
      await reply(c.id, minutes(2));
      await order(c.id, minutes(1), 380000, 'COP', 'creada', pro.org, pro.agent);
      const second = await fx.makeAgent(pro.org, 'Envía más');
      for (const n of [1, 2, 3]) await sent((await conv(pro.org, second)).id, minutes(n), 1, 'sent', pro.org, second);
      assert.deepEqual(await today(pro.token), {
        state: 'results', agentId: pro.agent, sent: 4, recovered: 1, advanced: 0, appointments: 0, orders: 1, sales: [{ currency: 'COP', total: 380000 }],
      });

      const starter = await setup('starter');
      const s = await conv(starter.org, starter.agent);
      await sent(s.id, minutes(3), 1, 'sent', starter.org, starter.agent);
      assert.deepEqual(await today(starter.token), { state: 'hidden' });
      assert.deepEqual(await todayProactive(await makeOrg('pro'), 'pro', 'America/Bogota'), { state: 'hidden' }, 'sin agentes');
    });
  } finally {
    svc.setProactiveGlobalForTests(null);
    for (const o of orgs) await q('DELETE FROM dropi_orders WHERE organization_id = $1', [o]);
    await fx.cleanup();
  }
});
