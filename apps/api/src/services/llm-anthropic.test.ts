/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-71: Anthropic rechaza bloques de texto vacíos ("text content blocks must be non-empty").
 * chatAnthropic descarta el texto vacío (o solo espacios) y los mensajes que quedan sin bloques, y
 * después une los del mismo rol. Nunca toca tool_use, tool_result ni imágenes.
 * Con un cliente simulado que valida como la API: no llama a ningún modelo.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { chat, llmClients, type ChatMessage } from './llm.service';

type Block = { type: string; text?: string; id?: string; tool_use_id?: string };
type Sent = { role: string; content: string | Block[] };

/** Lo que la API de Anthropic rechaza (solo lo que importa aquí). */
function apiProblems(messages: Sent[]): string[] {
  const problems: string[] = [];
  messages.forEach((m, i) => {
    if (i > 0 && messages[i - 1]!.role === m.role) problems.push(`messages.${i}: roles must alternate`);
    if (typeof m.content === 'string') {
      if (!m.content.trim()) problems.push(`messages.${i}: content must be non-empty`);
      return;
    }
    if (m.content.length === 0) problems.push(`messages.${i}: content must be non-empty`);
    m.content.forEach((b, j) => {
      if (b.type === 'text' && !(b.text ?? '').trim()) problems.push(`messages.${i}.content.${j}: text content blocks must be non-empty`);
    });
  });
  // cada tool_use va seguido, en el mensaje siguiente, de su tool_result
  messages.forEach((m, i) => {
    if (typeof m.content === 'string') return;
    for (const b of m.content) {
      if (b.type !== 'tool_use') continue;
      const next = messages[i + 1];
      const ok = !!next && typeof next.content !== 'string' && next.content.some((n) => n.type === 'tool_result' && n.tool_use_id === b.id);
      if (!ok) problems.push(`messages.${i}: tool_use ${b.id} without tool_result`);
    }
  });
  return problems;
}

const original = { ...llmClients };

async function send(messages: ChatMessage[]): Promise<Sent[]> {
  const calls: Sent[][] = [];
  llmClients.anthropic = () =>
    ({
      messages: {
        create: async (body: { messages: Sent[] }) => {
          calls.push(JSON.parse(JSON.stringify(body.messages)) as Sent[]);
          return { content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn' };
        },
      },
    }) as unknown as Anthropic;
  try {
    await chat({ provider: 'anthropic', model: 'claude-haiku-4-5-20251001', messages });
  } finally {
    llmClients.anthropic = original.anthropic;
  }
  // web-76b: el último bloque lleva cache_control (se prueba en web76b.test.ts); aquí se comparan las
  // formas de web-71 sin él, y un mensaje que era string y quedó como un solo bloque de texto vuelve a string.
  return calls[0]!.map((m, i, all) => {
    if (i !== all.length - 1 || typeof m.content === 'string') return m;
    const blocks = m.content.map((b) => {
      const { cache_control: _cc, ...rest } = b as Block & { cache_control?: unknown };
      return rest as Block;
    });
    return { ...m, content: blocks };
  });
}

test('vacío entre dos mensajes del usuario', async () => {
  const sent = await send([
    { role: 'user', content: 'hola' },
    { role: 'user', content: '' },
    { role: 'user', content: '  quiero una cita  ' },
  ]);
  assert.deepEqual(apiProblems(sent), []);
  assert.deepEqual(sent, [
    { role: 'user', content: [{ type: 'text', text: 'hola' }, { type: 'text', text: '  quiero una cita  ' }] },
  ]);
});

test('vacío del asistente', async () => {
  const sent = await send([
    { role: 'user', content: 'hola' },
    { role: 'assistant', content: '' },
    { role: 'user', content: '¿sigues ahí?' },
    { role: 'assistant', content: '   \n' },
    { role: 'assistant', content: 'sí' },
    { role: 'user', content: 'gracias' },
  ]);
  assert.deepEqual(apiProblems(sent), []);
  assert.deepEqual(
    sent.map((m) => m.role),
    ['user', 'assistant', 'user']
  );
  assert.deepEqual(sent[0]!.content, [{ type: 'text', text: 'hola' }, { type: 'text', text: '¿sigues ahí?' }]);
  assert.deepEqual(sent[1]!.content, 'sí');
});

test('historial con herramientas: nunca se separan tool_use y tool_result', async () => {
  const sent = await send([
    { role: 'user', content: 'agenda mañana' },
    { role: 'assistant', content: '', toolCalls: [{ id: 't1', name: 'check_availability', arguments: { date: '2026-12-09' } }] },
    { role: 'user', content: '', toolResults: [{ toolCallId: 't1', content: '' }] },
    { role: 'assistant', content: '' },
    { role: 'assistant', content: 'Hay cupo a las 10.' },
    { role: 'user', content: '' },
    { role: 'user', content: 'perfecto' },
  ]);
  assert.deepEqual(apiProblems(sent), []);
  const flat = sent.flatMap((m) => (typeof m.content === 'string' ? [] : m.content));
  assert.equal(flat.filter((b) => b.type === 'tool_use').length, 1);
  assert.equal(flat.filter((b) => b.type === 'tool_result').length, 1); // aunque su contenido sea ''
  assert.deepEqual(
    sent.map((m) => m.role),
    ['user', 'assistant', 'user', 'assistant', 'user']
  );
});

test('imagen sin texto: la imagen se conserva', async () => {
  const sent = await send([
    { role: 'user', content: [{ type: 'text', text: '' }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }] },
    { role: 'assistant', content: 'Veo una factura.' },
    { role: 'user', content: [{ type: 'image', data: 'BBBB', mimeType: 'image/jpeg' }] },
  ]);
  assert.deepEqual(apiProblems(sent), []);
  assert.deepEqual(
    (sent[0]!.content as Block[]).map((b) => b.type),
    ['image']
  );
  assert.deepEqual(
    (sent[2]!.content as Block[]).map((b) => b.type),
    ['image']
  );
});

test('sin ningún mensaje de usuario: error claro, sin contenido de la conversación', async () => {
  let called = false;
  llmClients.anthropic = () =>
    ({
      messages: {
        create: async () => {
          called = true;
          return {};
        },
      },
    }) as unknown as Anthropic;
  try {
    await assert.rejects(
      chat({
        provider: 'anthropic',
        model: 'claude-haiku-4-5-20251001',
        messages: [
          { role: 'user', content: ' ' },
          { role: 'assistant', content: 'secreto del asistente' },
        ],
      }),
      (err: Error) => {
        assert.match(err.message, /no user message/i);
        assert.doesNotMatch(err.message, /secreto/);
        return true;
      }
    );
    assert.equal(called, false);
  } finally {
    llmClients.anthropic = original.anthropic;
  }
});
