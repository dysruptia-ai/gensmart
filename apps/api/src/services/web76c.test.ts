/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-76c: prefijo estable para el caché (system estable + bloque del turno), caché de 1 hora, tope de
 * tokens, imágenes reducidas, resultados de herramientas recortados, costo por respuesta y alerta de
 * costo. Con clientes simulados: no llama a ningún modelo.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import type Anthropic from '@anthropic-ai/sdk';
import type OpenAI from 'openai';
import { estimateLlmCallCostUsd, LLM_PRICING, AI_COST_ALERT_THRESHOLD_PERCENT, PRICING } from '@gensmart/shared';
import { chat, llmClients, type ChatMessage, type ChatParams, type ChatResponse } from './llm.service';
import {
  buildStableSystem,
  buildTurnContext,
  sortToolDefinitions,
  fitMessagesToBudget,
  estimateInputTokens,
  resizeImageForLlm,
  capToolResult,
  pruneCatalogResult,
  TURN_CONTEXT_OPEN,
  TURN_CONTEXT_CLOSE,
  TURN_CONTEXT_NOTICE,
  INPUT_TOKEN_BUDGET,
} from './prompt-assembly.service';
import { runToolLoop, buildCapturedValuesBlock } from './tool-loop.service';
import { PLATFORM_RULES, PLATFORM_RULES_HEADING, withPlatformRules } from './platform-rules.service';
import { buildHumanHandoffPromptBlock } from './human-handoff.service';
import { checkAiCostAlert, aiCostPercent, planMonthlyPriceUsd, type AiCostAlertDeps } from './ai-cost.service';

type AnyBlock = { type: string; text?: string; cache_control?: { type: string; ttl?: string } };
type Body = {
  model: string;
  system?: string | AnyBlock[];
  tools?: Array<{ name: string; cache_control?: { type: string; ttl?: string } }>;
  messages: Array<{ role: string; content: string | AnyBlock[] }>;
};

const original = { ...llmClients };

async function sendAnthropic(
  params: Partial<ChatParams> & { messages: ChatMessage[] },
  usage: Record<string, unknown> = { input_tokens: 10, output_tokens: 5 }
): Promise<{ body: Body; res: ChatResponse }> {
  let body: Body | null = null;
  llmClients.anthropic = () =>
    ({
      messages: {
        create: async (b: Body) => {
          body = JSON.parse(JSON.stringify(b)) as Body;
          return { content: [{ type: 'text', text: 'ok' }], usage, stop_reason: 'end_turn' };
        },
      },
    }) as unknown as Anthropic;
  try {
    const res = await chat({ provider: 'anthropic', model: 'claude-haiku-5-5', ...params });
    return { body: body!, res };
  } finally {
    llmClients.anthropic = original.anthropic;
  }
}

const tool = (name: string) => ({ name, description: name, parameters: { type: 'object', properties: {} } });
const strip = <T>(x: T): T => JSON.parse(JSON.stringify(x).replace(/,?"cache_control":\{[^}]*\}/g, '')) as T;

function breakpoints(body: Body): Array<{ where: string; ttl: string }> {
  const out: Array<{ where: string; ttl: string }> = [];
  for (const t of body.tools ?? []) if (t.cache_control) out.push({ where: `tool:${t.name}`, ttl: t.cache_control.ttl ?? '5m' });
  if (Array.isArray(body.system)) for (const b of body.system) if (b.cache_control) out.push({ where: 'system', ttl: b.cache_control.ttl ?? '5m' });
  body.messages.forEach((m, i) => {
    if (Array.isArray(m.content))
      m.content.forEach((b, j) => {
        if (b.cache_control) out.push({ where: `msg${i}.${j}`, ttl: b.cache_control.ttl ?? '5m' });
      });
  });
  return out;
}

// ── Bloques de ejemplo (los reales, con las funciones reales) ─────────────────

const BASE = 'Eres el asistente de Tienda Luna. Cupón: LUNA4321.\n\n## Variables\n- nombre';
const CAPTURED = buildCapturedValuesBlock({ nombre: 'Ana' }, ['nombre']);
const RAG = '## Knowledge base\nEnvío gratis desde $100.000.';
const REFERRAL = '## Ad referral\nEl cliente llegó por el anuncio de botas.';
const HANDOFF = buildHumanHandoffPromptBlock('Ana');
const OFF_HOURS = '## Business hours\nEl equipo vuelve el lunes a las 9:00.';
const SCHEDULING = "Today's date is 2026-12-10 (Thursday). Always use the current year (2026)…";

// ── 1. Mismo texto, otro orden ────────────────────────────────────────────────

test('el LLM recibe exactamente los mismos bloques que antes: system estable + bloque del turno', () => {
  // Antes (web-76b): todo en el system, en este orden, y las reglas al final.
  const before = withPlatformRules(
    [BASE, CAPTURED, RAG, REFERRAL, HANDOFF, OFF_HOURS, SCHEDULING].join('\n\n')
  );
  // Ahora: estable en el system; lo que cambia, en el bloque del turno.
  const system = buildStableSystem([BASE, REFERRAL, SCHEDULING]);
  const turn = buildTurnContext([CAPTURED, RAG, HANDOFF, OFF_HOURS])!;
  const now = `${system}\n\n${turn}`;
  for (const block of [BASE, CAPTURED, RAG, REFERRAL, HANDOFF, OFF_HOURS, SCHEDULING, PLATFORM_RULES]) {
    assert.ok(before.includes(block), 'el bloque estaba antes');
    assert.equal(now.split(block).length - 1, 1, `una sola vez ahora: ${block.slice(0, 30)}`);
  }
  // Lo único nuevo: el aviso y las marcas del bloque del turno.
  const leftover = [BASE, CAPTURED, RAG, REFERRAL, HANDOFF, OFF_HOURS, SCHEDULING, PLATFORM_RULES].reduce(
    (acc, b) => acc.replace(b, ''),
    now
  );
  assert.equal(
    leftover.replace(TURN_CONTEXT_NOTICE, '').replace(TURN_CONTEXT_OPEN, '').replace(TURN_CONTEXT_CLOSE, '').trim(),
    ''
  );
  // Reglas de la plataforma: al final del system y una sola vez (web-71c).
  assert.ok(system.endsWith(PLATFORM_RULES));
  assert.equal(system.split(PLATFORM_RULES_HEADING).length - 1, 1);
  assert.ok(!turn.includes(PLATFORM_RULES_HEADING));
  // El bloque del turno: aviso de que es interno y no se cita, y las marcas.
  assert.ok(turn.startsWith(TURN_CONTEXT_NOTICE));
  assert.match(TURN_CONTEXT_NOTICE, /not written by the customer/);
  assert.match(TURN_CONTEXT_NOTICE, /never quote it literally/);
  assert.equal(buildTurnContext([null, '', '  ']), undefined);
});

test('worker y vista previa: lo que cambia por mensaje va al bloque del turno, lo estable al system', () => {
  for (const file of ['../workers/message.worker.ts', '../routes/agents.ts']) {
    const src = readFileSync(join(__dirname, file), 'utf8');
    const from = src.search(/const stableBlocks: string\[\] = \[fullSystemPrompt\];/);
    const to = src.indexOf('buildSystemParts({', from);
    assert.ok(from > 0 && to > from, file);
    const code = src.slice(from, to);
    assert.ok(!/fullSystemPrompt\s*\+=/.test(code), `${file}: nada se agrega al system por el final`);
    assert.match(code, /turnBlocks\.push\(\s*buildCapturedValuesBlock\(/, `${file}: valores capturados → turno`);
    assert.match(code, /turnBlocks\.push\(\(await queryKnowledgeBase\(/, `${file}: RAG → turno`);
    assert.match(code, /turnBlocks\.push\(buildHumanHandoffPromptBlock\(/, `${file}: derivación → turno`);
    // web-76d: el anuncio va al bloque por conversación, no al system estable
    assert.ok(!/stableBlocks\.push\((referralContext|previewReferralContext)\)/.test(code), `${file}: anuncio fuera del system estable`);
    // web-96 agregó la nota de la app WhatsApp Business detrás: el anuncio sigue siendo el primer bloque por conversación
    assert.match(src, /conversationBlocks: \[(referralContext|previewReferralContext)(, [^\]\n]+)?\]/, `${file}: anuncio → por conversación`);
    assert.equal(code.match(/stableBlocks\.push\(`Today's date is/g)?.length, 2, `${file}: agenda (día, sin hora) → system`);
    if (file.includes('worker')) assert.match(code, /turnBlocks\.push\(offHoursBlock\)/, 'horario → turno');
    // el bloque del turno va en el mensaje nuevo; las llamadas usan el system estable con caché
    assert.match(src, /content: (userContent|message\.trim\(\)), \.\.\.\(turnContext \? \{ turnContext \} : \{\}\)/);
    assert.equal(src.match(/system: fullSystemPrompt,\s*conversationSystem,\s*cacheSystem: true,/g)?.length, 3, `${file}: 3 llamadas`);
    assert.ok(!src.includes('splitSystemPrompt') && !src.includes('systemSplit'));
    // herramientas en orden: ORDER BY en la consulta y orden por nombre antes del LLM
    assert.match(src, /FROM agent_tools WHERE agent_id = \$1 AND is_enabled = true ORDER BY created_at, id/);
    assert.match(src, /tools: sortedTools\.length > 0 \? sortedTools : undefined/);
  }
});

test('el bloque del turno no se guarda: messages y el historial de la vista previa llevan el texto del cliente', () => {
  const worker = readFileSync(join(__dirname, '../workers/message.worker.ts'), 'utf8');
  // turnContext solo aparece donde se arma y donde se adjunta al mensaje para el LLM
  assert.equal(worker.match(/turnContext/g)?.length, 3);
  assert.match(worker, /saveMessages\(\s*conversationId,\s*userMessageText,/);
  const preview = readFileSync(join(__dirname, '../routes/agents.ts'), 'utf8');
  assert.equal(preview.match(/turnContext/g)?.length, 3);
  assert.match(preview, /\{ role: 'user' as const, content: message\.trim\(\) \},\n\s*\/\/ Same shape as the worker/);
});

// ── 2. Mismo prefijo en mensajes seguidos ─────────────────────────────────────

test('dos y tres mensajes seguidos: mismas herramientas y system, y el historial anterior es prefijo', async () => {
  const tools = sortToolDefinitions([tool('send_media'), tool('capture_variable'), tool('mcp_tienda_buscar')]);
  const system = buildStableSystem([BASE, REFERRAL]);
  const turn = (n: number) => buildTurnContext([buildCapturedValuesBlock({ nombre: `Ana${n}` }, ['nombre']), `RAG ${n}`]);
  const call = (messages: ChatMessage[]) => sendAnthropic({ system, cacheSystem: true, tools, messages });

  const h1: ChatMessage[] = [{ role: 'user', content: 'hola' }];
  const r1 = await call([{ ...h1[0]!, turnContext: turn(1) }]);
  const h2: ChatMessage[] = [...h1, { role: 'assistant', content: 'Hola, ¿qué buscas?' }, { role: 'user', content: 'botas' }];
  const r2 = await call([...h2.slice(0, -1), { ...h2[2]!, turnContext: turn(2) }]);
  const h3: ChatMessage[] = [...h2, { role: 'assistant', content: 'Tenemos botas.' }, { role: 'user', content: 'talla 38' }];
  const r3 = await call([...h3.slice(0, -1), { ...h3[4]!, turnContext: turn(3) }]);

  for (const r of [r2, r3]) {
    assert.deepEqual(r.body.tools, r1.body.tools, 'herramientas idénticas (con su marca)');
    assert.deepEqual(r.body.system, r1.body.system, 'system idéntico (con su marca)');
  }
  // El historial de la llamada 3 empieza exactamente con lo que la llamada 2 marcó como fin del historial
  // (sin el bloque del turno 2): ese tramo se lee del caché.
  const bp2 = breakpoints(r2.body).find((b) => b.where.startsWith('msg') && b.where !== `msg${r2.body.messages.length - 1}.${(r2.body.messages.at(-1)!.content as AnyBlock[]).length - 1}`)!;
  assert.ok(bp2, 'la llamada 2 marca el fin del historial');
  const [mi] = bp2.where.slice(3).split('.').map(Number) as [number];
  assert.deepEqual(strip(r3.body.messages.slice(0, mi + 1)), strip(r2.body.messages.slice(0, mi + 1)));
  // y lo marca en el mismo lugar → la llamada 3 escribe solo lo nuevo
  const bp3 = breakpoints(r3.body).filter((b) => b.where.startsWith('msg'));
  assert.equal(bp3.length, 2);
  // el bloque del turno nunca queda en el historial
  for (const m of r3.body.messages.slice(0, -1)) assert.ok(!JSON.stringify(m).includes(TURN_CONTEXT_OPEN));
  const last = r3.body.messages.at(-1)!.content as AnyBlock[];
  assert.ok(last[0]!.text!.startsWith(TURN_CONTEXT_NOTICE));
  assert.equal(last.at(-1)!.text, 'talla 38');
});

// ── 3. Caché de 1 hora ────────────────────────────────────────────────────────

test('marcas: herramientas y system 1 h, fin del historial y último bloque 5 min; como mucho 4, las de 1 h primero', async () => {
  const { body } = await sendAnthropic({
    system: 'ESTABLE',
    cacheSystem: true,
    tools: [tool('a'), tool('b')],
    messages: [
      { role: 'user', content: 'hola' },
      { role: 'assistant', content: 'buenas' },
      { role: 'user', content: 'quiero botas', turnContext: buildTurnContext(['RAG']) },
      { role: 'assistant', content: '', toolCalls: [{ id: 't1', name: 'a', arguments: {} }] },
      { role: 'user', content: '', toolResults: [{ toolCallId: 't1', content: 'resultado' }] },
    ],
  });
  assert.deepEqual(breakpoints(body), [
    { where: 'tool:b', ttl: '1h' },
    { where: 'system', ttl: '1h' },
    { where: 'msg1.0', ttl: '5m' }, // fin del historial ("buenas")
    { where: 'msg4.0', ttl: '5m' }, // último bloque (tool_result)
  ]);
  assert.deepEqual(body.system, [{ type: 'text', text: 'ESTABLE', cache_control: { type: 'ephemeral', ttl: '1h' } }]);
  // el bloque del turno sigue en su mensaje en las vueltas del bucle (el prefijo no cambia dentro de la respuesta)
  const turnMsg = body.messages[2]!.content as AnyBlock[];
  assert.ok(turnMsg[0]!.text!.includes(TURN_CONTEXT_OPEN));
  assert.equal(turnMsg[1]!.text, 'quiero botas');
});

test('primer mensaje de la conversación (sin historial): 3 marcas; con imagen, la imagen va tras el bloque del turno', async () => {
  const { body } = await sendAnthropic({
    system: 'E',
    cacheSystem: true,
    tools: [tool('a')],
    messages: [
      {
        role: 'user',
        content: [{ type: 'text', text: 'mira' }, { type: 'image', mimeType: 'image/jpeg', data: 'AAAA' }],
        turnContext: 'CTX',
      },
    ],
  });
  assert.equal(breakpoints(body).length, 3);
  const c = body.messages[0]!.content as AnyBlock[];
  assert.deepEqual(c.map((b) => b.type), ['text', 'text', 'image']);
  assert.equal(c[0]!.text, 'CTX');
});

test('historial que termina en un mensaje del cliente (se fusiona): la marca queda antes del bloque del turno', async () => {
  const { body } = await sendAnthropic({
    system: 'E',
    cacheSystem: true,
    messages: [
      { role: 'user', content: 'hola' },
      { role: 'user', content: 'sigo aquí', turnContext: 'CTX' },
    ],
  });
  assert.equal(body.messages.length, 1);
  const c = body.messages[0]!.content as AnyBlock[];
  assert.deepEqual(c.map((b) => [b.text, b.cache_control?.ttl ?? (b.cache_control ? '5m' : null)]), [
    ['hola', '5m'],
    ['CTX', null],
    ['sigo aquí', '5m'],
  ]);
});

test('desglose de escritura en caché (5 min / 1 h) y costo de la llamada', async () => {
  const { res } = await sendAnthropic(
    { system: 'E', cacheSystem: true, messages: [{ role: 'user', content: 'x' }] },
    {
      input_tokens: 300,
      output_tokens: 800,
      cache_read_input_tokens: 20_000,
      cache_creation_input_tokens: 3_000,
      cache_creation: { ephemeral_5m_input_tokens: 1_000, ephemeral_1h_input_tokens: 2_000 },
    }
  );
  assert.equal(res.usage.cacheWriteTokens, 3_000);
  assert.equal(res.usage.cacheWrite5mTokens, 1_000);
  assert.equal(res.usage.cacheWrite1hTokens, 2_000);
  // Haiku 5.5: 300×0,10 + 800×0,50 + 20.000×0,01 + 1.000×0,125 + 2.000×0,20 = 1.155 por millón
  assert.equal(res.usage.costUsd, 0.001155);
});

test('el bucle suma costo y desglose de todas las vueltas y recorta resultados enormes', async () => {
  const seen: ChatMessage[][] = [];
  const u = (cost: number, w5: number, w1: number): ChatResponse['usage'] => ({
    promptTokens: 1, completionTokens: 1, totalTokens: 2, inputTokens: 1, cacheReadTokens: 0,
    cacheWriteTokens: w5 + w1, cacheWrite5mTokens: w5, cacheWrite1hTokens: w1, costUsd: cost,
  });
  const responses: ChatResponse[] = [
    { content: '', toolCalls: [{ id: 'a', name: 'catalogo', arguments: {} }], usage: u(0.001, 100, 2000), finishReason: 'tool_use' },
    { content: 'listo', usage: u(0.0005, 50, 0), finishReason: 'end_turn' },
  ];
  let i = 0;
  const loop = await runToolLoop({
    messages: [{ role: 'user', content: 'hola' }],
    callLLM: async (m) => {
      seen.push(m);
      return responses[i++]!;
    },
    executeTool: async () => 'x'.repeat(30_000),
  });
  assert.equal(loop.usage.costUsd, 0.0015);
  assert.equal(loop.usage.cacheWrite5mTokens, 150);
  assert.equal(loop.usage.cacheWrite1hTokens, 2000);
  const sent = seen[1]!.at(-1)!.toolResults![0]!.content;
  assert.equal(sent.length, 12_000 + '\n[resultado recortado: 30000 caracteres]'.length);
  assert.ok(sent.endsWith('[resultado recortado: 30000 caracteres]'));
  assert.equal(capToolResult('corto'), 'corto');
});

// ── 4. OpenAI y OpenRouter: mismo orden ──────────────────────────────────────

test('OpenAI: system estable primero y el bloque del turno delante del texto del cliente (texto e imagen)', async () => {
  let body: OpenAI.ChatCompletionCreateParamsNonStreaming | null = null;
  llmClients.openai = () =>
    ({
      chat: {
        completions: {
          create: async (b: OpenAI.ChatCompletionCreateParamsNonStreaming) => {
            body = b;
            return { choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 } };
          },
        },
      },
    }) as unknown as OpenAI;
  try {
    const res = await chat({
      provider: 'openai',
      model: 'gpt-4o-mini',
      system: 'ESTABLE',
      cacheSystem: true,
      messages: [
        { role: 'user', content: 'hola' },
        { role: 'assistant', content: 'buenas' },
        { role: 'user', content: 'botas', turnContext: 'CTX' },
      ],
    });
    const msgs = body!.messages;
    assert.deepEqual(msgs.map((m) => m.content), ['ESTABLE', 'hola', 'buenas', 'CTX\n\nbotas']);
    // gpt-4o-mini: 1.000 × 0,15 + 100 × 0,60 por millón
    assert.equal(res.usage.costUsd, 0.00021);
    await chat({
      provider: 'openai',
      model: 'gpt-4o',
      system: 'E',
      messages: [{ role: 'user', content: [{ type: 'image', mimeType: 'image/jpeg', data: 'AA' }], turnContext: 'CTX' }],
    });
    const parts = body!.messages[1]!.content as Array<{ type: string; text?: string }>;
    assert.deepEqual(parts.map((p) => p.type), ['text', 'image_url']);
    assert.equal(parts[0]!.text, 'CTX');
  } finally {
    llmClients.openai = original.openai;
  }
});

test('la corrección de envíos no recibe el bloque del turno (antes tampoco veía el system)', () => {
  const src = readFileSync(join(__dirname, 'shipping-guard.service.ts'), 'utf8');
  assert.match(src, /currentMessages\.map\(\(\{ turnContext: _turn, \.\.\.m \}\) => m\)/);
});

// ── 5. Prefijo estable: herramientas en orden ────────────────────────────────

test('herramientas ordenadas por nombre, de forma determinista, sin tocar sus definiciones', () => {
  const a = [tool('send_media'), tool('mcp_b'), tool('capture_variable'), tool('mcp_a')];
  const sorted = sortToolDefinitions(a);
  assert.deepEqual(sorted.map((t) => t.name), ['capture_variable', 'mcp_a', 'mcp_b', 'send_media']);
  assert.deepEqual(sortToolDefinitions([...a].reverse()), sorted);
  assert.deepEqual(a.map((t) => t.name), ['send_media', 'mcp_b', 'capture_variable', 'mcp_a'], 'no muta');
});

// ── 6. Tope de tokens ────────────────────────────────────────────────────────

test('sobre 90.000 tokens estimados: se quitan los mensajes más viejos; nunca el system ni el último', () => {
  const big = 'x'.repeat(70_000); // ~20.000 tokens
  const history: ChatMessage[] = [];
  for (let i = 0; i < 6; i++) {
    history.push({ role: 'user', content: `${i} ${big}` }, { role: 'assistant', content: `r${i}` });
  }
  const last: ChatMessage = { role: 'user', content: 'último', turnContext: 'CTX' };
  const all = [...history, last];
  assert.ok(estimateInputTokens('S', undefined, all) > INPUT_TOKEN_BUDGET);
  const fit = fitMessagesToBudget('S', undefined, all);
  assert.ok(fit.estimate <= INPUT_TOKEN_BUDGET);
  assert.ok(fit.dropped > 0);
  assert.equal(fit.messages.at(-1), last);
  assert.equal(fit.messages[0]!.role, 'user');
  assert.equal(fit.messages[0]!.content.toString().slice(0, 2), '2 ');
  // por debajo del tope: intacto (mismo arreglo)
  const small = [{ role: 'user' as const, content: 'hola' }];
  assert.equal(fitMessagesToBudget('S', undefined, small).messages, small);
  // una imagen cuenta ~1.500
  assert.equal(
    estimateInputTokens('', undefined, [{ role: 'user', content: [{ type: 'image', mimeType: 'image/jpeg', data: 'A'.repeat(1_000_000) }] }]),
    1_500
  );
});

test('el recorte no deja un tool_result sin su tool_use al principio', () => {
  const big = 'x'.repeat(200_000);
  const msgs: ChatMessage[] = [
    { role: 'user', content: big },
    { role: 'assistant', content: '', toolCalls: [{ id: 't', name: 'a', arguments: {} }] },
    { role: 'user', content: '', toolResults: [{ toolCallId: 't', content: big }] },
    { role: 'assistant', content: 'ok' },
    { role: 'user', content: 'último' },
  ];
  const fit = fitMessagesToBudget('', undefined, msgs);
  assert.deepEqual(fit.messages.map((m) => m.content), ['último']);
});

// ── 7. Imágenes ──────────────────────────────────────────────────────────────

test('imagen para el LLM: máx. 1024 px de lado mayor y JPEG; la original no cambia', async () => {
  const png = await sharp({ create: { width: 3000, height: 1500, channels: 4, background: { r: 200, g: 10, b: 10, alpha: 0.5 } } })
    .png()
    .toBuffer();
  const original64 = png.toString('base64');
  const img = { mimeType: 'image/png', data: original64 };
  const small = await resizeImageForLlm(img);
  assert.equal(small.mimeType, 'image/jpeg');
  const meta = await sharp(Buffer.from(small.data, 'base64')).metadata();
  assert.equal(meta.format, 'jpeg');
  assert.equal(meta.width, 1024);
  assert.equal(meta.height, 512);
  assert.equal(img.data, original64, 'la copia guardada no se toca');
  // una imagen pequeña no se agranda
  const tiny = await sharp({ create: { width: 200, height: 100, channels: 3, background: '#fff' } }).jpeg().toBuffer();
  const t = await sharp(Buffer.from((await resizeImageForLlm({ mimeType: 'image/jpeg', data: tiny.toString('base64') })).data, 'base64')).metadata();
  assert.equal(t.width, 200);
  // algo que no es imagen: se devuelve igual
  assert.deepEqual(await resizeImageForLlm({ mimeType: 'image/png', data: 'bm8gZXMgdW5hIGltYWdlbg==' }), {
    mimeType: 'image/png',
    data: 'bm8gZXMgdW5hIGltYWdlbg==',
  });
});

test('worker: todas las imágenes pasan por resizeImageForLlm antes del LLM (todos los canales)', () => {
  const src = readFileSync(join(__dirname, '../workers/message.worker.ts'), 'utf8');
  assert.match(src, /const small = await resizeImageForLlm\(\{ mimeType: img\.mimeType, data: img\.data \}\);\s*parts\.push\(\{ type: 'image', mimeType: small\.mimeType, data: small\.data \}\);/);
  // lo que se guarda sigue siendo la original
  assert.match(src, /userMsgMeta\['images'\] = imageItems\.map\(\(img\) => \(\{\s*mimeType: img\.mimeType,\s*data: img\.data,/);
});

// ── 8. Catálogos ─────────────────────────────────────────────────────────────

test('catálogo: sin metadatos ni HTML; nombre, precio, stock, variantes, enlace e imágenes intactos', () => {
  const product = {
    id: 7,
    name: 'Bota Luna',
    price: '120000',
    stock_quantity: 4,
    permalink: 'https://tienda.co/bota-luna',
    images: [{ src: 'https://tienda.co/b.jpg' }],
    variations: [{ id: 1, attributes: [{ name: 'Talla', option: '38' }], price: '120000', stock: 2 }],
    description: `<p><strong>Bota</strong> de cuero</p>${'<p>lorem ipsum dolor</p>'.repeat(200)}`,
    short_description: '<p>Cómoda</p>',
    meta_data: [{ key: '_yoast', value: 'x'.repeat(2000) }],
    _links: { self: [{ href: 'https://tienda.co/wp-json/wc/v3/products/7' }] },
  };
  const out = JSON.parse(pruneCatalogResult(JSON.stringify([product]))) as Array<Record<string, unknown>>;
  const p = out[0]!;
  for (const k of ['id', 'name', 'price', 'stock_quantity', 'permalink', 'images', 'variations']) {
    assert.deepEqual(p[k], (product as Record<string, unknown>)[k], k);
  }
  assert.equal(p['meta_data'], undefined);
  assert.equal(p['_links'], undefined);
  assert.equal(p['short_description'], 'Cómoda');
  assert.ok((p['description'] as string).startsWith('Bota de cuero'));
  assert.ok((p['description'] as string).length <= 601);
  // texto que no es JSON: igual
  assert.equal(pruneCatalogResult('No encontré productos'), 'No encontré productos');
  assert.equal(pruneCatalogResult('{roto'), '{roto');
});

// ── 9. Precios y costo ───────────────────────────────────────────────────────

test('tabla de precios: todos los modelos de los agentes tienen precio y fuente', async () => {
  const { LLM_MODELS } = await import('./llm.service');
  for (const provider of Object.values(LLM_MODELS)) {
    for (const model of Object.keys(provider)) {
      assert.ok(LLM_PRICING[model], `precio de ${model}`);
      assert.match(LLM_PRICING[model]!.source, /^https:\/\//);
    }
  }
});

test('Haiku 5.5 por encima de 100.000 tokens de prompt cobra el precio largo en toda la petición', () => {
  const short = estimateLlmCallCostUsd('claude-haiku-5-5', { inputTokens: 1_000, outputTokens: 0, cacheReadTokens: 99_000 });
  const long = estimateLlmCallCostUsd('claude-haiku-5-5', { inputTokens: 1_001, outputTokens: 0, cacheReadTokens: 99_000 });
  assert.equal(short, (1_000 * 0.1 + 99_000 * 0.01) / 1e6);
  assert.equal(long, (1_001 * 0.5 + 99_000 * 0.05) / 1e6);
  // sin desglose, la escritura se cobra como 5 min
  assert.equal(estimateLlmCallCostUsd('claude-sonnet-5', { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 1_000_000 }), 2.5);
  assert.equal(estimateLlmCallCostUsd('modelo-desconocido', { inputTokens: 1, outputTokens: 1 }), null);
});

test('worker y vista previa guardan costUsd y el desglose; tokensUsed no cambia', () => {
  const worker = readFileSync(join(__dirname, '../workers/message.worker.ts'), 'utf8');
  assert.match(worker, /tokensUsed: totalTokensUsed,/);
  for (const k of ['cacheWrite5mTokens', 'cacheWrite1hTokens', 'costUsd']) {
    assert.match(worker, new RegExp(`${k}: llmUsage\\.${k},`));
  }
});

// ── 10. Alerta de costo ──────────────────────────────────────────────────────

function alertDeps(over: Partial<AiCostAlertDeps> & { cost?: number; org?: Awaited<ReturnType<AiCostAlertDeps['loadOrg']>> }) {
  const keys = new Set<string>();
  const sent: string[] = [];
  const notified: string[] = [];
  const deps: AiCostAlertDeps = {
    redis: {
      set: (async (key: string) => {
        if (keys.has(key)) return null;
        keys.add(key);
        return 'OK';
      }) as unknown as AiCostAlertDeps['redis']['set'],
    },
    loadOrg: async () => over.org === undefined ? { name: 'Tienda Luna', plan: 'starter', parent_plan: null, has_byo: false } : over.org,
    monthlyCost: async () => over.cost ?? 0,
    listSuperAdmins: async () => [{ id: 'u1', email: 'admin@example.com', organizationId: 'o-admin' }],
    sendEmail: async (m) => sent.push(m.subject),
    notify: async (_a, title) => notified.push(title),
    ...over,
  };
  return { deps, keys, sent, notified };
}

test('alerta de costo: por encima del 30 % avisa una vez (correo y campana); después, ni de nuevo', async () => {
  assert.equal(AI_COST_ALERT_THRESHOLD_PERCENT, 30);
  const starter = PRICING.starter.monthly; // 29
  const ctx = alertDeps({ cost: starter * 0.31 });
  assert.equal(await checkAiCostAlert('org1', ctx.deps), 'alerted');
  assert.equal(ctx.sent.length, 1);
  assert.equal(ctx.notified.length, 1);
  assert.match(ctx.sent[0]!, /Tienda Luna/);
  // el chequeo está limitado a 1 cada 10 min y la alerta a 1 al día
  assert.equal(await checkAiCostAlert('org1', ctx.deps), 'throttled');
  ctx.keys.delete('ai-cost-alert:checked:org1');
  assert.equal(await checkAiCostAlert('org1', ctx.deps), 'suppressed');
  assert.equal(ctx.sent.length, 1);
});

test('alerta de costo: debajo del umbral, BYO, subcuenta con el plan de la principal y plan sin precio', async () => {
  assert.equal(await checkAiCostAlert('a', alertDeps({ cost: PRICING.starter.monthly * 0.29 }).deps), 'below');
  assert.equal(
    await checkAiCostAlert('b', alertDeps({ cost: 1000, org: { name: 'E', plan: 'enterprise', parent_plan: null, has_byo: true } }).deps),
    'byo'
  );
  // subcuenta: su plan dice 'starter' pero la principal es 'pro' (79): 25 USD = 31,6 % de 79
  const sub = alertDeps({ cost: 25, org: { name: 'Sub', plan: 'starter', parent_plan: 'pro', has_byo: false } });
  assert.equal(await checkAiCostAlert('c', sub.deps), 'alerted');
  assert.match(sub.sent[0]!, /31\.6 %/);
  assert.equal(
    await checkAiCostAlert('d', alertDeps({ cost: 100, org: { name: 'P', plan: 'partner', parent_plan: null, has_byo: false } }).deps),
    'no_price'
  );
  assert.equal(planMonthlyPriceUsd('enterprise'), PRICING.enterprise.monthly);
  assert.equal(aiCostPercent(5.8, 'starter'), 20);
  assert.equal(aiCostPercent(1, 'partner'), null);
});

test('alerta de costo: sin contenido de clientes en el aviso', async () => {
  const ctx = alertDeps({ cost: 100 });
  let body = '';
  ctx.deps.sendEmail = async (m) => {
    body = m.text;
  };
  await checkAiCostAlert('x', ctx.deps);
  assert.doesNotMatch(body, /mensaje|conversaci/i);
  assert.match(body, /US\$100\.00/);
});

// ── 11. Modelo por defecto ───────────────────────────────────────────────────

test('modelo por defecto: migración de agent_templates y asistente/plantilla con Claude Haiku 5.5', () => {
  const mig = join(__dirname, '../db/migrations/104_agent-templates-default-haiku.sql');
  assert.ok(existsSync(mig));
  const sql = readFileSync(mig, 'utf8');
  assert.match(sql, /ALTER COLUMN default_llm_model SET DEFAULT 'claude-haiku-5-5'/);
  assert.match(sql, /ALTER COLUMN default_llm_provider SET DEFAULT 'anthropic'/);
  assert.doesNotMatch(sql.split('-- Down Migration')[0]!, /UPDATE/i, 'no cambia las plantillas existentes');
  const svc = readFileSync(join(__dirname, 'agent.service.ts'), 'utf8');
  assert.match(svc, /template\.default_llm_model \?\? 'claude-haiku-5-5'/);
  const wizard = readFileSync(join(__dirname, '../../../web/components/app/AgentWizard/AgentWizardScreen.tsx'), 'utf8');
  assert.match(wizard, /llmModel: DEFAULT_AGENT_MODEL/);
  // las tareas internas siguen con gpt-4o-mini
  assert.match(readFileSync(join(__dirname, 'ai-scoring.service.ts'), 'utf8'), /gpt-4o-mini/);
});
