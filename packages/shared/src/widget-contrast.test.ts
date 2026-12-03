/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/** web-62: contraste del color de marca del widget, con los cuatro colores difíciles. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contrastRatio, widgetBrandColors, WIDGET_DARK_TEXT, WIDGET_LIGHT_TEXT } from './widget-contrast';

test('amarillo #FFD400: texto oscuro y, sobre blanco, oscuro', () => {
  const c = widgetBrandColors('#FFD400');
  assert.equal(c.onPrimary, WIDGET_DARK_TEXT);
  assert.equal(c.textOnWhite, WIDGET_DARK_TEXT);
  assert.ok(contrastRatio('#FFD400', c.onPrimary) >= 4.5);
});

test('verde #25D366: texto oscuro (el blanco no llega a 4,5:1)', () => {
  assert.ok(contrastRatio('#25D366', '#ffffff') < 4.5);
  const c = widgetBrandColors('#25D366');
  assert.equal(c.onPrimary, WIDGET_DARK_TEXT);
  assert.equal(c.textOnWhite, WIDGET_DARK_TEXT);
  assert.ok(contrastRatio('#25D366', c.onPrimary) >= 4.5);
});

test('gris #9CA3AF: el que más contraste da (oscuro)', () => {
  const c = widgetBrandColors('#9CA3AF');
  assert.equal(c.onPrimary, WIDGET_DARK_TEXT);
  assert.ok(contrastRatio('#9CA3AF', c.onPrimary) >= 4.5);
  assert.equal(c.textOnWhite, WIDGET_DARK_TEXT);
});

test('azul oscuro #1E3A8A: blanco, y sobre blanco se usa el mismo azul', () => {
  const c = widgetBrandColors('#1E3A8A');
  assert.equal(c.onPrimary, WIDGET_LIGHT_TEXT);
  assert.equal(c.textOnWhite, '#1E3A8A');
});

test('color inválido o corto', () => {
  assert.deepEqual(widgetBrandColors('rojo'), { onPrimary: WIDGET_LIGHT_TEXT, textOnWhite: WIDGET_DARK_TEXT });
  assert.equal(widgetBrandColors('#000').onPrimary, WIDGET_LIGHT_TEXT);
  assert.equal(widgetBrandColors('#fff').onPrimary, WIDGET_DARK_TEXT);
});
