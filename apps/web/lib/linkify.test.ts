import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkifySegments, safeHttpUrl } from './linkify';

const links = (s: string) => linkifySegments(s).filter((x) => x.type === 'link').map((x) => x.text);

test('enlace al final de la frase: sin el punto', () => {
  assert.deepEqual(linkifySegments('Mira https://baulito.co/productos/.'), [
    { type: 'text', text: 'Mira ' },
    { type: 'link', text: 'https://baulito.co/productos/', href: 'https://baulito.co/productos/' },
    { type: 'text', text: '.' },
  ]);
  assert.deepEqual(links('¿Viste https://a.co/x?'), ['https://a.co/x']);
  assert.deepEqual(links('Ve a https://a.co/x!'), ['https://a.co/x']);
  assert.deepEqual(links('aquí: https://a.co/x, y listo'), ['https://a.co/x']);
});

test('entre paréntesis: el ) de cierre no entra, salvo que abra dentro del enlace', () => {
  assert.deepEqual(links('el catálogo (https://a.co/cat) está'), ['https://a.co/cat']);
  assert.deepEqual(links('ver https://es.wikipedia.org/wiki/Baúl_(mueble).'), ['https://es.wikipedia.org/wiki/Baúl_(mueble)']);
  assert.deepEqual(links('(https://es.wikipedia.org/wiki/Baúl_(mueble))'), ['https://es.wikipedia.org/wiki/Baúl_(mueble)']);
});

test('varios enlaces', () => {
  assert.deepEqual(links('https://a.co y http://b.co/x?y=1 y https://c.co.'), ['https://a.co', 'http://b.co/x?y=1', 'https://c.co']);
});

test('javascript:, data: y otros esquemas quedan como texto', () => {
  for (const s of ['javascript:alert(1)', 'data:text/html,<b>x</b>', 'ftp://a.co/x', 'mailto:a@b.co']) {
    assert.deepEqual(linkifySegments(s), [{ type: 'text', text: s }]);
  }
  assert.equal(safeHttpUrl('javascript:alert(1)'), null);
  assert.equal(safeHttpUrl('https://'), null);
});

test('texto sin enlaces: igual', () => {
  assert.deepEqual(linkifySegments('Hola, ¿cómo estás?'), [{ type: 'text', text: 'Hola, ¿cómo estás?' }]);
  assert.deepEqual(linkifySegments(''), []);
  // el texto se reconstruye sin cambios
  const s = 'Hola (https://a.co/x). Chao https://b.co!';
  assert.equal(linkifySegments(s).map((x) => x.text).join(''), s);
});

import { readLinkButton } from './linkify';

test('readLinkButton: solo https con texto', () => {
  assert.deepEqual(readLinkButton({ link_button: { url: 'https://baulito.co/productos/', text: 'Compra aquí' } }), {
    url: 'https://baulito.co/productos/',
    text: 'Compra aquí',
  });
  assert.equal(readLinkButton({ link_button: { url: 'http://baulito.co/', text: 'x' } }), null);
  assert.equal(readLinkButton({ link_button: { url: 'javascript:alert(1)', text: 'x' } }), null);
  assert.equal(readLinkButton({ link_button: { url: 'https://baulito.co/', text: ' ' } }), null);
  assert.equal(readLinkButton({}), null);
  assert.equal(readLinkButton(null), null);
});
