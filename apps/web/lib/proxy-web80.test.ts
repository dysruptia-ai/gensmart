/**
 * web-80: el proxy con el enlace del socio. `/partner/CODIGO` y `/en/partner/CODIGO` sirven la página;
 * `/invitacion/CODIGO` y `/en/invitation/CODIGO` (web-79) redirigen con 301 conservando el código, sin
 * pasar por la página (el clic lo cuenta la página final, en el navegador).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { proxy } from '../proxy';

function run(path: string) {
  return proxy(new NextRequest(`https://www.gensmart.co${path}`));
}

test('web-80: /invitacion/X → 301 a /partner/X y /en/invitation/X → 301 a /en/partner/X', () => {
  const es = run('/invitacion/SBVTKNPP2B');
  assert.equal(es.status, 301);
  assert.equal(es.headers.get('location'), 'https://www.gensmart.co/partner/SBVTKNPP2B');
  const en = run('/en/invitation/SBVTKNPP2B');
  assert.equal(en.status, 301);
  assert.equal(en.headers.get('location'), 'https://www.gensmart.co/en/partner/SBVTKNPP2B');
  const internal = run('/es/invitation/SBVTKNPP2B');
  assert.equal(internal.status, 301);
  assert.equal(internal.headers.get('location'), 'https://www.gensmart.co/partner/SBVTKNPP2B');
});

test('web-80: /partner/X se reescribe a la página interna con noindex; /en/partner/X se sirve directo', () => {
  const es = run('/partner/SBVTKNPP2B');
  assert.equal(es.headers.get('x-middleware-rewrite'), 'https://www.gensmart.co/es/partner/SBVTKNPP2B');
  assert.equal(es.headers.get('x-robots-tag'), 'noindex, follow');
  const en = run('/en/partner/SBVTKNPP2B');
  assert.equal(en.headers.get('x-middleware-next'), '1');
  assert.equal(en.headers.get('x-robots-tag'), 'noindex, follow');
  // la interna en español no se sirve directo
  const internal = run('/es/partner/SBVTKNPP2B');
  assert.equal(internal.status, 308);
  assert.equal(internal.headers.get('location'), 'https://www.gensmart.co/partner/SBVTKNPP2B');
});

test('web-80: /partners y sus subpáginas siguen siendo las del programa', () => {
  for (const p of ['/partners', '/partners/directory', '/partners/terms', '/en/partners']) {
    const res = run(p);
    assert.equal(res.headers.get('x-robots-tag'), null, p);
    assert.notEqual(res.status, 301, p);
  }
});
