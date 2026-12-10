/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-76b: caché de prompts de Anthropic, uso por vuelta, Haiku 5.5 / visión de Haiku, varias
 * send_media en una vuelta y alerta de saldo agotado. Con clientes simulados: no llama a ningún modelo.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import { PLAN_LIMITS } from '@gensmart/shared';
import {
  chat,
  llmClients,
  splitSystemPrompt,
  supportsVision,
  LLM_MODELS,
  type ChatMessage,
  type ChatParams,
  type ChatResponse,
} from './llm.service';
import { runToolLoop } from './tool-loop.service';
import { sendMediaToolDef } from './send-media.service';
import {
  reportLlmProviderFailure,
  classifyProviderFailure,
  type ProviderAlertDeps,
  type SuperAdmin,
} from './llm-provider-alert.service';

type AnyBlock = { type: string; text?: string; cache_control?: unknown };
type Body = {
  model: string;
  system?: string | AnyBlock[];
  tools?: Array<{ name: string; cache_control?: unknown }>;
  messages: Array<{ role: string; content: string | AnyBlock[] }>;
  temperature?: number;
};

const original = { ...llmClients };

async function sendAnthropic(
  params: Partial<ChatParams> & { messages: ChatMessage[] },
  usage: Record<string, number> = { input_tokens: 10, output_tokens: 5 }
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
    const res = await chat({ provider: 'anthropic', model: 'claude-sonnet-5', ...params });
    return { body: body!, res };
  } finally {
    llmClients.anthropic = original.anthropic;
  }
}

function countBreakpoints(body: Body): number {
  let n = 0;
  for (const t of body.tools ?? []) if (t.cache_control) n++;
  if (Array.isArray(body.system)) for (const b of body.system) if (b.cache_control) n++;
  for (const m of body.messages) if (Array.isArray(m.content)) for (const b of m.content) if (b.cache_control) n++;
  return n;
}

const tool = (name: string) => ({ name, description: name, parameters: { type: 'object', properties: {} } });

// ── 1. Caché ────────────────────────────────────────────────────────────────

test('cache_control en la última herramienta, el system estable y el último mensaje; el variable sin caché', async () => {
  const { body } = await sendAnthropic({
    system: 'ESTABLE\n\nVARIABLE',
    systemStatic: 'ESTABLE',
    systemDynamic: 'VARIABLE',
    tools: [tool('a'), tool('b'), tool('c')],
    messages: [
      { role: 'user', content: 'hola' },
      { role: 'assistant', content: 'buenas' },
      { role: 'user', content: 'quiero fotos' },
    ],
  });
  assert.deepEqual(body.tools!.map((t) => !!t.cache_control), [false, false, true]);
  assert.deepEqual(body.system, [
    { type: 'text', text: 'ESTABLE', cache_control: { type: 'ephemeral' } },
    { type: 'text', text: 'VARIABLE' },
  ]);
  const last = body.messages[body.messages.length - 1]!;
  assert.deepEqual(last.content, [{ type: 'text', text: 'quiero fotos', cache_control: { type: 'ephemeral' } }]);
  // los mensajes anteriores no llevan caché
  assert.equal(body.messages[0]!.content, 'hola');
  assert.equal(countBreakpoints(body), 3);
  assert.ok(countBreakpoints(body) <= 4);
});

test('sin herramientas ni parte variable: un solo bloque de system con caché y el último mensaje', async () => {
  const { body } = await sendAnthropic({
    system: 'SOLO ESTABLE',
    systemStatic: 'SOLO ESTABLE',
    systemDynamic: '',
    messages: [{ role: 'user', content: 'hola' }],
  });
  assert.equal(body.tools, undefined);
  assert.deepEqual(body.system, [{ type: 'text', text: 'SOLO ESTABLE', cache_control: { type: 'ephemeral' } }]);
  assert.equal(countBreakpoints(body), 2);
});

test('quien solo pasa `system` (sin partes) lo sigue mandando como string', async () => {
  const { body } = await sendAnthropic({ system: 'meta prompt', messages: [{ role: 'user', content: 'x' }] });
  assert.equal(body.system, 'meta prompt');
});

test('imágenes y tool_result se conservan; el caché va en el último bloque del último mensaje', async () => {
  const { body } = await sendAnthropic({
    systemStatic: 'E',
    system: 'E',
    tools: [tool('send_media')],
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'mira' }, { type: 'image', mimeType: 'image/png', data: 'AAAA' }] },
      { role: 'assistant', content: '', toolCalls: [{ id: 't1', name: 'send_media', arguments: {} }] },
      { role: 'user', content: '', toolResults: [{ toolCallId: 't1', content: 'sent' }] },
    ],
  });
  const first = body.messages[0]!.content as AnyBlock[];
  assert.deepEqual(first.map((b) => b.type), ['text', 'image']);
  assert.ok(first.every((b) => !b.cache_control));
  const last = body.messages[2]!.content as Array<AnyBlock & { tool_use_id?: string }>;
  assert.equal(last.length, 1);
  assert.equal(last[0]!.type, 'tool_result');
  assert.equal(last[0]!.tool_use_id, 't1');
  assert.deepEqual(last[0]!.cache_control, { type: 'ephemeral' });
  assert.ok(countBreakpoints(body) <= 4);
});

test('web-71 sigue: bloques vacíos fuera aunque el último lleve caché', async () => {
  const { body } = await sendAnthropic({
    messages: [
      { role: 'user', content: 'hola' },
      { role: 'assistant', content: '  ' },
      { role: 'user', content: '' },
    ],
  });
  assert.equal(body.messages.length, 1);
  assert.deepEqual(body.messages[0]!.content, [{ type: 'text', text: 'hola', cache_control: { type: 'ephemeral' } }]);
});

test('uso: promptTokens/totalTokens cuentan el prompt completo; cacheRead/Write aparte', async () => {
  const { res } = await sendAnthropic(
    { messages: [{ role: 'user', content: 'x' }] },
    { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 9000, cache_creation_input_tokens: 400 }
  );
  assert.equal(res.usage.promptTokens, 9500);
  assert.equal(res.usage.totalTokens, 9550);
  assert.equal(res.usage.inputTokens, 100);
  assert.equal(res.usage.cacheReadTokens, 9000);
  assert.equal(res.usage.cacheWriteTokens, 400);
});

test('el bucle suma inputTokens, outputTokens, cacheRead y cacheWrite de todas las vueltas', async () => {
  const u = (i: number, o: number, r: number, w: number): ChatResponse['usage'] => ({
    promptTokens: i + r + w,
    completionTokens: o,
    totalTokens: i + r + w + o,
    inputTokens: i,
    cacheReadTokens: r,
    cacheWriteTokens: w,
  });
  const responses: ChatResponse[] = [
    { content: '', toolCalls: [{ id: 'a', name: 'x', arguments: {} }], usage: u(50, 10, 0, 8000), finishReason: 'tool_use' },
    { content: '', toolCalls: [{ id: 'b', name: 'x', arguments: {} }], usage: u(40, 10, 8000, 60), finishReason: 'tool_use' },
    { content: 'listo', usage: u(30, 20, 8060, 50), finishReason: 'end_turn' },
  ];
  let i = 0;
  const loop = await runToolLoop({
    messages: [{ role: 'user', content: 'hola' }],
    callLLM: async () => responses[i++]!,
    executeTool: async () => 'ok',
  });
  assert.deepEqual(loop.usage, { inputTokens: 120, outputTokens: 40, cacheReadTokens: 16060, cacheWriteTokens: 8110 });
  assert.equal(loop.totalTokens, 8060 + 8110 + 8160);
});

// ── Worker y vista previa: mismo texto, partido en estable + variable ─────────

test('splitSystemPrompt: estable + variable contienen exactamente el texto de antes', () => {
  const stable = 'PROMPT DEL AGENTE\n\nINSTRUCCIONES DE CAPTURA';
  const full = `${stable}\n\nVALORES\n\nRAG\n\n## Platform rules (always apply)\n- x`;
  const s = splitSystemPrompt(full, stable);
  assert.equal(s.systemStatic, stable);
  assert.equal(`${s.systemStatic}\n\n${s.systemDynamic}`, full);
  // si el texto no empieza por la parte estable, no se parte (system completo, como antes)
  assert.deepEqual(splitSystemPrompt('otra cosa', stable), {});
});

test('worker y vista previa: la parte estable se toma justo tras las instrucciones de captura y se pasa a chat()', () => {
  for (const file of ['../workers/message.worker.ts', '../routes/agents.ts']) {
    const src = readFileSync(join(__dirname, file), 'utf8');
    const iVarInstr = src.indexOf("variableInstructions;");
    const iStatic = src.indexOf('const systemStaticPart = fullSystemPrompt;');
    const iCaptured = src.indexOf('buildCapturedValuesBlock(', iVarInstr);
    assert.ok(iVarInstr > 0 && iStatic > iVarInstr && iStatic < iCaptured, `${file}: orden estable → variable`);
    // después de systemStaticPart solo se AGREGA al final (nunca se reasigna con otra cosa delante)
    const after = src.slice(iStatic, src.indexOf('const systemSplit'));
    const reassign = after.match(/fullSystemPrompt = (?!withPlatformRules\(fullSystemPrompt\))/g);
    assert.equal(reassign, null, `${file}: fullSystemPrompt solo crece por el final`);
    const calls = src.match(/system: fullSystemPrompt,\s*\.\.\.systemSplit,/g) ?? [];
    assert.equal(calls.length, 3, `${file}: las 3 llamadas a chat() con el system partido`);
  }
});

// ── 2. Haiku 5.5 y visión ─────────────────────────────────────────────────────

test('Haiku 5.5 en todos los planes y en LLM_MODELS', () => {
  for (const plan of ['solo', 'starter', 'pro', 'enterprise'] as const) {
    assert.ok((PLAN_LIMITS[plan].allowedModels as readonly string[]).includes('claude-haiku-5-5'), plan);
  }
  assert.deepEqual([...LLM_MODELS.anthropic['claude-haiku-5-5'].plans], ['solo', 'starter', 'pro', 'enterprise']);
});

test('Haiku 4.5 y 5.5 ven imágenes; Haiku 5.5 va sin temperature', async () => {
  assert.equal(supportsVision('anthropic', 'claude-haiku-4-5-20251001'), true);
  assert.equal(supportsVision('anthropic', 'claude-haiku-5-5'), true);
  const img: ChatMessage = { role: 'user', content: [{ type: 'image', mimeType: 'image/jpeg', data: 'BBBB' }] };
  const h45 = await sendAnthropic({ model: 'claude-haiku-4-5-20251001', messages: [img], temperature: 0.3 });
  assert.equal((h45.body.messages[0]!.content as AnyBlock[])[0]!.type, 'image');
  assert.equal(h45.body.temperature, 0.3);
  const h55 = await sendAnthropic({ model: 'claude-haiku-5-5', messages: [img], temperature: 0.3 });
  assert.equal(h55.body.temperature, undefined);
});

// ── 3. Varias send_media en una vuelta ───────────────────────────────────────

test('dos send_media en una respuesta = una vuelta, en ese orden', async () => {
  const sent: string[] = [];
  let calls = 0;
  const loop = await runToolLoop({
    messages: [{ role: 'user', content: 'muéstrame los dos' }],
    callLLM: async () => {
      calls++;
      if (calls === 1) {
        return {
          content: '',
          toolCalls: [
            { id: 'm1', name: 'send_media', arguments: { url: 'https://x/1.jpg' } },
            { id: 'm2', name: 'send_media', arguments: { url: 'https://x/2.jpg' } },
          ],
          usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
          finishReason: 'tool_use',
        };
      }
      return { content: '¿Cuál te gusta?', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }, finishReason: 'end_turn' };
    },
    executeTool: async (tc) => {
      sent.push(String(tc.arguments['url']));
      return 'sent';
    },
  });
  assert.equal(loop.trace.length, 1);
  assert.equal(calls, 2); // una vuelta con herramientas + la respuesta final
  assert.deepEqual(sent, ['https://x/1.jpg', 'https://x/2.jpg']);
});

test('la descripción de send_media pide varias llamadas en la misma respuesta', () => {
  assert.match(sendMediaToolDef.description, /MISMA respuesta \(en paralelo\), no una por turno\./);
  assert.match(sendMediaToolDef.description, /^Send a media file \(image, video, or document\)/);
});

// ── 4. Alerta de saldo / clave ────────────────────────────────────────────────

function fakeDeps() {
  const store = new Map<string, string>();
  const emails: Array<{ to: string; subject: string; text: string }> = [];
  const notes: string[] = [];
  const admins: SuperAdmin[] = [{ id: 'u1', email: 'root@example.test', organizationId: 'o1' }];
  const deps: ProviderAlertDeps = {
    redis: {
      set: (async (key: string, value: string, ...args: unknown[]) => {
        if (args.includes('NX') && store.has(key)) return null;
        store.set(key, value);
        return 'OK';
      }) as unknown as ProviderAlertDeps['redis']['set'],
      incr: (async (key: string) => {
        const n = Number(store.get(key) ?? '0') + 1;
        store.set(key, String(n));
        return n;
      }) as unknown as ProviderAlertDeps['redis']['incr'],
      expire: (async () => 1) as unknown as ProviderAlertDeps['redis']['expire'],
      get: (async (key: string) => store.get(key) ?? null) as unknown as ProviderAlertDeps['redis']['get'],
      del: (async (...keys: string[]) => {
        keys.forEach((k) => store.delete(k));
        return keys.length;
      }) as unknown as ProviderAlertDeps['redis']['del'],
    },
    listSuperAdmins: async () => admins,
    sendEmail: async (m) => {
      emails.push(m);
    },
    notify: async (_a, title) => {
      notes.push(title);
    },
    now: () => new Date('2026-12-10T15:00:00Z'),
  };
  return { deps, store, emails, notes };
}

const creditErr = Object.assign(
  new Error('400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."},"request_id":"req_123"}'),
  { status: 400 }
);

test('clasifica saldo agotado y clave inválida; lo demás no alerta', () => {
  assert.equal(classifyProviderFailure(creditErr), 'no_credit');
  assert.equal(classifyProviderFailure(Object.assign(new Error('429 You exceeded your current quota'), { status: 429, code: 'insufficient_quota' })), 'no_credit');
  assert.equal(classifyProviderFailure(Object.assign(new Error('401 invalid x-api-key'), { status: 401 })), 'invalid_key');
  assert.equal(classifyProviderFailure(Object.assign(new Error('529 overloaded'), { status: 529 })), null);
});

test('saldo agotado → una alerta; otra falla en 30 min → ninguna; BYO → ninguna', async () => {
  const { deps, emails, notes, store } = fakeDeps();
  assert.equal(await reportLlmProviderFailure({ provider: 'anthropic', err: creditErr, byoKey: false }, deps), 'alerted');
  assert.equal(emails.length, 1);
  assert.equal(notes.length, 1);
  assert.equal(
    emails[0]!.text.split('\n')[0],
    'La API de Anthropic rechazó las respuestas de los agentes: saldo agotado. Los agentes con modelos de Anthropic no están respondiendo.'
  );
  assert.match(emails[0]!.text, /Fallas desde la primera .*: 1\./);
  // sin request_id ni claves en el asunto ni en el cuerpo
  assert.doesNotMatch(emails[0]!.subject + emails[0]!.text, /req_|sk-|request_id/);

  assert.equal(await reportLlmProviderFailure({ provider: 'anthropic', err: creditErr, byoKey: false }, deps), 'suppressed');
  assert.equal(emails.length, 1);
  assert.equal(store.get('llm-alert:count:anthropic'), '1'); // se siguen contando para la próxima alerta

  // otro proveedor tiene su propio candado
  const quota = Object.assign(new Error('insufficient_quota'), { status: 429, code: 'insufficient_quota' });
  assert.equal(await reportLlmProviderFailure({ provider: 'openai', err: quota, byoKey: false }, deps), 'alerted');

  const byo = fakeDeps();
  assert.equal(await reportLlmProviderFailure({ provider: 'anthropic', err: creditErr, byoKey: true }, byo.deps), 'byo');
  assert.equal(byo.emails.length, 0);
});
