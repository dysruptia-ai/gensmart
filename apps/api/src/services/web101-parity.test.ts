/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-101: extraer las herramientas a `agent-tools.service` no cambia lo que hacen el worker ni la vista previa.
 * La instantánea (`__snapshots__/web101-toolset-parity.json`) se generó con el código ANTERIOR a la extracción:
 * herramientas enviadas al modelo, system y resultado de cada herramienta, para el worker (web y Telegram) y la
 * vista previa. Con WEB101_DB_TEST=1: base y Redis locales; el modelo y los servidores externos son simulados.
 * web-105 le cambió a mano solo el argumento `service` de las dos herramientas de agenda (texto nuevo, y ahora también
 * en la vista previa) y la frase de la dirección en `book_appointment`.
 * No la regeneres para que pase: una diferencia aquí es un cambio de comportamiento del worker.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Job } from 'bullmq';

const dbEnabled = process.env['WEB101_DB_TEST'] === '1';
const SNAPSHOT = join(__dirname, '__snapshots__', 'web101-toolset-parity.json');

interface Captured {
  tools: unknown;
  system: unknown;
  results: unknown;
}
interface AnthropicBody {
  system?: unknown;
  tools?: Array<Record<string, unknown>>;
  messages: Array<{ role: string; content: unknown }>;
}

test('worker y vista previa: mismas herramientas y resultados que antes de la extracción', { skip: !dbEnabled }, async () => {
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const { redis } = await import('../config/redis');
  const { messageQueue, scoringQueue } = await import('../config/queues');
  const { llmClients } = await import('./llm.service');
  const { pushToBuffer } = await import('./message-buffer.service');
  const { processMessageForTests } = await import('../workers/message.worker');
  const fx = await startInboxFixture('iweb101p');
  const q = fx.query;
  const realClients = { ...llmClients };
  const ids: Array<[string, string]> = [];
  const cacheKeys: string[] = [];
  const convs: string[] = [];
  const out: Record<string, Captured> = {};

  const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  const weekday = new Date().toLocaleDateString('en-US', { weekday: 'long' });
  /** Sin ids ni fechas del día: la instantánea vale cualquier día. */
  const stable = (v: unknown): unknown => {
    let s = JSON.stringify(v);
    for (const [id, name] of ids) s = s.split(id).join(`<${name}>`);
    s = s.split(day).join('<day>').split(today).join('<today>').split(weekday).join('<weekday>');
    s = s.split(`current year (${new Date().getFullYear()})`).join('current year (<year>)').split(`, year ${new Date().getFullYear()})`).join(', year <year>)');
    return JSON.parse(s) as unknown;
  };

  let bodies: AnthropicBody[] = [];
  let calls: Array<{ name: string; input: Record<string, unknown> }> = [];
  llmClients.anthropic = () =>
    ({
      messages: {
        create: async (body: AnthropicBody) => {
          bodies.push(JSON.parse(JSON.stringify(body)) as AnthropicBody);
          const first = bodies.length === 1;
          return {
            content: first ? calls.map((c, i) => ({ type: 'tool_use', id: `t${i}`, name: c.name, input: c.input })) : [{ type: 'text', text: 'Listo, ya revisé todo.' }],
            stop_reason: first ? 'tool_use' : 'end_turn',
            usage: { input_tokens: 10, output_tokens: 5 },
          };
        },
      },
    }) as unknown as ReturnType<typeof llmClients.anthropic>;

  const capture = (): Captured => {
    const results = (bodies[1]?.messages ?? [])
      .flatMap((m) => (Array.isArray(m.content) ? (m.content as Array<Record<string, unknown>>) : []))
      .filter((b) => b['type'] === 'tool_result')
      .map((b) => ({ tool: calls[Number(String(b['tool_use_id']).slice(1))]?.name, content: b['content'] }));
    return stable({ tools: bodies[0]?.tools, system: bodies[0]?.system, results }) as Captured;
  };

  try {
    const org = await fx.makeOrg('pro');
    const owner = await fx.makeUser(org, 'Dueña', 'owner');
    ids.push([org, 'org']);
    const makeCalendar = async (name: string): Promise<string> => {
      const r = await q<{ id: string }>(
        `INSERT INTO calendars (organization_id, name, timezone, available_days, available_hours, slot_duration, buffer_minutes, max_advance_days)
         VALUES ($1, $2, 'America/Bogota', '{0,1,2,3,4,5,6,7}'::int[], '{"start":"09:00","end":"12:00"}'::jsonb, 60, 0, 30) RETURNING id`,
        [org, name]
      );
      ids.push([r.rows[0]!.id, `cal-${name}`]);
      return r.rows[0]!.id;
    };
    const calA = await makeCalendar('A');
    const calB = await makeCalendar('B');
    const makeAgent = async (name: string, calendars: string[]): Promise<string> => {
      const agent = await fx.makeAgent(org, name);
      ids.push([agent, `agent-${name}`]);
      await q(
        `UPDATE agents SET status = 'active', llm_provider = 'anthropic', llm_model = 'claude-haiku-5-5', message_buffer_seconds = 600,
                system_prompt = 'Eres el agente de prueba.', channels = '["web","telegram"]'::jsonb,
                variables = '[{"name":"nombre","type":"string","required":true,"description":"Nombre"}]'::jsonb,
                handoff_config = '{"enabled":true,"contacts":[{"id":"1","name":"Ana","phone":"+573001112233","calendarIds":[]}]}'::jsonb
         WHERE id = $1`,
        [agent]
      );
      const tool = async (type: string, toolName: string, config: Record<string, unknown>, at: number) => {
        const r = await q<{ id: string }>(
          `INSERT INTO agent_tools (agent_id, type, name, description, config, is_enabled, created_at)
           VALUES ($1, $2, $3, $4, $5::jsonb, true, NOW() + ($6 || ' seconds')::interval) RETURNING id`,
          [agent, type, toolName, `Descripción de ${toolName}`, JSON.stringify(config), String(at)]
        );
        ids.push([r.rows[0]!.id, `tool-${name}-${toolName}`]);
        return r.rows[0]!.id;
      };
      await tool('scheduling', 'Agenda', { calendar_ids: calendars }, 1);
      await tool('custom_function', 'Consultar Saldo', { url: 'https://nada.invalid/saldo', method: 'GET', parameters: [{ name: 'documento', type: 'string', required: true, description: 'Documento' }] }, 2);
      await tool('email_notification', 'Avisar Equipo', { recipientEmail: 'equipo@example.com', subject: 'Nuevo', parameters: [{ name: 'detalle', type: 'string', required: true, description: 'Detalle' }] }, 3);
      for (const [server, providerId, at] of [['Tienda Woo', undefined, 4], ['Nube', 'tiendanube', 5]] as const) {
        const id = await tool('mcp', server, { name: server, server_url: 'https://mcp.nada.invalid/mcp', transport: 'streamable-http', selected_tools: ['search_products', 'create_order'], ...(providerId ? { providerId } : {}) }, at);
        cacheKeys.push(`mcp:tools:${id}`);
        await redis.setex(`mcp:tools:${id}`, 300, JSON.stringify(['search_products', 'create_order', 'no_elegida'].map((n) => ({ name: n, description: `MCP ${n}`, inputSchema: { type: 'object', properties: { q: { type: 'string' } } } }))));
      }
      return agent;
    };

    const scripted = (cal: string | null): typeof calls => [
      { name: 'check_availability', input: { date: day, ...(cal ? { calendar_id: cal } : {}) } },
      { name: 'check_availability', input: { date: day, calendar_id: 'otro' } },
      { name: 'check_availability', input: { date: '2020-01-01', ...(cal ? { calendar_id: cal } : {}) } },
      { name: 'check_availability', input: {} },
      { name: 'capture_variable', input: { variable_name: 'nombre', variable_value: 'Ana' } },
      { name: 'mcp_Tienda_Woo_search_products', input: { q: 'bota' } },
      { name: 'consultar_saldo', input: { documento: '1' } },
      { name: 'send_link_button', input: { url: 'https://example.com', text: 'Ver', body: 'x' } },
      { name: 'book_appointment', input: { date: day, time: '10:00', name: 'Ana', calendar_id: 'otro' } },
      { name: 'no_existe', input: {} },
    ];

    for (const [name, calendars] of [['una', [calA]], ['dos', [calA, calB]]] as const) {
      const agent = await makeAgent(name, [...calendars]);
      for (const channel of ['web', 'telegram'] as const) {
        const conv = await fx.makeConversation(org, agent);
        ids.push([conv, 'conv']);
        convs.push(conv);
        await q('UPDATE conversations SET channel = $2 WHERE id = $1', [conv, channel]);
        bodies = [];
        calls = scripted(calendars.length > 1 ? calB : null);
        await pushToBuffer(conv, agent, org, { type: 'text', content: 'Hola, ¿qué tienes?' }, 600);
        await processMessageForTests({ data: { conversationId: conv, agentId: agent, organizationId: org } } as Job);
        out[`worker-${channel}-${name}`] = capture();
      }
      bodies = [];
      calls = scripted(calendars.length > 1 ? calB : null);
      const r = await fx.call(owner.token, 'POST', `/agents/${agent}/preview`, { message: 'Hola, ¿qué tienes?' });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      out[`preview-${name}`] = capture();
    }

    for (const [key, c] of Object.entries(out)) assert.equal((c.results as unknown[]).length, 10, `${key}: 10 resultados`);
    if (process.env['WEB101_WRITE_SNAPSHOT'] === '1' && !existsSync(SNAPSHOT)) writeFileSync(SNAPSHOT, `${JSON.stringify(out, null, 1)}\n`);
    assert.deepEqual(out, JSON.parse(readFileSync(SNAPSHOT, 'utf8')));
  } finally {
    Object.assign(llmClients, realClients);
    for (const key of cacheKeys) await redis.del(key).catch(() => undefined);
    for (const conv of convs) {
      for (const job of await messageQueue.getDelayed()) if ((job.data as { conversationId?: string }).conversationId === conv) await job.remove().catch(() => undefined);
      for (const job of await scoringQueue.getDelayed()) if ((job.data as { conversationId?: string }).conversationId === conv) await job.remove().catch(() => undefined);
    }
    await fx.cleanup();
  }
});
