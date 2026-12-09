import { test } from 'node:test';
import assert from 'node:assert/strict';
import { translate } from './translate';

const es = { a: { more: '{count} más', more_one: '{count} etiqueta más', more_other: '{count} etiquetas más' }, plain: 'Hola {name}' };
const en = { a: { more_one: '{count} more label', more_other: '{count} more labels' }, plain: 'Hi {name}', onlyEn: 'Only' };

test('plurales con Intl.PluralRules y respaldo a key_other', () => {
  const d = { current: es, fallback: en };
  assert.equal(translate(d, 'es', 'a.more', { count: 1 }), '1 etiqueta más');
  assert.equal(translate(d, 'es', 'a.more', { count: 3 }), '3 etiquetas más');
  // "many" (1 000 000 en es) no existe: cae en _other
  assert.equal(translate(d, 'es', 'a.more', { count: 1000000 }), '1000000 etiquetas más');
  assert.equal(translate({ current: en, fallback: en }, 'en', 'a.more', { count: 1 }), '1 more label');
  assert.equal(translate({ current: en, fallback: en }, 'en', 'a.more', { count: 0 }), '0 more labels');
});

test('sin variantes: la clave de siempre; sin count: la clave base', () => {
  const d = { current: es, fallback: en };
  assert.equal(translate(d, 'es', 'plain', { name: 'Ana', count: 2 }), 'Hola Ana');
  assert.equal(translate(d, 'es', 'a.more', { count: 'x' as unknown as number }), 'x más');
  assert.equal(translate(d, 'es', 'onlyEn'), 'Only', 'respaldo a inglés');
  assert.equal(translate(d, 'es', 'nope'), 'nope');
});

test('web-72: Admin › Socios en singular y plural (ES y EN)', async () => {
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const dict = (l: string) => JSON.parse(readFileSync(join(__dirname, '..', 'i18n', 'app', `${l}.json`), 'utf8')) as Record<string, unknown>;
  const es = { current: dict('es'), fallback: dict('en') };
  const en = { current: dict('en'), fallback: dict('en') };
  const sub = (d: typeof es, l: string, total: number, applied: number) =>
    `${translate(d, l, 'admin.partners.subtitleTotal', { count: total, num: String(total) })} · ${translate(d, l, 'admin.partners.subtitleApplied', { count: applied, num: String(applied) })}`;
  assert.equal(sub(es, 'es', 1, 1), '1 socio · 1 solicitud nueva');
  assert.equal(sub(es, 'es', 3, 0), '3 socios · 0 solicitudes nuevas');
  assert.equal(sub(en, 'en', 1, 1), '1 partner · 1 new application');
  assert.equal(sub(en, 'en', 2, 5), '2 partners · 5 new applications');
  assert.equal(translate(es, 'es', 'admin.partners.navCount', { count: 1 }), '1 pendiente');
  assert.equal(translate(es, 'es', 'admin.partners.navCount', { count: 4 }), '4 pendientes');
});

test('web-72: plantillas en una conversación explican que cada cuenta de WhatsApp Business tiene las suyas', async () => {
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const dict = (l: string) => JSON.parse(readFileSync(join(__dirname, '..', 'i18n', 'app', `${l}.json`), 'utf8')) as Record<string, unknown>;
  const es = { current: dict('es'), fallback: dict('en') };
  const en = { current: dict('en'), fallback: dict('en') };
  assert.equal(translate(es, 'es', 'inbox.templates.emptyFor', { agent: 'Vendedor Dropi' }), 'El número de Vendedor Dropi todavía no tiene plantillas aprobadas. Cada cuenta de WhatsApp Business tiene las suyas: las de otra cuenta no sirven aquí.');
  assert.equal(translate(en, 'en', 'inbox.templates.emptyFor', { agent: 'Mariana' }), "Mariana's number has no approved templates yet. Each WhatsApp Business account has its own: templates from another account can't be used here.");
  assert.equal(translate(es, 'es', 'inbox.templates.createLinkFor', { agent: 'Mariana' }), 'Crear plantillas para Mariana');
  assert.equal(translate(en, 'en', 'inbox.templates.createLinkFor', { agent: 'Mariana' }), 'Create templates for Mariana');
  assert.equal(translate(es, 'es', 'inbox.waTemplates.numberHelp'), 'Estas plantillas solo sirven para los números de esta cuenta de WhatsApp Business.');
  assert.equal(translate(en, 'en', 'inbox.waTemplates.numberHelp'), 'These templates only work with the numbers in this WhatsApp Business account.');
});
