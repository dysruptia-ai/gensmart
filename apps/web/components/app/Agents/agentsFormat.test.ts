import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  activeChannels,
  deleteImpactLines,
  agentFiltersQuery,
  agentState,
  filterAgents,
  initialsOf,
  planQuota,
  readAgentFilters,
  type AgentDeleteImpact,
  type AgentListItem,
} from './agentsFormat';
import { translate } from '../../../lib/translate';
import esDict from '../../../i18n/app/es.json';
import enDict from '../../../i18n/app/en.json';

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

// ── web-59: lo que dice el diálogo de borrar agente ──

const tr = (lang: 'es' | 'en') => (key: string, values?: Record<string, string | number>) =>
  translate(
    { current: (lang === 'es' ? esDict : enDict) as Record<string, unknown>, fallback: enDict as Record<string, unknown> },
    lang,
    key,
    values
  );
const impact = (over: Partial<AgentDeleteImpact>): AgentDeleteImpact => ({ deletedCalendars: [], keptCalendars: [], conversations: 0, ...over });

test('deleteImpactLines: sin nada, ninguna línea', () => {
  assert.deepEqual(deleteImpactLines(impact({}), tr('es')), []);
});

test('deleteImpactLines: lo que se borra y lo que se queda (ES y EN)', () => {
  const i = impact({
    deletedCalendars: [{ id: 'c1', name: 'Mío', appointments: 4 }],
    keptCalendars: [{ id: 'c2', name: 'Consultas', usedBy: [{ id: 'a2', name: 'Asistente 2' }] }],
    conversations: 12,
  });
  assert.deepEqual(deleteImpactLines(i, tr('es')), [
    'Se borran 1 calendario (4 citas) y 12 conversaciones.',
    '«Consultas» se queda porque lo usa «Asistente 2».',
  ]);
  assert.deepEqual(deleteImpactLines(i, tr('en')), [
    'This deletes 1 calendar (4 appointments) and 12 conversations.',
    '“Consultas” stays because “Asistente 2” uses it.',
  ]);
});

test('deleteImpactLines: singular y calendarios sin citas', () => {
  assert.deepEqual(deleteImpactLines(impact({ conversations: 1 }), tr('es')), ['Se borra 1 conversación.']);
  assert.deepEqual(deleteImpactLines(impact({ deletedCalendars: [{ id: 'c', name: 'X', appointments: 0 }] }), tr('es')), ['Se borra 1 calendario.']);
  assert.deepEqual(
    deleteImpactLines(
      impact({ deletedCalendars: [{ id: 'a', name: 'A', appointments: 1 }, { id: 'b', name: 'B', appointments: 0 }] }),
      tr('es')
    ),
    ['Se borran 2 calendarios (1 cita).']
  );
});
