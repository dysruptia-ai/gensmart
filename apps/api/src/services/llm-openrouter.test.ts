/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-70: OpenRouter pide `provider: { data_collection: 'deny' }`; OpenAI y Anthropic no lo reciben.
 * Con clientes simulados: no llama a ningún modelo.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type OpenAI from 'openai';
import type Anthropic from '@anthropic-ai/sdk';
import { chat, llmClients, OPENROUTER_PROVIDER_PREFS } from './llm.service';

const completion = {
  choices: [{ message: { content: 'ok', tool_calls: undefined }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
};

function fakeOpenAI(calls: Record<string, unknown>[], fail?: Error): OpenAI {
  const create = async (body: Record<string, unknown>) => {
    calls.push(body);
    if (fail) throw fail;
    return completion;
  };
  return { chat: { completions: { create } } } as unknown as OpenAI;
}

const original = { ...llmClients };
const params = { model: 'm', messages: [{ role: 'user' as const, content: 'hola' }] };

test('OpenRouter manda provider.data_collection = deny', async () => {
  const calls: Record<string, unknown>[] = [];
  llmClients.openrouter = () => fakeOpenAI(calls);
  try {
    const r = await chat({ ...params, provider: 'openrouter' });
    assert.equal(r.content, 'ok');
    assert.deepEqual(calls[0]!['provider'], { data_collection: 'deny' });
    assert.deepEqual(OPENROUTER_PROVIDER_PREFS, { data_collection: 'deny' });
  } finally {
    llmClients.openrouter = original.openrouter;
  }
});

test('OpenAI no recibe provider', async () => {
  const calls: Record<string, unknown>[] = [];
  llmClients.openai = () => fakeOpenAI(calls);
  try {
    await chat({ ...params, provider: 'openai' });
    assert.equal('provider' in calls[0]!, false);
  } finally {
    llmClients.openai = original.openai;
  }
});

test('Anthropic no recibe provider', async () => {
  const calls: Record<string, unknown>[] = [];
  llmClients.anthropic = () =>
    ({
      messages: {
        create: async (body: Record<string, unknown>) => {
          calls.push(body);
          return { content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn' };
        },
      },
    }) as unknown as Anthropic;
  try {
    await chat({ ...params, provider: 'anthropic' });
    assert.equal('provider' in calls[0]!, false);
  } finally {
    llmClients.anthropic = original.anthropic;
  }
});

test('OpenRouter sin proveedor que cumpla: el error sigue igual y el log no lleva la conversación', async () => {
  const calls: Record<string, unknown>[] = [];
  const err = Object.assign(new Error('404 No endpoints found matching your data policy'), { status: 404 });
  llmClients.openrouter = () => fakeOpenAI(calls, err);
  const logged: string[] = [];
  const origError = console.error;
  console.error = (...a: unknown[]) => void logged.push(a.map(String).join(' '));
  try {
    await assert.rejects(chat({ ...params, model: 'vendor/model-x', provider: 'openrouter' }), err);
    assert.equal(logged.length, 1);
    assert.match(logged[0]!, /vendor\/model-x/);
    assert.match(logged[0]!, /data_collection=deny/);
    assert.doesNotMatch(logged[0]!, /hola/);
  } finally {
    console.error = origError;
    llmClients.openrouter = original.openrouter;
  }
});
