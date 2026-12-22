/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-101: datos reales en el seguimiento proactivo.
 * - Sin variables: lista blanca, decisión con consultas (tope, tiempo agotado, errores), resúmenes sin datos
 *   personales, no repetir lo ya respondido, y que worker, vista previa y seguimiento usan el mismo servicio.
 * - WEB101_DB_TEST=1: con la base y Redis locales; el modelo es simulado y la agenda es la real.
 * - WEB101_REAL_AI=1 (además): los dos casos con Haiku 5.5 real (agenda y catálogo MCP simulado).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeProactiveConfig, proactiveConfigSchema } from '@gensmart/shared';
import { DROPI_READ_ONLY_TOOLS, isReadOnlyMcpTool, readOnlyFollowupTools } from './agent-tools-readonly';
import { executeAgentToolDetailed, type AgentToolOutcome, type AgentToolRow, type AgentToolset } from './agent-tools.service';
import { dropiSalesToolDefinitions } from './dropi-sales/tools';
import type { DropiSalesContext } from './dropi-sales/service';
import type { ChatResponse, ToolCall } from './llm.service';
import { decideWithTools, summarizeToolRun, type FollowupDecideFn } from './proactive-tools.service';
import {
  alreadyAnswered,
  answeredQuestions,
  buildDecisionPrompt,
  parseDecision,
  repetitionReason,
  retryPromptAddition,
  type DecisionHistoryRow,
  type DecisionInput,
  type RunDeps,
} from './proactive-followup.service';

const src = (p: string): string => readFileSync(join(__dirname, '..', p), 'utf8');

const row = (type: string, name: string, config: Record<string, unknown> = {}): AgentToolRow => ({ id: name, type, name, description: null, config, is_enabled: true });

function toolset(names: string[], over: Partial<AgentToolset> = {}): AgentToolset {
  return {
    channel: 'web',
    tools: names.map((name) => ({ name, description: name, parameters: { type: 'object', properties: {} } })),
    mcpToolMap: {},
    dropiSales: null,
    agentTools: [],
    variables: [],
    restrictedToolTypes: [],
    scheduling: null,
    handoffOffered: false,
    ...over,
  };
}
const mcp = (originalToolName: string, serverName = 'Tienda') => ({ serverUrl: 'https://x.invalid', serverName, originalToolName, transport: 'sse' as const, extraHeaders: {}, oauth: null });

// ── Lista blanca ──

test('MCP sin anotaciones: verbo de lectura al inicio y ninguno de escritura', () => {
  // Nombres reales del repo: WooCommerce, Tiendanube, Mastershop, Venndelo y Dropi
  const reads = [
    'search_products', 'get_product', 'get_product_details', 'search_my_products', 'get_my_product_details', 'list_products',
    'list_categories', 'check_shipping_zones', 'search_cities', 'find_city', 'list_carriers', 'getStoreHours', 'consultar_estado',
    'ver-producto', 'Buscar Productos',
  ];
  for (const n of reads) assert.equal(isReadOnlyMcpTool(n), true, n);
  const writes = [
    'create_order', 'create_draft_order', 'confirm_draft_order', 'add_to_cart', 'update_cart_item', 'clear_cart', 'order_product',
    'crear_pedido', 'cancelar_pedido', 'enviar_correo',
    // ambiguos: fuera
    'find_or_create_customer', 'get_and_delete_item', 'getOrCreateCart', 'search_and_book', 'check_in', 'check_out', 'get_checkout_url',
    'find_and_order', 'list_and_send', 'quote_order', 'quote_product', 'products', 'run_report', 'consultar_y_reservar', '', '___',
  ];
  for (const n of writes) assert.equal(isReadOnlyMcpTool(n), false, n);
});

test('pedidos en un MCP genérico: siempre fuera, también con readOnlyHint; Dropi sí, porque valida la pertenencia', () => {
  const names = [
    'list_orders', 'get_order', 'get_order_status', 'check_order_status', 'getOrderStatus', 'GET_ORDERS', 'getorderstatus', 'search_customer_orders',
    'estado_pedido', 'ver_pedidos', 'consultar_pedido', 'consultar_orden', 'quote_order', 'create_order', 'order_product',
  ];
  for (const n of names) {
    assert.equal(isReadOnlyMcpTool(n), false, n);
    assert.equal(isReadOnlyMcpTool(n, { readOnlyHint: true, destructiveHint: false }), false, `${n} con readOnlyHint`);
  }
  const ro = readOnlyFollowupTools(
    toolset(['dropi_estado_pedido', 'mcp_Tienda_get_order_status'], {
      dropiSales: {} as DropiSalesContext,
      mcpToolMap: { mcp_Tienda_get_order_status: { ...mcp('get_order_status'), annotations: { readOnlyHint: true } } },
    })
  );
  assert.deepEqual(ro.tools.map((t) => t.name), ['dropi_estado_pedido']);
});

test('cotizar envío: solo los nombres exactos, sin distinguir mayúsculas', () => {
  for (const n of ['quote_shipping', 'calculate_shipping', 'shipping_rates', 'get_shipping_rates', 'cotizar_envio', 'Quote_Shipping', 'COTIZAR_ENVIO']) {
    assert.equal(isReadOnlyMcpTool(n), true, n);
    assert.equal(isReadOnlyMcpTool(n, { readOnlyHint: true }), true, n);
    assert.equal(isReadOnlyMcpTool(n, { readOnlyHint: false }), false, `${n}: el servidor dice que escribe`);
    assert.equal(isReadOnlyMcpTool(n, { destructiveHint: true }), false, n);
  }
  for (const n of ['quote_order', 'quote', 'quote_price', 'quote_shipping_and_create', 'calculate_total', 'shipping_label', 'cotizar_pedido', 'cotizar']) {
    assert.equal(isReadOnlyMcpTool(n), false, n);
  }
});

test('MCP con anotaciones: manda lo que declara el servidor; una contradicción queda fuera', () => {
  assert.equal(isReadOnlyMcpTool('store_hours', { readOnlyHint: true }), true);
  assert.equal(isReadOnlyMcpTool('store_hours', { readOnlyHint: true, destructiveHint: false }), true);
  assert.equal(isReadOnlyMcpTool('search_products', { readOnlyHint: false }), false);
  assert.equal(isReadOnlyMcpTool('search_products', { destructiveHint: false }), false, 'no declara que sea de solo lectura');
  assert.equal(isReadOnlyMcpTool('search_products', { readOnlyHint: true, destructiveHint: true }), false);
  assert.equal(isReadOnlyMcpTool('create_customer', { readOnlyHint: true }), false);
});

test('conjunto: solo agenda (consultar), Dropi de lectura y MCP de lectura; lo demás siempre fuera', () => {
  const dropiNames = dropiSalesToolDefinitions.map((t) => t.name);
  const internal = [
    'capture_variable', 'send_media', 'send_link_button', 'request_human_handoff', 'add_to_cart_widget', 'remove_from_cart_widget',
    'get_cart_widget', 'consultar_saldo', 'avisar_equipo', 'book_appointment', 'herramienta_nueva',
  ];
  const full = toolset(['check_availability', ...internal, ...dropiNames, 'mcp_Tienda_search_products', 'mcp_Tienda_create_order'], {
    agentTools: [row('scheduling', 'Agenda'), row('custom_function', 'Consultar Saldo'), row('email_notification', 'Avisar Equipo')],
    dropiSales: {} as DropiSalesContext,
    mcpToolMap: { mcp_Tienda_search_products: mcp('search_products'), mcp_Tienda_create_order: mcp('create_order') },
  });
  const ro = readOnlyFollowupTools(full);
  assert.deepEqual(ro.tools.map((t) => t.name).sort(), ['check_availability', ...DROPI_READ_ONLY_TOOLS, 'mcp_Tienda_search_products'].sort());
  assert.deepEqual(Object.keys(ro.mcpToolMap), ['mcp_Tienda_search_products']);
  assert.equal(ro.readOnly, true);
  for (const n of DROPI_READ_ONLY_TOOLS) assert.ok(dropiNames.includes(n), `${n} existe`);
  assert.equal(full.tools.length, 2 + internal.length + dropiNames.length + 1, 'no modifica el original');
  // Sin agenda ni Dropi, sus nombres no valen; una función propia no se hace pasar por la agenda
  assert.equal(readOnlyFollowupTools(toolset(['check_availability', 'dropi_ver_opciones'])).tools.length, 0);
  assert.equal(readOnlyFollowupTools(toolset(['check_availability', 'check_availability'], { agentTools: [row('scheduling', 'Agenda')] })).tools.length, 0);
});

test('el ejecutor rechaza lo que no esté en un conjunto de solo lectura', async () => {
  const ro = readOnlyFollowupTools(
    toolset(['check_availability', 'mcp_Tienda_create_order', 'consultar_saldo'], {
      agentTools: [row('scheduling', 'Agenda', { calendar_ids: ['c'] }), row('custom_function', 'Consultar Saldo', { url: 'https://x.invalid' })],
      mcpToolMap: { mcp_Tienda_create_order: mcp('create_order') },
    })
  );
  const ctx = { conversationId: 'c', organizationId: 'o', agentId: 'a', logPrefix: '' };
  for (const name of ['mcp_Tienda_create_order', 'consultar_saldo', 'book_appointment', 'dropi_confirmar_pedido', 'send_media', 'capture_variable']) {
    const r = await executeAgentToolDetailed({ id: '1', name, arguments: {} }, ro, ctx);
    assert.deepEqual(r, { content: `Tool ${name} is not available.`, isError: true });
  }
});

test('un solo servicio: worker, vista previa y seguimiento usan las mismas funciones', () => {
  for (const f of ['workers/message.worker.ts', 'routes/agents.ts', 'services/proactive-tools.service.ts']) {
    const code = src(f);
    assert.match(code, /await buildAgentToolset\(\{/, f);
    assert.match(code, /\bexecuteAgentTool(Detailed)?\b/, f);
    // la lógica movida no quedó copiada
    for (const gone of ['getAvailableSlots(', 'executeDropiSalesTool(', 'executeMCPToolWithOAuth(', 'buildMcpToolHeaders(', 'executeCustomFunction(', 'buildDropiSalesContext(']) {
      assert.ok(!code.includes(gone), `${f}: ${gone}`);
    }
  }
  const service = src('services/agent-tools.service.ts');
  assert.ok(!/createAppointment/.test(service), 'el servicio compartido no sabe agendar');
  assert.ok(!/createAppointment|INSERT INTO|UPDATE /.test(src('services/proactive-tools.service.ts')));
});

// ── Decisión con consultas ──

const DECISION = (message: string) => JSON.stringify({ should_send: true, stage: 'booking', reason: 'r', message, customer_said_when: null, opted_out: false });
const reply = (content: string, calls: Array<Omit<ToolCall, 'id'>> = []): ChatResponse => ({
  content,
  ...(calls.length ? { toolCalls: calls.map((c, i) => ({ ...c, id: `t${i}` })) } : {}),
  usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, costUsd: 0.001 },
  finishReason: 'stop',
});
const AVAIL = { name: 'check_availability', arguments: { date: '2026-12-23' } };
const SEARCH = { name: 'mcp_Tienda_search_products', arguments: { q: 'bota' } };
const twoTools = readOnlyFollowupTools(
  toolset(['check_availability', 'mcp_Tienda_search_products'], { agentTools: [row('scheduling', 'Agenda')], mcpToolMap: { mcp_Tienda_search_products: mcp('search_products') } })
);

async function decideCase(script: Array<ChatResponse | Error>, execute: (call: ToolCall) => Promise<AgentToolOutcome>, toolTimeoutMs?: number) {
  const seen: Array<Parameters<FollowupDecideFn>[0]> = [];
  const executed: string[] = [];
  const result = await decideWithTools({
    system: 'S',
    user: 'U',
    toolset: twoTools,
    ids: { conversationId: 'c', organizationId: 'o', agentId: 'a' },
    decide: async (p) => {
      seen.push(p);
      const next = script[seen.length - 1];
      if (!next) throw new Error('llamada de más');
      if (next instanceof Error) throw next;
      return next;
    },
    execute: async (call) => {
      executed.push(call.name);
      return execute(call);
    },
    isValid: (c) => parseDecision(c) !== null,
    toolTimeoutMs,
  });
  return { result, seen, executed };
}
const slotsOutcome: AgentToolOutcome = { content: 'Available slots for 2026-12-23: 09:00, 10:00. Which time works best for you?', isError: false, slots: ['09:00', '10:00'] };

test('una consulta: el modelo recibe el resultado y el costo se suma', async () => {
  const { result, seen } = await decideCase([reply('', [AVAIL]), reply(DECISION('¿9:00 o 10:00?'))], async () => slotsOutcome);
  assert.equal(parseDecision(result.content)?.message, '¿9:00 o 10:00?');
  assert.equal(result.costUsd, 0.002);
  assert.equal(seen[0]!.tools?.length, 2);
  assert.match(JSON.stringify(seen[1]!.messages), /09:00, 10:00/);
  assert.deepEqual(result.runs, [
    { kind: 'agenda', tool: 'check_availability', server: null, name: 'check_availability', ok: true, summary: { type: 'slots', date: '2026-12-23', slots: ['09:00', '10:00'] } },
  ]);
  assert.match(result.resultsBlock, /09:00, 10:00/);
});

test('el modelo puede no consultar nada: una sola llamada', async () => {
  const { result, seen, executed } = await decideCase([reply(DECISION('Hola'))], async () => slotsOutcome);
  assert.equal(seen.length, 1);
  assert.equal(executed.length, 0);
  assert.equal(result.resultsBlock, '');
});

test('tope de 2: si pide una tercera (en la misma vuelta o en otra) se corta y responde sin herramientas', async () => {
  const same = await decideCase([reply('', [AVAIL, SEARCH, AVAIL]), reply(DECISION('Listo'))], async () => slotsOutcome);
  assert.deepEqual(same.executed, ['check_availability', 'mcp_Tienda_search_products']);
  assert.equal(same.seen[1]!.tools, undefined);
  assert.match(same.seen[1]!.user, /^U\n\nReal data already looked up/);
  const rounds = await decideCase([reply('', [AVAIL]), reply('', [SEARCH]), reply(DECISION('Listo'))], async () => slotsOutcome);
  assert.equal(rounds.executed.length, 2);
  assert.equal(rounds.seen.length, 3);
  assert.equal(rounds.seen[2]!.tools, undefined);
  assert.equal(rounds.result.runs.length, 2);
});

test('tiempo agotado, error lanzado y error de la herramienta: "no disponible" y sigue', async () => {
  const never = await decideCase([reply('', [AVAIL]), reply(DECISION('Sin dato'))], () => new Promise(() => undefined), 20);
  assert.equal(parseDecision(never.result.content)?.message, 'Sin dato');
  assert.equal(never.result.runs[0]!.ok, false);
  assert.match(JSON.stringify(never.seen[1]!.messages), /Not available\./);
  const thrown = await decideCase([reply('', [SEARCH]), reply(DECISION('Sin dato'))], async () => {
    throw new Error('secreto del servidor');
  });
  assert.equal(thrown.result.runs[0]!.ok, false);
  assert.ok(!JSON.stringify(thrown.seen[1]).includes('secreto del servidor'));
  const isError = await decideCase([reply('', [SEARCH]), reply(DECISION('Sin dato'))], async () => ({ content: 'HTTP 500 interno', isError: true }));
  assert.equal(isError.result.runs[0]!.ok, false);
  assert.ok(!JSON.stringify(isError.seen[1]).includes('HTTP 500'));
});

test('herramienta fuera de la lista: no se ejecuta', async () => {
  const { executed, result } = await decideCase([reply('', [{ name: 'book_appointment', arguments: {} }]), reply(DECISION('Hola'))], async () => slotsOutcome);
  assert.equal(executed.length, 0);
  assert.equal(result.runs.length, 0);
});

test('si la llamada con herramientas falla o responde en prosa, se decide una vez sin ellas', async () => {
  const failed = await decideCase([new Error('400'), reply(DECISION('Hola'))], async () => slotsOutcome);
  assert.equal(parseDecision(failed.result.content)?.message, 'Hola');
  assert.equal(failed.seen[1]!.tools, undefined);
  const prose = await decideCase([reply('', [AVAIL]), reply('Claro, hay cupo.'), reply(DECISION('Hola'))], async () => slotsOutcome);
  assert.equal(parseDecision(prose.result.content)?.message, 'Hola');
  assert.match(prose.seen[2]!.user, /09:00, 10:00/);
  await assert.rejects(decideCase([new Error('1'), new Error('2')], async () => slotsOutcome));
});

test('resultado largo: se recorta antes de volver al modelo', async () => {
  const { result } = await decideCase([reply('', [SEARCH]), reply(DECISION('Hola'))], async () => ({ content: 'x'.repeat(50_000), isError: false }));
  assert.ok(result.resultsBlock.length < 4000, String(result.resultsBlock.length));
});

test('resumen para el simulador: por lista blanca, sin datos del comprador', () => {
  const out = (data: unknown): AgentToolOutcome => ({ content: JSON.stringify(data), isError: false });
  assert.deepEqual(summarizeToolRun('search_products', {}, out({ products: [{ name: 'Bota Andina', price: 189900, stock_quantity: 4, vendor_email: 'x@y.co' }] })), {
    type: 'products',
    items: [{ name: 'Bota Andina', price: '189900', stock: '4' }],
  });
  const order = summarizeToolRun('get_order_status', {}, out({ status: 'shipped', total: 90000, name: 'Laura Gómez', phone: '3001112233', tracking: 'ABC' }));
  assert.deepEqual(order, { type: 'order', status: 'shipped', total: '90000' });
  assert.equal(summarizeToolRun('search_customers', {}, out([{ name: 'Laura Gómez' }])), null);
  assert.equal(summarizeToolRun('list_orders', {}, out([{ name: 'Laura Gómez' }])), null);
  assert.equal(summarizeToolRun('search_products', {}, { content: 'texto', isError: false }), null);
  assert.equal(summarizeToolRun('search_products', {}, { ...out([{ name: 'x' }]), isError: true }), null);
  assert.deepEqual(summarizeToolRun('dropi_cotizar_envio', {}, out({ producto: 'x', envio: 12000, total: 80000 })), { type: 'shipping', shipping: '12000', total: '80000' });
});

test('use_tools: encendido por defecto y se puede apagar', () => {
  assert.equal(normalizeProactiveConfig({}).use_tools, true);
  assert.equal(normalizeProactiveConfig({ use_tools: false }).use_tools, false);
  assert.equal(proactiveConfigSchema.safeParse({ enabled: true, objective: 'sales', use_tools: 'no' }).success, false);
});

// ── No repetir lo que el cliente ya respondió (§5) ──

/** Caso real, sin datos de la persona ni del negocio. */
export const ANSWERED_HISTORY: DecisionHistoryRow[] = [
  { role: 'user', content: 'Hola, vi su anuncio de agentes de IA' },
  { role: 'assistant', content: 'Hola, qué gusto. Para orientarte: ¿te cuesta que no lleguen clientes nuevos o responder a tiempo por WhatsApp?' },
  { role: 'user', content: 'No llegan clientes' },
  { role: 'assistant', content: 'Entiendo. Un agente atiende al instante a cada persona que llega de tus anuncios y le hace seguimiento para que no se enfríe.' },
];
const REPEATED = 'Para ayudarte mejor, ¿prefieres más clientes nuevos desde Google o Meta, o responder más rápido por WhatsApp?';

test('caso real: volver al dilema ya respondido se bloquea, también en el intento 1', () => {
  assert.deepEqual(answeredQuestions(ANSWERED_HISTORY).map((a) => a.answer), ['No llegan clientes']);
  assert.equal(alreadyAnswered(REPEATED, ANSWERED_HISTORY), 'No llegan clientes');
  const reason = repetitionReason(REPEATED, 1, [], ANSWERED_HISTORY[3]!.content, ANSWERED_HISTORY)!;
  assert.match(reason, /already answered that question: "No llegan clientes"/);
  const retry = retryPromptAddition(REPEATED, reason, 1);
  assert.match(retry, /use that answer and move forward/);
  assert.ok(!retry.includes('make it easier to answer'));
  for (const ok of [
    'Como lo que buscas es que lleguen más clientes, ¿te muestro en una llamada de 15 minutos cómo funcionaría?',
    '¿Agendamos una demo esta semana?',
    'Te puedo armar una cotización con lo que me contaste. ¿Qué vende tu negocio?',
  ]) {
    assert.equal(repetitionReason(ok, 1, [], ANSWERED_HISTORY[3]!.content, ANSWERED_HISTORY), null, ok);
  }
});

test('no cuenta como respondida: otra pregunta, "luego te digo" o silencio; un horario nuevo sí avanza', () => {
  const ask = { role: 'assistant', content: '¿Prefieres la cita de blanqueamiento el jueves o el viernes?' };
  for (const content of ['¿Y cuánto cuesta?', 'luego te digo', 'ok', 'Gracias']) assert.equal(answeredQuestions([ask, { role: 'user', content }]).length, 0, content);
  assert.equal(answeredQuestions([ask]).length, 0);
  const answered = [ask, { role: 'user', content: 'Ninguno de esos días puedo' }];
  assert.equal(answeredQuestions(answered).length, 1);
  assert.equal(alreadyAnswered('¿Te sirve la cita de blanqueamiento el sábado a las 10 a. m.?', answered), null);
  assert.ok(alreadyAnswered('¿Prefieres la cita de blanqueamiento jueves o viernes?', answered));
});

const MARIANA: DecisionInput = {
  agentPrompt: 'Eres asesora de una empresa que crea agentes de IA para negocios. Tu meta es agendar una llamada de 15 minutos.',
  objective: 'leads', attempt: 1, channel: 'whatsapp', windowOpen: true, localTime: 'Tuesday, Dec 22, 2026, 10:00 GMT-5',
  history: ANSWERED_HISTORY, language: 'es',
};

test('prompt: la regla va siempre; las de consultas, solo con herramientas', () => {
  const plain = buildDecisionPrompt(MARIANA);
  assert.match(plain.system, /Do not ask again something the customer already answered/);
  assert.ok(!plain.system.includes('Lookups'));
  const withTools = buildDecisionPrompt({ ...MARIANA, tools: { calendars: [{ id: 'cal-1', name: 'Dra. Ruiz' }] } });
  assert.match(withTools.system, /at most 2 concrete options/i);
  assert.match(withTools.system, /Never say that you checked/);
  assert.match(withTools.user, /"Dra\. Ruiz": calendar_id cal-1/);
});

// ── Con la base ──
const dbEnabled = process.env['WEB101_DB_TEST'] === '1';
const realAi = dbEnabled && process.env['WEB101_REAL_AI'] === '1';

test('web-101 con la base', { skip: !dbEnabled }, async (t) => {
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const { redis } = await import('../config/redis');
  const svc = await import('./proactive-followup.service');
  const fx = await startInboxFixture('iweb101');
  const q = fx.query;
  svc.setProactiveGlobalForTests(true);
  svc.setFollowupQueueForTests({ add: async () => undefined, remove: async () => undefined });
  const month = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
  const redisKeys: string[] = [];
  const sent: string[] = [];
  let script: ChatResponse[] = [];
  let seen: Array<Parameters<FollowupDecideFn>[0]> = [];
  const deps: RunDeps = {
    now: () => new Date(),
    decide: async (p) => {
      seen.push(p);
      return script[seen.length - 1] ?? reply('sin guion');
    },
    send: async (_c, _i, _a, text) => {
      sent.push(text);
      return null;
    },
    knowledge: async () => [],
  };
  const run = (...responses: ChatResponse[]) => {
    script = responses;
    seen = [];
  };
  const day = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);

  try {
    const org = await fx.makeOrg('pro');
    const owner = await fx.makeUser(org, 'Dueña', 'owner');
    redisKeys.push(`usage:${org}:${month}:messages`);
    const makeAgent = async (name: string, prompt: string, objective = 'scheduling'): Promise<string> => {
      const id = await fx.makeAgent(org, name);
      await q(
        `UPDATE agents SET status = 'active', system_prompt = $2,
           proactive_config = jsonb_build_object('enabled', true, 'objective', $3::text, 'preset', $3::text, 'quiet_hours', '{"start":"00:00","end":"00:00"}'::jsonb)
         WHERE id = $1`,
        [id, prompt, objective]
      );
      return id;
    };
    const makeConv = async (agent: string, messages: Array<[string, string]>): Promise<string> => {
      const conv = await fx.makeConversation(org, agent);
      await q('DELETE FROM messages WHERE conversation_id = $1', [conv]);
      for (const [i, [role, content]] of messages.entries()) {
        await q(`INSERT INTO messages (conversation_id, role, content, created_at) VALUES ($1, $2, $3, NOW() - make_interval(mins => $4))`, [conv, role, content, 200 - i]);
      }
      return conv;
    };
    const schedule = async (agent: string, conv: string, attempt = 1): Promise<string> =>
      (
        await q<{ id: string }>(
          `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, attempt, status, scheduled_for, channel)
           VALUES ($1, $2, $3, $4, 'scheduled', NOW() - interval '1 minute', 'web') RETURNING id`,
          [org, agent, conv, attempt]
        )
      ).rows[0]!.id;

    const cal = (
      await q<{ id: string }>(
        `INSERT INTO calendars (organization_id, name, timezone, available_days, available_hours, slot_duration, buffer_minutes, max_advance_days)
         VALUES ($1, 'Consultorio', 'America/Bogota', '{0,1,2,3,4,5,6,7}'::int[], '{"start":"09:00","end":"12:00"}'::jsonb, 60, 0, 30) RETURNING id`,
        [org]
      )
    ).rows[0]!.id;
    const agendaAgent = await makeAgent('Sofía', 'Eres Sofía, de la clínica dental Sonríe. Agendas citas de valoración. La valoración es gratis.');
    await q(`INSERT INTO agent_tools (agent_id, type, name, config, is_enabled) VALUES ($1, 'scheduling', 'Agenda', $2::jsonb, true), ($1, 'custom_function', 'Consultar Saldo', '{"url":"https://nada.invalid"}'::jsonb, true)`, [
      agendaAgent,
      JSON.stringify({ calendar_ids: [cal] }),
    ]);
    const talk: Array<[string, string]> = [
      ['user', `Hola, quiero una cita de valoración para el ${day}`],
      ['assistant', 'Claro, con gusto. La valoración es gratis. ¿A nombre de quién la dejo?'],
    ];

    await t.test('agenda real: ofrece cupos, guarda el nombre de la herramienta y no agenda', async () => {
      const conv = await makeConv(agendaAgent, talk);
      const f = await schedule(agendaAgent, conv);
      run(reply('', [{ name: 'check_availability', arguments: { date: day } }]), reply(DECISION('Para ese día tengo 9:00 o 10:00 a. m. ¿Cuál te sirve más?')));
      assert.equal(await svc.runFollowup(f, deps), 'sent');
      assert.deepEqual(seen[0]!.tools?.map((x) => x.name), ['check_availability'], 'ni reservar ni la función propia');
      assert.match(JSON.stringify(seen[1]!.messages), new RegExp(`Free times on ${day}: 09:00, 10:00, 11:00\\. Offer the customer only 1 or 2`));
      const saved = (await q<{ tools_used: string[]; llm_cost_usd: string; reason: string }>('SELECT tools_used, llm_cost_usd, reason FROM agent_followups WHERE id = $1', [f])).rows[0]!;
      assert.deepEqual(saved.tools_used, ['check_availability']);
      assert.equal(Number(saved.llm_cost_usd), 0.002);
      assert.equal(saved.reason, 'r');
      assert.equal((await q('SELECT 1 FROM appointments WHERE organization_id = $1', [org])).rows.length, 0);
    });

    await t.test('el simulador muestra la consulta con su resumen y no guarda nada', async () => {
      const conv = await makeConv(agendaAgent, talk);
      run(reply('', [{ name: 'check_availability', arguments: { date: day } }]), reply(DECISION('¿9:00 o 10:00 a. m.?')));
      const sim = await svc.simulateFollowup(org, conv, deps);
      assert.deepEqual(sim.tools, [{ kind: 'agenda', tool: 'check_availability', server: null, ok: true, summary: { type: 'slots', date: day, slots: ['09:00', '10:00', '11:00'] } }]);
      assert.equal((await q('SELECT 1 FROM agent_followups WHERE conversation_id = $1', [conv])).rows.length, 0);
    });

    await t.test('segunda redacción: reutiliza lo consultado, sin herramientas', async () => {
      const conv = await makeConv(agendaAgent, ANSWERED_HISTORY.map((m) => [m.role, m.content]));
      run(reply('', [{ name: 'check_availability', arguments: { date: day } }]), reply(DECISION(REPEATED)), reply(DECISION('¿Te muestro cómo en una llamada, a las 9:00 o 10:00 a. m.?')));
      const sim = await svc.simulateFollowup(org, conv, deps);
      assert.equal(sim.decision?.should_send, true);
      assert.match(sim.retry!.blockedReason, /already answered/);
      assert.equal(seen.length, 3);
      assert.equal(seen[2]!.tools, undefined);
      assert.match(seen[2]!.user, /09:00, 10:00, 11:00/);
      assert.equal(sim.tools?.length, 1);
    });

    await t.test('sin herramientas de consulta o con use_tools apagado: una llamada, como antes', async () => {
      const plain = await makeAgent('Simple', 'Eres un asesor.');
      await q(`INSERT INTO agent_tools (agent_id, type, name, config, is_enabled) VALUES ($1, 'custom_function', 'Consultar Saldo', '{"url":"https://nada.invalid"}'::jsonb, true)`, [plain]);
      await q(`UPDATE agents SET proactive_config = proactive_config || '{"use_tools":false}'::jsonb WHERE id = $1`, [agendaAgent]);
      for (const agent of [plain, agendaAgent]) {
        const conv = await makeConv(agent, talk);
        const f = await schedule(agent, conv);
        run(reply(DECISION('Hola, ¿seguimos con lo de la valoración?')));
        assert.equal(await svc.runFollowup(f, deps), 'sent');
        assert.equal(seen.length, 1);
        assert.equal(seen[0]!.tools, undefined);
        assert.ok(!seen[0]!.system.includes('Lookups'));
        assert.deepEqual((await q<{ tools_used: string[] }>('SELECT tools_used FROM agent_followups WHERE id = $1', [f])).rows[0]!.tools_used, []);
      }
      await q(`UPDATE agents SET proactive_config = proactive_config - 'use_tools' WHERE id = $1`, [agendaAgent]);
    });

    await t.test('API: lista de consultas, guardar use_tools y métrica "con datos reales"', async () => {
      const list = await fx.call(owner.token, 'GET', `/agents/${agendaAgent}/proactive/tools`);
      assert.deepEqual(list.json, { tools: [{ kind: 'agenda', tool: 'check_availability', server: null }] });
      const starter = await fx.makeOrg('starter');
      const other = await fx.makeUser(starter, 'Otra', 'owner');
      assert.equal((await fx.call(other.token, 'GET', `/agents/${agendaAgent}/proactive/tools`)).status, 404, 'agente de otra organización');
      const metrics = await fx.call(owner.token, 'GET', `/agents/${agendaAgent}/proactive/metrics`);
      assert.equal(metrics.json['withData'], 1);
      assert.equal(metrics.json['sent'], 2);
      const body = { enabled: true, objective: 'scheduling', quiet_hours: { start: '00:00', end: '00:00' }, use_tools: false };
      const put = await fx.call(owner.token, 'PUT', `/agents/${agendaAgent}/proactive`, body);
      assert.equal((put.json['config'] as { use_tools: boolean }).use_tools, false);
      await fx.call(owner.token, 'PUT', `/agents/${agendaAgent}/proactive`, { ...body, use_tools: true });
    });

    await t.test('facturación: avisa si la cuenta (o una subcuenta) tiene un número en coexistencia conectado', async () => {
      const express = (await import('express')).default;
      const billing = (await import('../routes/billing')).default;
      const { errorHandler } = await import('../middleware/errorHandler');
      const app = express();
      app.use('/api/billing', billing);
      app.use(errorHandler);
      const server = app.listen(0, '127.0.0.1');
      await new Promise((resolve) => server.once('listening', resolve));
      const port = (server.address() as { port: number }).port;
      const flag = async (): Promise<unknown> => {
        const r = await fetch(`http://127.0.0.1:${port}/api/billing/subscription`, { headers: { Authorization: `Bearer ${owner.token}` } });
        assert.equal(r.status, 200);
        return ((await r.json()) as { hasCoexistence: unknown }).hasCoexistence;
      };
      const setWa = (cfg: Record<string, unknown>) => q('UPDATE agents SET whatsapp_config = $2::jsonb WHERE id = $1', [agendaAgent, JSON.stringify(cfg)]);
      try {
        assert.equal(await flag(), false);
        await setWa({ connected: true, connection_mode: 'coexistence' });
        assert.equal(await flag(), true);
        await setWa({ connected: false, connection_mode: 'coexistence' });
        assert.equal(await flag(), false);
        await setWa({ connected: true });
        assert.equal(await flag(), false);
      } finally {
        await setWa({});
        server.close();
      }
    });

    // ── Modelo real ──
    const catalogAgent = await makeAgent('Bruno', 'Eres Bruno, vendedor de Botas Andinas. Ayudas a elegir y comprar botas. Envíos a todo el país.', 'sales');
    const mcpTool = (
      await q<{ id: string }>(
        `INSERT INTO agent_tools (agent_id, type, name, config, is_enabled)
         VALUES ($1, 'mcp', 'Tienda', '{"name":"Tienda","server_url":"https://mcp.nada.invalid/mcp","transport":"streamable-http","selected_tools":["search_products","create_order"]}'::jsonb, true) RETURNING id`,
        [catalogAgent]
      )
    ).rows[0]!.id;
    redisKeys.push(`mcp:tools:${mcpTool}`);
    await redis.setex(
      `mcp:tools:${mcpTool}`,
      300,
      JSON.stringify([
        { name: 'search_products', description: 'Search the store catalog by text. Returns name, price in COP and stock per size.', inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
        { name: 'create_order', description: 'Create an order', inputSchema: { type: 'object', properties: {} } },
      ])
    );

    const leadsAgent = await makeAgent('Andrea', MARIANA.agentPrompt, 'leads');
    await q(`INSERT INTO agent_tools (agent_id, type, name, config, is_enabled) VALUES ($1, 'scheduling', 'Agenda', $2::jsonb, true)`, [leadsAgent, JSON.stringify({ calendar_ids: [cal] })]);

    await t.test('modelo real: agenda, catálogo y el dilema ya respondido', { skip: !realAi }, async () => {
      const { totalCost, log } = { totalCost: [] as number[], log: (label: string, v: unknown) => console.log(`REAL ${label}: ${JSON.stringify(v)}`) };
      const real: RunDeps = {
        ...deps,
        decide: async (p) => {
          const r = await svc.defaultRunDeps.decide(p);
          totalCost.push(r.usage.costUsd ?? 0);
          return r;
        },
        executeTool: async (call, set, ctx) =>
          call.name === 'mcp_Tienda_search_products'
            ? {
                content: JSON.stringify({ products: [{ name: 'Bota Sierra café', price: 289900, stock: 3, size: 38 }, { name: 'Bota Páramo negra', price: 319900, stock: 0, size: 38 }] }),
                isError: false,
              }
            : executeAgentToolDetailed(call, set, ctx),
      };
      const cases: Array<[string, string, Array<[string, string]>]> = [
        ['agenda', agendaAgent, talk],
        [
          'catálogo',
          catalogAgent,
          [
            ['user', 'Hola, ¿tienen botas de cuero en talla 38?'],
            ['assistant', '¡Hola! Sí, manejamos varias en cuero. ¿Las buscas para ciudad o para montaña?'],
          ],
        ],
        ['dilema', leadsAgent, ANSWERED_HISTORY.map((m) => [m.role, m.content])],
      ];
      // Varias repeticiones por caso: el modelo no es determinista
      const reps = Number(process.env['WEB101_REPS'] ?? 1);
      await Promise.all(
        Array.from({ length: reps }).flatMap(() => cases).map(async ([label, agent, messages]) => {
          const conv = await makeConv(agent, messages);
          const sim = await svc.simulateFollowup(org, conv, real);
          log(label, { step: sim.step, message: sim.decision?.message, reason: sim.decision?.reason, tools: sim.tools, retry: sim.retry });
          assert.equal(sim.step, 'decided', label);
          assert.equal(sim.decision?.should_send, true, label);
          if (label === 'dilema') assert.equal(alreadyAnswered(sim.decision!.message, ANSWERED_HISTORY), null);
          else assert.equal(sim.tools?.[0]?.ok, true, label);
          const times = new Set([...sim.decision!.message.matchAll(/\b(9|10|11)(:00)?\b/g)].map((m) => m[1]));
          if (label === 'agenda') assert.ok(times.size >= 1 && times.size <= 2, `horarios ofrecidos: ${sim.decision!.message}`);
          if (label === 'catálogo') assert.match(sim.decision!.message, /289[.,]?900/);
        })
      );
      log('costo', { llamadas: totalCost.length, total: totalCost.reduce((a, b) => a + b, 0) });
    });
  } finally {
    svc.setProactiveGlobalForTests(null);
    svc.setFollowupQueueForTests(null);
    for (const k of redisKeys) await redis.del(k).catch(() => undefined);
    await fx.cleanup();
  }
});
