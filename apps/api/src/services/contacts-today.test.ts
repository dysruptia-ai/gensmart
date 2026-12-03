/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * Hoy y Contactos (web-55). `parseStages` corre siempre; con CONTACTS_TODAY_DB_TEST=1: el filtro de etapa
 * múltiple (sin romper `?stage=lead`), el uso del plan, la actividad ampliada, "Para hoy" en
 * `/api/dashboard/stats` y el backfill de `ai_scored_at` de la 088. Cada test crea sus propias
 * organizaciones y borra solo esas filas. Sin llamadas al modelo.
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseStages } from './contact.service';

const dbEnabled = process.env['CONTACTS_TODAY_DB_TEST'] === '1';

test('parseStages: una, varias, repetidas y desconocidas', () => {
  assert.deepEqual(parseStages('lead'), ['lead']);
  assert.deepEqual(parseStages('customer,lead'), ['lead', 'customer']);
  assert.deepEqual(parseStages(['opportunity', 'lead', 'lead']), ['lead', 'opportunity']);
  assert.deepEqual(parseStages('otra'), []);
  assert.deepEqual(parseStages(undefined), []);
  assert.deepEqual(parseStages(''), []);
});

test('contactos, actividad y Para hoy (base de datos)', { skip: !dbEnabled }, async () => {
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const fx = await startInboxFixture('web55');
  try {
    const org = await fx.makeOrg('starter');
    const other = await fx.makeOrg('pro');
    const owner = await fx.makeUser(org, 'Owner', 'owner');
    const outsider = await fx.makeUser(other, 'Otro', 'owner');
    const agent = await fx.makeAgent(org);
    // La zona de la organización: el día de "hoy" se mide ahí
    await fx.query(`UPDATE organizations SET settings = jsonb_build_object('timezone', 'America/Bogota') WHERE id = $1`, [org]);

    const mk = async (name: string, stage: string, score: number | null, scoredAt: string | null) => {
      const r = await fx.query<{ id: string }>(
        `INSERT INTO contacts (organization_id, agent_id, name, funnel_stage, ai_score, ai_scored_at)
         VALUES ($1, $2, $3, $4, $5, $6::timestamptz) RETURNING id`,
        [org, agent, name, stage, score, scoredAt]
      );
      return r.rows[0]!.id;
    };
    const lead = await mk('Ana', 'lead', 9, new Date().toISOString());
    await mk('Beto', 'opportunity', 8, new Date(Date.now() - 3 * 86400_000).toISOString()); // caliente, pero no de hoy
    await mk('Caro', 'customer', 5, new Date().toISOString()); // de hoy, pero no caliente

    // ── filtro de etapa ──
    const one = await fx.call(owner.token, 'GET', '/contacts?stage=lead');
    assert.equal(one.status, 200);
    assert.equal(one.json['total'], 1);
    const two = await fx.call(owner.token, 'GET', '/contacts?stage=lead,customer');
    assert.equal(two.json['total'], 2);
    const rep = await fx.call(owner.token, 'GET', '/contacts?stage=lead&stage=opportunity');
    assert.equal(rep.json['total'], 2);
    const bad = await fx.call(owner.token, 'GET', '/contacts?stage=otra');
    assert.equal(bad.json['total'], 0, 'una etapa desconocida sigue sin devolver nada, como antes');
    // uso del plan (Starter) y aislamiento
    assert.deepEqual(one.json['usage'], { used: 3, limit: 500 });
    const theirs = await fx.call(outsider.token, 'GET', '/contacts');
    assert.equal(theirs.json['total'], 0);

    // ── exportar con varias etapas (cuerpo con arreglo o texto) ──
    const csvRes = await fetch(`${fx.base}/contacts/export`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ funnelStage: ['lead', 'customer'] }),
    });
    const csv = await csvRes.text();
    assert.equal(csv.trim().split('\n').length, 3, 'cabecera + 2 filas');
    assert.ok(csv.includes('Ana') && csv.includes('Caro') && !csv.includes('Beto'));

    // ── actividad ampliada ──
    const conv = await fx.makeConversation(org, agent, { contactId: lead });
    await fx.query(`UPDATE conversations SET status = 'closed', closed_outcome = 'sold' WHERE id = $1`, [conv]);
    await fx.query(
      `INSERT INTO conversation_events (organization_id, conversation_id, type, data) VALUES ($1, $2, 'handoff_requested', '{"reason":"customer_asked"}')`,
      [org, conv]
    );
    await fx.query(`INSERT INTO conversation_events (organization_id, conversation_id, type) VALUES ($1, $2, 'taken')`, [org, conv]);
    await fx.query(
      `INSERT INTO appointments (organization_id, contact_id, title, start_time, end_time) VALUES ($1, $2, 'Visita', NOW() + interval '2 hours', NOW() + interval '3 hours')`,
      [org, lead]
    );
    await fx.query(`UPDATE contacts SET funnel_updated_at = NOW() - interval '2 days' WHERE id = $1`, [lead]);

    const tl = await fx.call(owner.token, 'GET', `/contacts/${lead}/timeline`);
    assert.equal(tl.status, 200);
    const events = tl.json['events'] as Array<{ type: string; description: string; date: string; metadata?: Record<string, unknown> }>;
    const types = events.map((e) => e.type).sort();
    assert.deepEqual(types, ['appointment_booked', 'conversation_closed', 'conversation_started', 'handoff_requested', 'scored', 'stage_changed']);
    // lo de antes sigue igual
    const started = events.find((e) => e.type === 'conversation_started')!;
    assert.equal(started.description, 'Conversation started via web');
    assert.equal(started.metadata?.['conversationId'], conv);
    assert.equal(events.find((e) => e.type === 'conversation_closed')!.metadata?.['outcome'], 'sold');
    assert.equal(events.find((e) => e.type === 'handoff_requested')!.metadata?.['reason'], 'customer_asked');
    assert.equal(events.find((e) => e.type === 'stage_changed')!.metadata?.['stage'], 'lead');
    assert.equal(events.find((e) => e.type === 'scored')!.metadata?.['score'], 9);
    // ordenada de la más nueva a la más vieja
    const dates = events.map((e) => new Date(e.date).getTime());
    assert.deepEqual(dates, [...dates].sort((a, b) => b - a));
    // de otra organización: vacía
    const foreign = await fx.call(outsider.token, 'GET', `/contacts/${lead}/timeline`);
    assert.deepEqual(foreign.json['events'], []);

    // ── Para hoy ──
    await fx.query(
      `INSERT INTO appointments (organization_id, title, start_time, end_time, status) VALUES ($1, 'Cancelada', NOW() + interval '1 hour', NOW() + interval '2 hours', 'cancelled')`,
      [org]
    );
    const stats = await fx.call(owner.token, 'GET', '/dashboard/stats');
    assert.equal(stats.status, 200);
    const today = stats.json['forToday'] as { timeZone: string; appointments: { count: number; nextAt: string | null }; hotLeads: { count: number; minScore: number } };
    assert.equal(today.timeZone, 'America/Bogota');
    assert.equal(today.hotLeads.count, 1, 'solo Ana: 8+ y puntuada hoy');
    assert.equal(today.hotLeads.minScore, 8);
    // la cita de dentro de 2 horas cuenta si sigue siendo hoy en Bogotá; la cancelada nunca
    const bogotaHour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Bogota', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
    if (bogotaHour < 21) {
      assert.equal(today.appointments.count, 1);
      assert.ok(today.appointments.nextAt);
    } else {
      assert.equal(today.appointments.count, 0);
    }
    // lo de antes sigue en la respuesta
    assert.ok(stats.json['leads'] && stats.json['messages']);
    // web-55b: el día en que se reinicia el contador (día 1 del mes siguiente, hora del servidor)
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const expected = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-01`;
    assert.equal((stats.json['messages'] as { resetsOn: string }).resetsOn, expected);
    const otherStats = await fx.call(outsider.token, 'GET', '/dashboard/stats');
    assert.equal((otherStats.json['forToday'] as { hotLeads: { count: number } }).hotLeads.count, 0);

    // ── backfill de la 088, limitado a esta organización ──
    const old = await mk('Dora', 'lead', 8, null);
    const low = await mk('Eva', 'lead', 3, null);
    await fx.query(
      `INSERT INTO notifications (organization_id, type, title, message, data, created_at) VALUES
         ($1, 'high_score_lead', 't', 'm', jsonb_build_object('contactId', $2::text), '2026-11-01T10:00:00Z'),
         ($1, 'high_score_lead', 't', 'm', jsonb_build_object('contactId', $2::text), '2026-11-20T10:00:00Z'),
         ($1, 'high_score_lead', 't', 'm', jsonb_build_object('contactId', $3::text), '2026-11-20T10:00:00Z')`,
      [org, old, low]
    );
    const migration = readFileSync(path.join(__dirname, '../db/migrations/088_contacts-ai-scored-at.sql'), 'utf8');
    const update = migration.slice(migration.indexOf('UPDATE contacts c'), migration.indexOf(';', migration.indexOf('UPDATE contacts c')));
    await fx.query(`${update} AND c.organization_id = $1`, [org]);
    const after = await fx.query<{ name: string; ai_scored_at: Date | null }>(
      `SELECT name, ai_scored_at FROM contacts WHERE organization_id = $1 AND name IN ('Dora', 'Eva') ORDER BY name`,
      [org]
    );
    assert.equal(after.rows[0]!.ai_scored_at?.toISOString(), '2026-11-20T10:00:00.000Z', 'la notificación más reciente');
    assert.equal(after.rows[1]!.ai_scored_at, null, 'con puntaje bajo no se llena');

    // ── web-55b: exportar entrega más de 100 filas, con los filtros ──
    const big = await fx.makeOrg('pro');
    const bigOwner = await fx.makeUser(big, 'Owner', 'owner');
    const bigAgent = await fx.makeAgent(big);
    await fx.query(
      `INSERT INTO contacts (organization_id, agent_id, name, funnel_stage)
       SELECT $1, $2, 'Cliente ' || g, CASE WHEN g <= 110 THEN 'lead' ELSE 'customer' END
       FROM generate_series(1, 130) g`,
      [big, bigAgent]
    );
    const exportRows = async (body: unknown) => {
      const r = await fetch(`${fx.base}/contacts/export`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${bigOwner.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      assert.equal(r.status, 200);
      return (await r.text()).trim().split('\n').length - 1;
    };
    assert.equal(await exportRows({}), 130);
    assert.equal(await exportRows({ funnelStage: 'lead' }), 110);
    assert.equal(await exportRows({ funnelStage: ['lead', 'customer'] }), 130);
    assert.equal(await exportRows({ search: 'Cliente 12' }), 11, '12 y 120-129');
    // la lista sigue con su tope de 100 por página
    const list = await fx.call(bigOwner.token, 'GET', '/contacts?limit=500');
    assert.equal((list.json['contacts'] as unknown[]).length, 100);
    assert.equal(list.json['total'], 130);
  } finally {
    await fx.cleanup();
  }
});


// El import del servicio arrastra `config/redis` y `config/queues`, que abren sus conexiones a Redis al
// cargarse; sin cerrarlas, el proceso de la prueba no termina aunque todo pase.
after(async () => {
  const { redis } = await import('../config/redis');
  const { Queue } = await import('bullmq');
  const queues = Object.values(await import('../config/queues')).filter((q): q is InstanceType<typeof Queue> => q instanceof Queue);
  // `close()` no cierra una conexión pasada desde fuera (BullMQ la trata como compartida): se cierra aparte
  await Promise.all(queues.map(async (q) => {
    await q.close();
    (await q.client).disconnect();
  }));
  redis.disconnect();
});
