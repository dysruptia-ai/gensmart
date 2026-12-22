/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-77 puntos 2 y 3. Puras: siempre. Con WEB77_DB_TEST=1 (base local): primera respuesta 4 s con
 * horas conocidas y el Embudo por recorrido (trigger de historial + /api/funnel/stats).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { earliestReceipt } from './message-buffer.service';
import { conversionFromReach } from './funnel-conversion.service';

const dbEnabled = process.env['WEB77_DB_TEST'] === '1';

test('earliestReceipt: la recepción más antigua del lote, nunca en el futuro', () => {
  const now = Date.parse('2026-12-10T11:47:10Z');
  assert.equal(earliestReceipt([], now), null);
  assert.equal(earliestReceipt([{}], now), null);
  const t0 = Date.parse('2026-12-10T11:47:00Z');
  assert.equal(earliestReceipt([{ receivedAt: t0 + 2000 }, { receivedAt: t0 }, {}], now)?.toISOString(), '2026-12-10T11:47:00.000Z');
  assert.equal(earliestReceipt([{ receivedAt: now + 60_000 }], now)?.getTime(), now);
});

test('el worker guarda el mensaje del cliente con su hora de recepción, no con NOW()', () => {
  const src = readFileSync(join(__dirname, '..', 'workers', 'message.worker.ts'), 'utf8');
  assert.match(src, /VALUES \(\$1, 'user', \$2, \$3, COALESCE\(\$4::timestamptz, NOW\(\)\)\)/);
  // Los lugares que guardan el mensaje del cliente: la respuesta normal, el error de la IA, (web-96) el dueño
  // respondiendo desde la app, que guarda sin respuesta del agente, y (web-104) la confirmación de una cita
  assert.equal((src.match(/earliestReceipt\(bufferedItems\)/g) ?? []).length, 4);
  assert.match(src, /saveUserMessageWithoutReply\(earliestReceipt\(bufferedItems\)\)/);
  assert.match(src, /saveMessages\([\s\S]{0,200}earliestReceipt\(bufferedItems\), pending\?\.lastUser/);
});

test('conversionFromReach: quien pasó por Oportunidad y ya es Cliente cuenta en las dos', () => {
  // 1 contacto: lead → opportunity → customer
  assert.deepEqual(conversionFromReach({ total: 1, reachedOpportunity: 1, reachedCustomer: 1 }), { leadToOpp: 100, oppToCustomer: 100 });
  assert.deepEqual(conversionFromReach({ total: 4, reachedOpportunity: 2, reachedCustomer: 1 }), { leadToOpp: 50, oppToCustomer: 50 });
  assert.deepEqual(conversionFromReach({ total: 0, reachedOpportunity: 0, reachedCustomer: 0 }), { leadToOpp: 0, oppToCustomer: 0 });
});

test('con la base: primera respuesta 4 s y embudo por recorrido', { skip: !dbEnabled }, async () => {
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const { conversationStats } = await import('./reports.service');
  const fx = await startInboxFixture('iweb77');
  try {
    const org = await fx.makeOrg('pro');
    const owner = await fx.makeUser(org, 'Camila', 'owner');
    const agent = await fx.makeAgent(org, 'Ventas');
    const c = await fx.query<{ id: string }>(
      `INSERT INTO conversations (organization_id, agent_id, channel, status, last_message_at, message_count)
       VALUES ($1, $2, 'web', 'active', '2026-12-10T11:47:04Z', 2) RETURNING id`,
      [org, agent]
    );
    const conv = c.rows[0]!.id;
    await fx.query(`INSERT INTO messages (conversation_id, role, content, created_at) VALUES ($1, 'user', 'hola', '2026-12-10T11:47:00Z')`, [conv]);
    await fx.query(`INSERT INTO messages (conversation_id, role, content, created_at) VALUES ($1, 'assistant', 'hola!', '2026-12-10T11:47:04Z')`, [conv]);
    const s = await conversationStats(org, new Date('2026-12-10T00:00:00Z'), new Date('2026-12-11T00:00:00Z'), 'UTC');
    assert.equal(s.firstResponseMedian, 4);

    // Embudo: A lead→opp→customer, B lead→opp→lead (volvió), C lead, D lead
    const mk = async (name: string) =>
      (await fx.query<{ id: string }>(`INSERT INTO contacts (organization_id, agent_id, name) VALUES ($1, $2, $3) RETURNING id`, [org, agent, name])).rows[0]!.id;
    const a = await mk('A');
    const b = await mk('B');
    await mk('C');
    await mk('D');
    for (const [id, st] of [[a, 'opportunity'], [a, 'customer'], [b, 'opportunity'], [b, 'lead']] as const) {
      await fx.query(`UPDATE contacts SET funnel_stage = $1 WHERE id = $2`, [st, id]);
    }
    const hist = await fx.query<{ to_stage: string }>(`SELECT to_stage FROM contact_stage_history WHERE contact_id = $1 ORDER BY changed_at, to_stage`, [a]);
    assert.equal(hist.rows.length, 3);
    const r = await fx.call(owner.token, 'GET', '/funnel/stats');
    assert.equal(r.status, 200);
    assert.equal(r.json['totalCustomers'], 1);
    assert.equal(r.json['totalOpportunities'], 0);
    assert.equal(r.json['conversionLeadToOpp'], 50); // A y B llegaron a Oportunidad (2 de 4)
    assert.equal(r.json['conversionOppToCustomer'], 50); // A de A y B
  } finally {
    await fx.cleanup();
  }
});
