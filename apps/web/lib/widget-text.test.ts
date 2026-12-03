/** web-62: idioma, diccionario y enlace de «Funciona con GenSmart» del widget. Pruebas puras. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { poweredByUrl, WIDGET_TEXT, widgetLanguage } from './widget-text';

test('idioma: español solo si el navegador empieza por es', () => {
  assert.equal(widgetLanguage('es-CO'), 'es');
  assert.equal(widgetLanguage('es'), 'es');
  assert.equal(widgetLanguage('ES-mx'), 'es');
  assert.equal(widgetLanguage('en-US'), 'en');
  assert.equal(widgetLanguage('pt-BR'), 'en');
  assert.equal(widgetLanguage(''), 'en');
  assert.equal(widgetLanguage(undefined), 'en');
});

test('diccionario: las mismas claves en ES y EN, sin textos vacíos', () => {
  assert.deepEqual(Object.keys(WIDGET_TEXT.es).sort(), Object.keys(WIDGET_TEXT.en).sort());
  for (const lang of ['es', 'en'] as const) {
    for (const [k, v] of Object.entries(WIDGET_TEXT[lang])) assert.ok(v.trim(), `${lang}.${k}`);
  }
});

test('diccionario: nada de planes, límites, pagos ni GenSmart', () => {
  for (const lang of ['es', 'en'] as const) {
    for (const [k, v] of Object.entries(WIDGET_TEXT[lang])) {
      assert.doesNotMatch(v, /plan|l[ií]mite|limit|pago|payment|upgrade|gensmart|online/i, `${lang}.${k}`);
    }
  }
});

test('«Funciona con GenSmart»: con slug lleva utm_content codificado', () => {
  assert.equal(
    poweredByUrl('es', 'flores ana&co'),
    'https://www.gensmart.co/?utm_source=widget&utm_medium=referral&utm_campaign=powered-by&utm_content=flores%20ana%26co'
  );
  assert.equal(
    poweredByUrl('en', 'flores-ana'),
    'https://www.gensmart.co/en?utm_source=widget&utm_medium=referral&utm_campaign=powered-by&utm_content=flores-ana'
  );
});

test('«Funciona con GenSmart»: sin slug va sin utm_content', () => {
  assert.equal(poweredByUrl('es', undefined), 'https://www.gensmart.co/?utm_source=widget&utm_medium=referral&utm_campaign=powered-by');
  assert.equal(poweredByUrl('en', null), 'https://www.gensmart.co/en?utm_source=widget&utm_medium=referral&utm_campaign=powered-by');
});
