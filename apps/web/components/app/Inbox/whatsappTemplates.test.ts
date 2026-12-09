import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isWhatsAppWindowOpen, templateSegments } from '@gensmart/shared';
import {
  draftTemplateName,
  defaultTemplateId,
  deliveryReason,
  firstName,
  fillTemplate,
  humanTemplateName,
  initialValues,
  languageChip,
  paramLabel,
  pickerTemplates,
  prefillFor,
  valuesReady,
  type InboxTemplate,
  editorErrors,
  editorName,
  insertAtCursor,
  normalizeVariableName,
  rejectionKey,
  settingsTemplates,
  statusChip,
  templateLabel,
} from './whatsappTemplates';

const t = (key: string, values?: Record<string, string | number>) => (values ? `${key}|${JSON.stringify(values)}` : key);
const ctx = { contactName: 'Ana Pérez', myName: 'Camila', orgName: 'Muebles Sur' };

const named: InboxTemplate = {
  id: '1',
  name: 'seguimiento_cotizacion',
  language: 'es',
  category: 'UTILITY',
  status: 'APPROVED',
  parameterFormat: 'NAMED',
  bodyText: 'Hola {{nombre}}, soy {{agente}} de {{empresa}}. Te escribo por {{producto}}.',
  params: [
    { name: 'nombre', example: 'Ana' },
    { name: 'agente', example: 'Camila' },
    { name: 'empresa', example: 'GenSmart' },
    { name: 'producto', example: 'el sofá' },
  ],
  supported: true,
  unsupportedReason: null,
};

test('reemplazo de variables: named y positional', () => {
  assert.equal(fillTemplate(named.bodyText, { nombre: 'Ana', agente: 'Camila', empresa: 'Sur', producto: 'el sofá' }), 'Hola Ana, soy Camila de Sur. Te escribo por el sofá.');
  assert.equal(fillTemplate('Hi {{1}}, order {{2}}', { '1': 'Ana', '2': '' }), 'Hi Ana, order {{2}}');
  assert.deepEqual(templateSegments('Hi {{1}}!'), [
    { kind: 'text', text: 'Hi ' },
    { kind: 'param', name: '1' },
    { kind: 'text', text: '!' },
  ]);
});

test('prellenado por nombre de variable', () => {
  assert.equal(prefillFor('nombre', 'NAMED', ctx), 'Ana', 'primer nombre');
  assert.equal(prefillFor('first_name', 'NAMED', ctx), 'Ana');
  assert.equal(prefillFor('cliente', 'NAMED', { ...ctx, contactName: '  ¡Laura, Gómez Pérez' }), 'Laura', 'sin signos');
  assert.equal(prefillFor('customer_name', 'NAMED', ctx), 'Ana Pérez');
  assert.equal(prefillFor('nombre_completo', 'NAMED', ctx), 'Ana Pérez');
  assert.equal(prefillFor('full_name', 'NAMED', ctx), 'Ana Pérez');
  assert.equal(firstName('...'), null);
  assert.equal(prefillFor('asesor', 'NAMED', ctx), 'Camila');
  assert.equal(prefillFor('business', 'NAMED', ctx), 'Muebles Sur');
  assert.equal(prefillFor('producto', 'NAMED', ctx), '');
  assert.equal(prefillFor('1', 'POSITIONAL', ctx), '');
  assert.equal(prefillFor('nombre', 'POSITIONAL', ctx), '', 'en positional no se prellena nada');
  assert.equal(prefillFor('nombre', 'NAMED', { ...ctx, contactName: null }), '');
  const values = initialValues(named, ctx);
  assert.deepEqual(values, { nombre: 'Ana', agente: 'Camila', empresa: 'Muebles Sur', producto: '' });
  assert.equal(valuesReady(named, values), false);
  assert.equal(valuesReady(named, { ...values, producto: 'el sofá' }), true);
  assert.equal(valuesReady(named, { ...values, producto: 'línea\notra' }), false);
});

test('nombre legible, etiquetas e idioma', () => {
  assert.equal(humanTemplateName('seguimiento_cotizacion'), 'Seguimiento cotizacion');
  assert.equal(humanTemplateName('order__update_'), 'Order update');
  assert.equal(paramLabel('first_name', 'NAMED', t), 'First name');
  assert.equal(paramLabel('2', 'POSITIONAL', t), 'inbox.templates.variableN|{"n":"2"}');
  assert.equal(languageChip('es_MX'), 'ES');
  assert.equal(languageChip('en'), 'EN');
});

test('orden del selector: compatibles A-Z, luego no compatibles; solo aprobadas', () => {
  const mk = (name: string, status: string, supported = true): InboxTemplate => ({ ...named, id: name, name, status, supported });
  const { ready, unsupported } = pickerTemplates([
    mk('zeta', 'APPROVED'),
    mk('alfa', 'APPROVED'),
    mk('promo', 'APPROVED', false),
    mk('revision', 'PENDING'),
    mk('mala', 'REJECTED'),
  ]);
  assert.deepEqual(ready.map((x) => x.name), ['alfa', 'zeta']);
  assert.deepEqual(unsupported.map((x) => x.name), ['promo']);
});

test('orden del selector: primero el idioma de la conversación', () => {
  const mk = (name: string, language: string, supported = true): InboxTemplate => ({ ...named, id: `${name}-${language}`, name, language, supported });
  const all = [mk('order_update', 'en'), mk('seguimiento', 'es_MX'), mk('aviso', 'es'), mk('promo', 'es', false), mk('bienvenida', 'pt_BR')];
  const es = pickerTemplates(all, 'es');
  assert.deepEqual(es.ready.map((x) => x.name), ['aviso', 'seguimiento', 'bienvenida', 'order_update'], 'es_MX cuenta como es');
  assert.deepEqual(es.unsupported.map((x) => x.name), ['promo']);
  assert.equal(defaultTemplateId(es.ready, 'es'), 'aviso-es');
  const en = pickerTemplates(all, 'en_US');
  assert.equal(en.ready[0]?.name, 'order_update');
  assert.equal(defaultTemplateId(en.ready, 'en_US'), 'order_update-en');
  const fr = pickerTemplates(all, 'fr');
  assert.deepEqual(fr.ready.map((x) => x.name), ['aviso', 'bienvenida', 'order_update', 'seguimiento']);
  assert.equal(defaultTemplateId(fr.ready, 'fr'), null, 'ninguna elegida si la primera no es del idioma');
  assert.equal(defaultTemplateId(pickerTemplates(all).ready, null), null);
});

test('texto de la razón de no entregado', () => {
  assert.equal(deliveryReason({ code: 131047, title: null, details: null, kind: 'window' }, 'whatsapp', t, 'WhatsApp'), 'inbox.delivery.kind.window');
  assert.equal(deliveryReason({ code: 131026, title: null, details: null, kind: 'undeliverable' }, 'whatsapp', t, 'WhatsApp'), 'inbox.delivery.kind.undeliverable');
  assert.equal(deliveryReason({ code: 132000, title: null, details: null, kind: 'other' }, 'whatsapp', t, 'WhatsApp'), 'inbox.delivery.kind.other|{"code":132000}');
  assert.equal(deliveryReason(null, 'whatsapp', t, 'WhatsApp'), 'inbox.delivery.kind.otherNoCode');
  assert.equal(deliveryReason({ code: null, title: null, details: null, kind: 'other' }, 'telegram', t, 'Telegram'), 'inbox.delivery.kind.otherChannel|{"channel":"Telegram"}');
});

test('isWhatsAppWindowOpen en el límite exacto de 24 h', () => {
  const at = '2026-11-01T12:00:00.000Z';
  const ms = Date.parse(at);
  assert.equal(isWhatsAppWindowOpen(at, ms + 24 * 3600_000 - 1), true);
  assert.equal(isWhatsAppWindowOpen(at, ms + 24 * 3600_000), false);
  assert.equal(isWhatsAppWindowOpen(at, new Date(ms + 3600_000)), true);
});

// ── web-48c: Ajustes › Plantillas de WhatsApp ──

const row = (id: string, status: string, title: string, language = 'es'): InboxTemplate => ({
  ...named,
  id,
  status,
  title,
  name: id,
  language,
});

test('48c: el nombre en Meta se arma en vivo desde el título; al corregir queda fijo', () => {
  assert.equal(editorName({ title: 'Seguimiento de cotización' }), 'seguimiento_de_cotizacion');
  assert.equal(editorName({ title: 'Promo fin de año!!' }), 'promo_fin_de_ano');
  assert.equal(editorName({ title: '' }), '');
  assert.equal(editorName({ title: 'Otro título' }, 'pedido_en_camino'), 'pedido_en_camino');
});

test('48c: orden de la tabla: idioma de la organización, estado y título; sin DELETED', () => {
  const list = [
    row('a', 'APPROVED', 'Zeta'),
    row('b', 'APPROVED', 'Alfa'),
    row('c', 'PENDING', 'Promo'),
    row('d', 'REJECTED', 'Pedido'),
    row('e', 'PAUSED', 'Pausada'),
    row('f', 'DELETED', 'Borrada'),
    row('g', 'REJECTED', 'English one', 'en_US'),
    row('h', 'IN_APPEAL', 'Apelada'),
  ];
  assert.deepEqual(settingsTemplates(list, 'es').map((x) => x.id), ['d', 'h', 'c', 'b', 'a', 'e', 'g']);
  assert.deepEqual(settingsTemplates(list, 'en').map((x) => x.id)[0], 'g');
  assert.equal(templateLabel({ name: 'order_follow_up', title: null }), 'Order follow up');
  assert.equal(statusChip('IN_APPEAL').tone, 'info');
});

test('48c: cada razón de rechazo tiene su texto, y un genérico para las demás', () => {
  for (const code of ['ABUSIVE_CONTENT', 'CATEGORY_NOT_AVAILABLE', 'INCORRECT_CATEGORY', 'INVALID_FORMAT', 'PROMOTIONAL', 'SCAM', 'TAG_CONTENT_MISMATCH']) {
    assert.equal(rejectionKey(code), `inbox.waTemplates.rejection.${code}`);
  }
  assert.equal(rejectionKey('INVALID_FORMAT — La variable está al final'), 'inbox.waTemplates.rejection.INVALID_FORMAT');
  assert.equal(rejectionKey('NEW_META_REASON'), 'inbox.waTemplates.rejection.GENERIC');
  assert.equal(rejectionKey(null), 'inbox.waTemplates.rejection.GENERIC');
  // los textos existen en ES y EN
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const es = require('../../../i18n/app/es.json') as { inbox: { waTemplates: { rejection: Record<string, string> } } };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const en = require('../../../i18n/app/en.json') as { inbox: { waTemplates: { rejection: Record<string, string> } } };
  for (const dict of [es, en]) {
    for (const k of ['ABUSIVE_CONTENT', 'CATEGORY_NOT_AVAILABLE', 'INCORRECT_CATEGORY', 'INVALID_FORMAT', 'PROMOTIONAL', 'SCAM', 'TAG_CONTENT_MISMATCH', 'GENERIC']) {
      assert.ok(dict.inbox.waTemplates.rejection[k]?.length, k);
    }
  }
});

test('48c: insertar una variable en el cursor (o reemplazando la selección)', () => {
  assert.deepEqual(insertAtCursor('Hola , gracias.', 5, 5, '{{nombre}}'), { text: 'Hola {{nombre}}, gracias.', cursor: 15 });
  assert.deepEqual(insertAtCursor('Hola XX, gracias.', 5, 7, '{{nombre}}'), { text: 'Hola {{nombre}}, gracias.', cursor: 15 });
  assert.deepEqual(insertAtCursor('Hola', null, null, ' {{x}}'), { text: 'Hola {{x}}', cursor: 10 });
  assert.deepEqual(insertAtCursor('ab', 99, 99, 'c'), { text: 'abc', cursor: 3 });
  assert.equal(normalizeVariableName('Número de Pedido'), 'numero_de_pedido');
  assert.equal(normalizeVariableName('  tienda 2 '), 'tienda');
  assert.equal(normalizeVariableName('123'), '');
});

test('48c: errores del editor por campo', () => {
  const base = { title: 'Pedido listo', language: 'es', category: 'UTILITY', body: 'Hola {{nombre}}, listo. Gracias.', footer: '', examples: { nombre: 'Laura' } };
  assert.equal(editorErrors(base).any, false);
  assert.equal(editorErrors({ ...base, title: '' }).fields.title?.key, 'inbox.waTemplates.errors.title_required');
  assert.equal(editorErrors({ ...base, title: '¡¿?!' }).fields.title?.key, 'inbox.waTemplates.errors.name_format');
  const end = editorErrors({ ...base, body: 'Te esperamos hasta las {{hora}}', examples: { hora: '7' } }).fields.body;
  assert.deepEqual(end, { key: 'inbox.waTemplates.errors.dangling_end', values: { param: 'hora' } });
  const start = editorErrors({ ...base, body: '{{nombre}}, tu pedido llegó.' }).fields.body;
  assert.equal(start?.key, 'inbox.waTemplates.errors.dangling_start');
  assert.equal(editorErrors({ ...base, examples: { nombre: '' } }).examples['nombre']?.key, 'inbox.waTemplates.errors.missing_example');
  assert.equal(editorErrors({ ...base, footer: 'Hola {{nombre}}' }).fields.footer?.key, 'inbox.waTemplates.errors.footer_param');
});

test('web-72: draftTemplateName usa el name de la sugerida solo si el título sigue igual', () => {
  const suggested = { name: 'retomar_conversacion', title: 'Retomar la conversación' };
  assert.equal(draftTemplateName({ title: 'Retomar la conversación', suggested }), 'retomar_conversacion');
  assert.equal(draftTemplateName({ title: '  Retomar la conversación ', suggested }), 'retomar_conversacion');
  assert.equal(draftTemplateName({ title: 'Retomar la charla', suggested }), '');
  assert.equal(draftTemplateName({ title: 'Retomar la conversación' }), '');
});
