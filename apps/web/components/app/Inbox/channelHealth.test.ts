import { test } from 'node:test';
import assert from 'node:assert/strict';
import { channelChipState } from './channelHealth';
import type { ChannelIssue } from './types';

const issue = (agentId: string, channel: string, kind: ChannelIssue['kind'] = 'disconnected'): ChannelIssue => ({
  agentId,
  agentName: agentId,
  channel,
  kind,
});

test('web-71: sin fallas, el chip normal', () => {
  assert.deepEqual(channelChipState({ channelIssues: [issue('a', 'whatsapp', 'expiring')], channelAgents: [] }, 'whatsapp'), { kind: 'ok' });
  assert.deepEqual(channelChipState(null, 'whatsapp'), { kind: 'ok' });
});

test('web-71: falla un agente y otros están sanos → parcial', () => {
  const counts = { channelIssues: [issue('a', 'whatsapp'), issue('b', 'telegram')], channelAgents: [{ channel: 'whatsapp', agents: 3 }, { channel: 'telegram', agents: 1 }] };
  assert.deepEqual(channelChipState(counts, 'whatsapp'), { kind: 'partial', failing: 1, total: 3 });
  assert.deepEqual(channelChipState(counts, 'telegram'), { kind: 'offline' });
});

test('web-71: fallan todos → sin conexión', () => {
  const counts = { channelIssues: [issue('a', 'whatsapp'), issue('b', 'whatsapp')], channelAgents: [{ channel: 'whatsapp', agents: 2 }] };
  assert.deepEqual(channelChipState(counts, 'whatsapp'), { kind: 'offline' });
});

test('web-71: sin channelAgents (API anterior) → como antes', () => {
  assert.deepEqual(channelChipState({ channelIssues: [issue('a', 'whatsapp')] }, 'whatsapp'), { kind: 'offline' });
  // canal sin dato en channelAgents: tampoco se adivina
  assert.deepEqual(channelChipState({ channelIssues: [issue('a', 'whatsapp')], channelAgents: [] }, 'whatsapp'), { kind: 'offline' });
});
