import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  activeChannels,
  agentFiltersQuery,
  agentState,
  filterAgents,
  initialsOf,
  planQuota,
  readAgentFilters,
  type AgentListItem,
} from './agentsFormat';

const agent = (over: Partial<AgentListItem>): AgentListItem => ({
  id: 'a',
  name: 'Ventas',
  description: null,
  status: 'active',
  channels: [],
  inboxPausedAt: null,
  updatedAt: '2026-12-01T10:00:00Z',
  ...over,
});

test('agentState: publicado, pausado en la Bandeja y borrador', () => {
  assert.equal(agentState(agent({})), 'published');
  assert.equal(agentState(agent({ inboxPausedAt: '2026-12-01T09:00:00Z' })), 'paused');
  assert.equal(agentState(agent({ status: 'draft' })), 'draft');
  assert.equal(agentState(agent({ status: 'paused' })), 'draft'); // como Informes: sin publicar
});

test('filtros en la URL: ida y vuelta, valores desconocidos se ignoran', () => {
  const f = readAgentFilters(new URLSearchParams('q=flor&status=paused&channel=facebook'));
  assert.deepEqual(f, { q: 'flor', status: 'paused', channel: 'facebook' });
  assert.equal(agentFiltersQuery(f), 'q=flor&status=paused&channel=facebook');
  assert.deepEqual(readAgentFilters(new URLSearchParams('status=x&channel=sms')), { q: '', status: null, channel: null });
  assert.equal(agentFiltersQuery({ q: '  ', status: null, channel: null }), '');
});

test('filterAgents: nombre o descripción sin acentos, estado y canal', () => {
  const list = [
    agent({ id: '1', name: 'Ventas Floristería', channels: ['web', 'whatsapp'] }),
    agent({ id: '2', name: 'Soporte', description: 'Envíos y reclamos', channels: ['email'], inboxPausedAt: 'x' }),
    agent({ id: '3', name: 'Navidad', status: 'draft' }),
  ];
  const ids = (q: string, status: 'published' | 'paused' | 'draft' | null = null, channel: 'web' | 'email' | null = null) =>
    filterAgents(list, { q, status, channel }).map((a) => a.id);
  assert.deepEqual(ids('floristeria'), ['1']);
  assert.deepEqual(ids('ENVIOS'), ['2']);
  assert.deepEqual(ids('', 'draft'), ['3']);
  assert.deepEqual(ids('', null, 'web'), ['1']);
  assert.deepEqual(ids('', 'published', 'email'), []);
});

test('activeChannels: solo los seis, sin repetidos, en orden', () => {
  assert.deepEqual(activeChannels(['email', 'whatsapp', 'sms', 'whatsapp', 'web']), ['web', 'whatsapp', 'email']);
});

test('planQuota: con límite, al límite e ilimitado', () => {
  assert.deepEqual(planQuota(4, 10), { used: 4, limit: 10, left: 6, full: false, percent: 40 });
  assert.equal(planQuota(10, 10).full, true);
  assert.equal(planQuota(12, 10).left, 0);
  assert.deepEqual(planQuota(4, Infinity), { used: 4, limit: null, left: null, full: false, percent: 0 });
});

test('initialsOf', () => {
  assert.equal(initialsOf('Ventas Floristería'), 'VF');
  assert.equal(initialsOf('soporte'), 'SO');
});
