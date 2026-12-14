/**
 * web-85: lógica pura del panel de socios (variación, WhatsApp, filtros, páginas, clic propio).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { filterQuery, pageCount, periodChange, supportWhatsappHref, whatsappShareHref } from './partnersFormat';
import { shouldReportClick } from '../../site/invitation/inviteClick';

test('variación contra el mes anterior', () => {
  assert.deepEqual(periodChange(15, 10), { kind: 'up', percent: 50 });
  assert.deepEqual(periodChange(5, 10), { kind: 'down', percent: 50 });
  assert.deepEqual(periodChange(3, 3), { kind: 'same' });
  assert.deepEqual(periodChange(0, 0), { kind: 'same' });
  assert.deepEqual(periodChange(4, 0), { kind: 'new' });
  assert.deepEqual(periodChange(1, 3), { kind: 'down', percent: 67 });
});

test('enlaces de WhatsApp', () => {
  assert.equal(whatsappShareHref('Hola: https://x.co/a?b=1'), 'https://wa.me/?text=Hola%3A%20https%3A%2F%2Fx.co%2Fa%3Fb%3D1');
  assert.equal(supportWhatsappHref(undefined, 'x'), null);
  assert.equal(supportWhatsappHref('123', 'x'), null);
  assert.equal(supportWhatsappHref('+57 300 123 4567', 'Hola'), 'https://wa.me/573001234567?text=Hola');
});

test('filtros y páginas', () => {
  assert.equal(filterQuery({ status: 'trial', plan: '', page: 2 }), '?status=trial&page=2');
  assert.equal(filterQuery({ status: undefined }), '');
  assert.equal(pageCount(0, 25), 1);
  assert.equal(pageCount(26, 25), 2);
});

test('clic propio: no se avisa si el navegador es del mismo socio', () => {
  assert.equal(shouldReportClick('K7M2QX9PRT', 'K7M2QX9PRT'), false);
  assert.equal(shouldReportClick('K7M2QX9PRT', 'ABCDEFGHJK'), true);
  assert.equal(shouldReportClick('K7M2QX9PRT', null), true);
});

test('los textos del panel usan "Bono de activación" y el día de pago', () => {
  for (const lang of ['es', 'en'] as const) {
    const dict = JSON.parse(readFileSync(path.join(__dirname, `../../../i18n/app/${lang}.json`), 'utf8')) as {
      partners: { terms: Record<string, string>; join: Record<string, string> };
    };
    assert.equal(dict.partners.terms['bonus'], lang === 'es' ? 'Bono de activación' : 'Activation bonus');
    assert.match(dict.partners.terms['payoutValue']!, lang === 'es' ? /10 de cada mes/ : /10th of every month/);
    assert.ok(!/\b14\b/.test(JSON.stringify(dict.partners)), 'ningún 14 en los textos de socios');
  }
});
