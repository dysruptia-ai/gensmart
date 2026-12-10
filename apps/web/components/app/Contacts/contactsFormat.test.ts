import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  contactFiltersQuery,
  contactLimitNotice,
  contactsApiQuery,
  exportBody,
  hasActiveFilters,
  humanizeVariableKey,
  knownVariableField,
  pageRange,
  parseScoreRange,
  readContactFilters,
} from './contactsFormat';

test('readContactFilters: etapas, puntaje y página desde la URL', () => {
  const f = readContactFilters(new URLSearchParams('q=ana&agent=a1&stage=customer,lead,otra&score=8-10&page=3'));
  assert.deepEqual(f, { q: 'ana', agent: 'a1', stages: ['lead', 'customer'], score: '8-10', page: 3 });
  const d = readContactFilters(new URLSearchParams('score=9-2&page=-1'));
  assert.deepEqual(d, { q: '', agent: null, stages: [], score: null, page: 1 });
  // también ?stage=a&stage=b
  assert.deepEqual(readContactFilters(new URLSearchParams('stage=opportunity&stage=lead')).stages, ['lead', 'opportunity']);
});

test('contactFiltersQuery: ida y vuelta', () => {
  const f = { q: ' ana ', agent: null, stages: ['lead', 'opportunity'] as const, score: '0-3', page: 1 };
  const s = contactFiltersQuery({ ...f, stages: [...f.stages] });
  assert.equal(s, 'q=ana&stage=lead%2Copportunity&score=0-3');
  assert.deepEqual(readContactFilters(new URLSearchParams(s)).stages, ['lead', 'opportunity']);
  assert.equal(contactFiltersQuery({ q: '', agent: null, stages: [], score: null, page: 1 }), '');
});

test('contactsApiQuery: los parámetros de producción', () => {
  const q = new URLSearchParams(contactsApiQuery({ q: 'x', agent: 'a1', stages: ['lead'], score: '4-6', page: 2 }));
  assert.equal(q.get('page'), '2');
  assert.equal(q.get('limit'), '20');
  assert.equal(q.get('search'), 'x');
  assert.equal(q.get('agentId'), 'a1');
  assert.equal(q.get('stage'), 'lead');
  assert.equal(q.get('scoreMin'), '4');
  assert.equal(q.get('scoreMax'), '6');
});

test('exportBody: una etapa como texto (igual que hoy), varias como arreglo', () => {
  assert.deepEqual(exportBody({ q: '', agent: null, stages: ['lead'], score: null, page: 4 }), { funnelStage: 'lead' });
  assert.deepEqual(exportBody({ q: 'a', agent: 'x', stages: ['lead', 'customer'], score: '7-10', page: 1 }), {
    search: 'a',
    agentId: 'x',
    funnelStage: ['lead', 'customer'],
    scoreMin: 7,
    scoreMax: 10,
  });
});

test('contactLimitNotice: desde el 80 %, nunca con ilimitado', () => {
  assert.equal(contactLimitNotice({ used: 399, limit: 500 }), null);
  assert.deepEqual(contactLimitNotice({ used: 400, limit: 500 }), { used: 400, limit: 500, over: false });
  assert.deepEqual(contactLimitNotice({ used: 512, limit: 500 }), { used: 512, limit: 500, over: true });
  assert.equal(contactLimitNotice({ used: 9000, limit: null }), null);
  assert.equal(contactLimitNotice(undefined), null);
});

test('parseScoreRange, hasActiveFilters y pageRange', () => {
  assert.deepEqual(parseScoreRange('8-10'), { min: 8, max: 10 });
  assert.equal(parseScoreRange('8-11'), null);
  assert.equal(hasActiveFilters({ q: ' ', agent: null, stages: [], score: null, page: 2 }), false);
  assert.equal(hasActiveFilters({ q: '', agent: null, stages: ['lead'], score: null, page: 1 }), true);
  assert.deepEqual(pageRange(1, 263), { from: 1, to: 20 });
  assert.deepEqual(pageRange(14, 263), { from: 261, to: 263 });
  assert.deepEqual(pageRange(1, 0), { from: 0, to: 0 });
});

test('web-76: exportBody manda el idioma del CSV', () => {
  assert.deepEqual(exportBody({ q: '', agent: null, stages: [], score: null, page: 1 }, 'es'), { lang: 'es' });
  assert.deepEqual(exportBody({ q: '', agent: null, stages: ['lead'], score: null, page: 1 }, 'en'), { lang: 'en', funnelStage: 'lead' });
});

test('web-76: "Datos capturados" con etiquetas legibles', () => {
  assert.equal(knownVariableField('name'), 'name');
  assert.equal(knownVariableField('Nombre'), 'name');
  assert.equal(knownVariableField('correo'), 'email');
  assert.equal(knownVariableField('telefono'), 'phone');
  assert.equal(knownVariableField('empresa'), 'company');
  assert.equal(knownVariableField('ciudad'), 'city');
  assert.equal(knownVariableField('plan_cost'), null);
  assert.equal(humanizeVariableKey('plan_cost'), 'Plan cost');
  assert.equal(humanizeVariableKey('preferredDate'), 'Preferred date');
  assert.equal(humanizeVariableKey('TRIAL__period-days'), 'Trial period days');
  assert.equal(humanizeVariableKey('interés'), 'Interés');
});
