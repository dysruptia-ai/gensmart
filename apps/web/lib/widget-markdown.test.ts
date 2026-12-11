import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWidgetMarkdown } from './widget-markdown';

test('markdown corto del widget: títulos, negrita, cursiva, código y líneas', () => {
  assert.deepEqual(parseWidgetMarkdown('## Catálogo\nMira **esto** y *aquello* con `x`'), [
    { heading: true, pieces: [{ kind: 'text', text: 'Catálogo' }] },
    {
      heading: false,
      pieces: [
        { kind: 'text', text: 'Mira ' },
        { kind: 'bold', text: 'esto' },
        { kind: 'text', text: ' y ' },
        { kind: 'em', text: 'aquello' },
        { kind: 'text', text: ' con ' },
        { kind: 'code', text: 'x' },
      ],
    },
  ]);
});

test('un enlace en negrita sigue entero en su pieza (el enlace se arma después)', () => {
  assert.deepEqual(parseWidgetMarkdown('**https://baulito.co/productos/**'), [
    { heading: false, pieces: [{ kind: 'bold', text: 'https://baulito.co/productos/' }] },
  ]);
});

test('el HTML queda como texto (React lo escapa)', () => {
  assert.deepEqual(parseWidgetMarkdown('<img src=x onerror=alert(1)>'), [
    { heading: false, pieces: [{ kind: 'text', text: '<img src=x onerror=alert(1)>' }] },
  ]);
});
