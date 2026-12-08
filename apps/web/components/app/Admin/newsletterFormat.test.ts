import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_FORM,
  campaignRequests,
  subscribersEmptyKey,
  missingCardLangs,
  readyLangs,
  selectedPost,
  sendProgress,
  snapshotOutdated,
  withArticle,
  type BlogPostOption,
} from './newsletterFormat';

const both: BlogPostOption = {
  id: 'checklist',
  es: { slug: 'checklist-es', title: 'Checklist', summary: 'Resumen', path: '/blog/checklist-es' },
  en: { slug: 'checklist-en', title: 'Checklist EN', summary: 'Summary', path: '/en/blog/checklist-en' },
};
const onlyEs: BlogPostOption = { id: 'solo', es: { slug: 'solo', title: 'Solo ES', summary: 'R', path: '/blog/solo' }, en: null };

void test('vista previa: elegir un artículo toma el snapshot de los dos idiomas', () => {
  const f = withArticle(EMPTY_FORM, both);
  assert.deepEqual(f.postCardEs, { title: 'Checklist', summary: 'Resumen', path: '/blog/checklist-es' });
  assert.deepEqual(f.postCardEn, { title: 'Checklist EN', summary: 'Summary', path: '/en/blog/checklist-en' });
  assert.equal(selectedPost(f, [onlyEs, both])?.id, 'checklist');
  assert.deepEqual(withArticle(f, null), EMPTY_FORM, 'sin artículo quita las dos tarjetas');
});

void test('vista previa: un idioma sin traducción va sin tarjeta y el editor lo avisa', () => {
  const f = withArticle(EMPTY_FORM, onlyEs);
  assert.equal(f.postCardEn, null);
  assert.equal(f.postSlugEn, null);
  assert.deepEqual(missingCardLangs(onlyEs), ['en']);
  assert.deepEqual(missingCardLangs(both), []);
});

void test('"Actualizar desde el blog": detecta un snapshot viejo y lo reemplaza', () => {
  const f = withArticle(EMPTY_FORM, both);
  assert.equal(snapshotOutdated(f, both), false);
  const renamed: BlogPostOption = { ...both, es: { ...both.es!, title: 'Checklist (2027)' } };
  assert.equal(snapshotOutdated(f, renamed), true);
  assert.equal(withArticle(f, renamed).postCardEs?.title, 'Checklist (2027)');
});

void test('idiomas listos y avance del envío', () => {
  assert.deepEqual(readyLangs({ subjectEs: 'a', bodyEs: 'b', subjectEn: '', bodyEn: 'c' }), ['es']);
  assert.deepEqual(readyLangs({ subjectEs: ' ', bodyEs: 'b', subjectEn: 'x', bodyEn: 'c' }), ['en']);
  assert.equal(sendProgress({ total: 0, sent: 0, failed: 0 }), 0);
  assert.equal(sendProgress({ total: 4, sent: 1, failed: 1 }), 50);
  assert.equal(sendProgress({ total: 3, sent: 3, failed: 0 }), 100);
});

test('campaña nueva: Guardar la crea (POST) y la vista previa no usa id; con id, PUT', () => {
  const fresh = campaignRequests(null);
  assert.deepEqual(fresh.save, { method: 'post', path: '/api/admin/newsletter/campaigns' });
  assert.equal(fresh.preview('en'), '/api/admin/newsletter/preview?lang=en');
  const id = '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b';
  const saved = campaignRequests(id);
  assert.deepEqual(saved.save, { method: 'put', path: `/api/admin/newsletter/campaigns/${id}` });
  assert.equal(saved.preview('es'), `/api/admin/newsletter/campaigns/${id}/preview?lang=es`);
});

test('estado vacío de Suscriptores: sin filtros "aún no hay"; con búsqueda o filtros, el de filtros', () => {
  assert.equal(subscribersEmptyKey({ search: '', status: '', language: '' }), 'emptyNone');
  assert.equal(subscribersEmptyKey({ search: '   ', status: '', language: '' }), 'emptyNone');
  assert.equal(subscribersEmptyKey({ search: 'ana', status: '', language: '' }), 'empty');
  assert.equal(subscribersEmptyKey({ search: '', status: 'pending', language: '' }), 'empty');
  assert.equal(subscribersEmptyKey({ search: '', status: '', language: 'en' }), 'empty');
});
