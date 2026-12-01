/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * Mis agentes y Conocimiento (web-49).
 * Con AGENTS_KNOWLEDGE_DB_TEST=1:
 * - GET /api/conversations/agent-stats sin agentId: los números del día de todos los agentes en una
 *   llamada, en la zona de la organización, aislados por organización y con ceros para un agente sin
 *   conversaciones (y la forma de un agente, como en web-45);
 * - GET /api/knowledge: aislamiento, filtros, totales y el uso del plan.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const dbEnabled = process.env['AGENTS_KNOWLEDGE_DB_TEST'] === '1';

type Stats = Record<string, { today: number; solvedAlone: number; askedHelp: number }>;

test('Mis agentes y Conocimiento', { skip: !dbEnabled }, async (t) => {
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const fx = await startInboxFixture('agknow');
  try {
    await t.test('agent-stats de todos los agentes', async () => {
      const org = await fx.makeOrg('pro');
      const other = await fx.makeOrg('pro');
      // Zona muy al este: "hoy" empieza antes que en UTC, así un mensaje de "ayer en UTC" puede ser de hoy
      await fx.query(
        `UPDATE organizations SET settings = COALESCE(settings, '{}'::jsonb) || '{"timezone":"Pacific/Kiritimati"}' WHERE id = $1`,
        [org]
      );
      const owner = await fx.makeUser(org, 'Camila', 'owner');
      const member = await fx.makeUser(org, 'Ana', 'member');
      const otherOwner = await fx.makeUser(other, 'Otra', 'owner');
      const ventas = await fx.makeAgent(org, 'Ventas');
      const soporte = await fx.makeAgent(org, 'Soporte');
      const vacio = await fx.makeAgent(org, 'Vacío');
      const ajeno = await fx.makeAgent(other, 'Ajeno');

      // Ventas: dos conversaciones de hoy (una pidió ayuda); Soporte: una de hoy
      const c1 = await fx.makeConversation(org, ventas);
      const c2 = await fx.makeConversation(org, ventas);
      await fx.makeConversation(org, soporte);
      await fx.query(
        `INSERT INTO conversation_events (organization_id, conversation_id, type, data) VALUES ($1, $2, 'handoff_requested', '{}'::jsonb)`,
        [org, c2]
      );
      // Un mensaje de antes del inicio del día en la zona de la organización no cuenta
      const old = await fx.makeConversation(org, soporte);
      await fx.query(
        `UPDATE messages SET created_at = (date_trunc('day', NOW() AT TIME ZONE 'Pacific/Kiritimati') AT TIME ZONE 'Pacific/Kiritimati') - interval '1 minute'
       WHERE conversation_id = $1`,
        [old]
      );
      await fx.makeConversation(other, ajeno);
      void c1;

      const all = await fx.call(member.token, 'GET', '/conversations/agent-stats');
      assert.equal(all.status, 200, JSON.stringify(all.json));
      const stats = all.json['stats'] as Stats;
      assert.deepEqual(Object.keys(stats).sort(), [ventas, soporte, vacio].sort()); // sin el agente de otra organización
      assert.equal(stats[ventas]!.today, 2);
      assert.equal(stats[ventas]!.askedHelp, 1);
      assert.equal(stats[soporte]!.today, 1);
      assert.deepEqual(stats[vacio], { today: 0, solvedAlone: 0, askedHelp: 0 });

      // La forma de un agente (web-45) sigue igual
      const one = await fx.call(owner.token, 'GET', `/conversations/agent-stats?agentId=${ventas}`);
      assert.equal(one.status, 200);
      assert.equal(one.json['agentId'], ventas);
      assert.equal(one.json['today'], 2);
      assert.equal(
        (await fx.call(owner.token, 'GET', '/conversations/agent-stats?agentId=nope')).status,
        400
      );

      // Otra organización no ve los agentes de esta
      const foreign = await fx.call(otherOwner.token, 'GET', '/conversations/agent-stats');
      assert.deepEqual(Object.keys(foreign.json['stats'] as Stats), [ajeno]);
      const foreignOne = await fx.call(
        otherOwner.token,
        'GET',
        `/conversations/agent-stats?agentId=${ventas}`
      );
      assert.equal(foreignOne.json['today'], 0);
    });

    await t.test('GET /api/knowledge', async () => {
      const org = await fx.makeOrg('pro');
      const other = await fx.makeOrg('pro');
      const member = await fx.makeUser(org, 'Ana', 'member');
      const otherOwner = await fx.makeUser(other, 'Otra', 'owner');
      const ventas = await fx.makeAgent(org, 'Ventas');
      const soporte = await fx.makeAgent(org, 'Soporte');
      const ajeno = await fx.makeAgent(other, 'Ajeno');
      const add = async (
        agent: string,
        name: string,
        type: string,
        status: string,
        chunks: number,
        ageMin: number
      ) =>
        fx.query(
          `INSERT INTO knowledge_files (agent_id, filename, file_type, source_url, file_size, status, chunk_count, error_message, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW() - make_interval(mins => $9))`,
          [
            agent,
            name,
            type,
            type === 'web' ? `https://example.com/${name}` : null,
            type === 'web' ? null : 1024,
            status,
            chunks,
            status === 'error' ? 'No text content scraped from URL' : null,
            ageMin,
          ]
        );
      await add(ventas, 'catalogo.pdf', 'pdf', 'ready', 86, 30);
      await add(ventas, 'envios', 'web', 'ready', 9, 20);
      await add(ventas, 'precios.docx', 'docx', 'processing', 0, 1);
      await add(soporte, 'bodas', 'web', 'error', 0, 10);
      await add(soporte, 'borrado.pdf', 'pdf', 'deleted', 5, 5);
      await add(ajeno, 'ajeno.pdf', 'pdf', 'ready', 40, 2);

      const all = await fx.call(member.token, 'GET', '/knowledge');
      assert.equal(all.status, 200, JSON.stringify(all.json));
      const sources = all.json['sources'] as Array<Record<string, unknown>>;
      assert.deepEqual(
        sources.map((s) => s['name']),
        ['precios.docx', 'bodas', 'envios', 'catalogo.pdf'] // de la más nueva a la más vieja, sin borradas ni ajenas
      );
      assert.equal(sources[0]!['agentName'], 'Ventas');
      assert.equal(sources[1]!['errorMessage'], 'No text content scraped from URL');
      assert.equal(sources[2]!['size'], null);
      assert.deepEqual(all.json['totals'], { sources: 4, readyChunks: 95 });
      assert.deepEqual(all.json['usage'], { files: 4 });

      const byAgent = await fx.call(member.token, 'GET', `/knowledge?agentId=${soporte}`);
      assert.deepEqual((byAgent.json['sources'] as unknown[]).length, 1);
      assert.deepEqual(byAgent.json['usage'], { files: 4 }); // el uso es de la organización

      const web = await fx.call(member.token, 'GET', '/knowledge?type=web&status=ready');
      assert.deepEqual(
        (web.json['sources'] as Array<Record<string, unknown>>).map((s) => s['name']),
        ['envios']
      );
      assert.deepEqual(web.json['totals'], { sources: 1, readyChunks: 9 });

      assert.equal((await fx.call(member.token, 'GET', '/knowledge?status=nope')).status, 400);
      assert.equal((await fx.call(member.token, 'GET', '/knowledge?agentId=nope')).status, 400);

      // Otra organización solo ve lo suyo, aunque filtre por un agente de esta
      const foreign = await fx.call(otherOwner.token, 'GET', '/knowledge');
      assert.deepEqual(
        (foreign.json['sources'] as Array<Record<string, unknown>>).map((s) => s['name']),
        ['ajeno.pdf']
      );
      const foreignFiltered = await fx.call(
        otherOwner.token,
        'GET',
        `/knowledge?agentId=${ventas}`
      );
      assert.equal((foreignFiltered.json['sources'] as unknown[]).length, 0);
    });
  } finally {
    await fx.cleanup();
  }
});
