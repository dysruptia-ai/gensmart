/** web-101: los textos de precios dicen cuándo aplica un cambio de plan (web-87: bajar espera a la fecha de corte). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import siteEn from '../../../i18n/site/en.json';
import siteEs from '../../../i18n/site/es.json';

test('precios: bajar de plan aplica en la fecha de corte, no de inmediato', () => {
  assert.ok(!/aplica de inmediato/.test(JSON.stringify(siteEs.site.pricing)));
  assert.ok(!/applies immediately/.test(JSON.stringify(siteEn.site.pricing)));
  assert.ok(/fecha de corte/.test(JSON.stringify(siteEs.site.pricing)) && /billing date/.test(JSON.stringify(siteEn.site.pricing)));
});
