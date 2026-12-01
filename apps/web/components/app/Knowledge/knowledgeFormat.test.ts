import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  anyProcessing,
  formatBytes,
  knowledgeApiQuery,
  knowledgeFiltersQuery,
  pageLabel,
  readKnowledgeFilters,
  safeExternalUrl,
  type KnowledgeSource,
} from './knowledgeFormat';

const AGENT = '7d1c9a8e-0000-4000-8000-000000000000';

test('filtros: URL de la pantalla y de la API', () => {
  const f = readKnowledgeFilters(new URLSearchParams(`agent=${AGENT}&status=error&type=web`));
  assert.deepEqual(f, { agentId: AGENT, status: 'error', type: 'web' });
  assert.equal(knowledgeFiltersQuery(f), `agent=${AGENT}&status=error&type=web`);
  assert.equal(knowledgeApiQuery(f), `?agentId=${AGENT}&status=error&type=web`);
  assert.deepEqual(readKnowledgeFilters(new URLSearchParams('agent=x&status=deleted&type=xlsx')), {
    agentId: null,
    status: null,
    type: null,
  });
  assert.equal(knowledgeApiQuery({ agentId: null, status: null, type: null }), '');
});

test('formatBytes', () => {
  assert.equal(formatBytes(null, 'es'), '—');
  assert.equal(formatBytes(512, 'es'), '512 B');
  assert.equal(formatBytes(180 * 1024, 'es'), '180 KB');
  assert.equal(formatBytes(2.4 * 1024 * 1024, 'es'), '2,4 MB');
  assert.equal(formatBytes(2.4 * 1024 * 1024, 'en'), '2.4 MB');
});

test('pageLabel y safeExternalUrl', () => {
  assert.equal(pageLabel('https://www.floristeria-ana.co/envios/', 'envios'), 'floristeria-ana.co/envios');
  assert.equal(pageLabel('https://floristeria-ana.co/', 'x'), 'floristeria-ana.co');
  assert.equal(pageLabel(null, 'catalogo.pdf'), 'catalogo.pdf');
  assert.equal(safeExternalUrl('javascript:alert(1)'), null);
  assert.equal(safeExternalUrl('https://a.co/b'), 'https://a.co/b');
});

test('anyProcessing', () => {
  const s = (status: string) => ({ status }) as KnowledgeSource;
  assert.equal(anyProcessing([s('ready'), s('error')]), false);
  assert.equal(anyProcessing([s('ready'), s('processing')]), true);
});
