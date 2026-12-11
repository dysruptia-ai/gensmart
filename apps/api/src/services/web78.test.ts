/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-78: botón con enlace (link-button.service) y datos de contacto por defecto en las instrucciones de
 * captura. Sin base ni red: los envíos y el guardado se reemplazan por dobles.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleSendLinkButton, linkButtonToolDef, prepareLinkButton, type LinkButtonSenders } from './link-button.service';
import { buildVariableCaptureInstructions, type AgentVariable } from './variable-capture.service';
import { sortToolDefinitions } from './prompt-assembly.service';
import { defaultContactVariables } from '@gensmart/shared';

const CONFIG = { defaultButtonText: 'Compra aquí', allowedLinks: ['https://baulito.co/productos/', 'tiendabaul.com'] };

function fakeSenders(opts: { ctaFails?: boolean; textFails?: boolean } = {}) {
  const calls: { cta: unknown[][]; text: unknown[][]; persisted: Array<{ content: string; metadata: Record<string, unknown>; ok: boolean | null }> } = {
    cta: [],
    text: [],
    persisted: [],
  };
  const senders: LinkButtonSenders = {
    sendCta: async (...a) => {
      calls.cta.push(a);
      if (opts.ctaFails) throw new Error('WhatsApp send CTA error: {"error":{"code":131047}}');
      return { messageId: 'wamid.CTA' };
    },
    sendText: async (...a) => {
      calls.text.push(a);
      if (opts.textFails) throw new Error('WhatsApp send error');
      return { messageId: 'wamid.TEXT' };
    },
    persist: async (_c, _o, content, metadata, outcome) => {
      calls.persisted.push({ content, metadata, ok: outcome ? outcome.ok : null });
    },
  };
  return { senders, calls };
}

const WA = { conversationId: 'c1', organizationId: 'o1', channel: 'whatsapp', config: CONFIG, phoneNumberId: 'p', accessToken: 't', contactPhone: '573001112233' };

test('URL permitida: WhatsApp manda cta_url y guarda link_button sin tocar el texto', async () => {
  const { senders, calls } = fakeSenders();
  const r = await handleSendLinkButton({ texto: 'Aquí está el catálogo', url: 'https://baulito.co/productos/' }, WA, senders);
  assert.equal(r.success, true);
  assert.equal(r.sent?.via, 'cta_url');
  assert.deepEqual(calls.cta[0]?.slice(3), ['Aquí está el catálogo', 'Compra aquí', 'https://baulito.co/productos/']);
  assert.deepEqual(calls.persisted, [
    { content: 'Aquí está el catálogo', metadata: { link_button: { url: 'https://baulito.co/productos/', text: 'Compra aquí' } }, ok: true },
  ]);
});

test('URL no permitida, http:// y dominio parecido: rechazadas, sin envío', async () => {
  for (const url of ['https://otra.com/x', 'http://baulito.co/productos/', 'https://baulito.co.evil.com/productos/', 'https://baulito.co/admin']) {
    const { senders, calls } = fakeSenders();
    const r = await handleSendLinkButton({ texto: 'Mira', url }, WA, senders);
    assert.equal(r.success, false, url);
    assert.match(r.message, /not one of the business pages/);
    assert.equal(calls.cta.length + calls.text.length + calls.persisted.length, 0);
  }
});

test('dominio de la lista: incluye subdominios y rutas', () => {
  assert.equal(prepareLinkButton({ texto: 'x', url: 'https://tiendabaul.com/a/b' }, CONFIG).ok, true);
  assert.equal(prepareLinkButton({ texto: 'x', url: 'https://www.tiendabaul.com/' }, CONFIG).ok, true);
});

test('texto del botón de más de 20 caracteres: recortado', () => {
  const p = prepareLinkButton({ texto: 'x', url: 'https://baulito.co/productos/', texto_boton: 'Ver todo el catálogo de baúles' }, CONFIG);
  assert.equal(p.ok && p.text, 'Ver todo el catálogo');
});

test('si Meta rechaza el interactivo: respaldo a texto con el enlace al final', async () => {
  const { senders, calls } = fakeSenders({ ctaFails: true });
  const r = await handleSendLinkButton({ texto: 'El catálogo', url: 'https://baulito.co/productos/' }, WA, senders);
  assert.equal(r.success, true);
  assert.equal(r.sent?.via, 'text');
  assert.equal(calls.text[0]?.[3], 'El catálogo\n\nhttps://baulito.co/productos/');
  assert.equal(calls.persisted[0]?.content, 'El catálogo');
  assert.deepEqual(calls.persisted[0]?.metadata, { link_button: { url: 'https://baulito.co/productos/', text: 'Compra aquí', fallback: 'text' } });
});

test('si también falla el texto: se avisa al modelo y la fila queda como no entregada', async () => {
  const { senders, calls } = fakeSenders({ ctaFails: true, textFails: true });
  const r = await handleSendLinkButton({ texto: 'El catálogo', url: 'https://baulito.co/productos/' }, WA, senders);
  assert.equal(r.success, false);
  assert.equal(calls.persisted[0]?.ok, false);
});

test('web: se guarda para el widget (sin llamar a Meta)', async () => {
  const { senders, calls } = fakeSenders();
  const r = await handleSendLinkButton({ texto: 'Catálogo', url: 'https://baulito.co/productos/' }, { ...WA, channel: 'web' }, senders);
  assert.equal(r.sent?.via, 'web');
  assert.equal(calls.cta.length, 0);
  assert.deepEqual(calls.persisted[0]?.metadata, { link_button: { url: 'https://baulito.co/productos/', text: 'Compra aquí' } });
});

test('descripción estable (sin la lista ni datos de la conversación) y orden por nombre', () => {
  assert.doesNotMatch(linkButtonToolDef.description, /baulito/);
  const sorted = sortToolDefinitions([linkButtonToolDef, { name: 'capture_variable', description: '', parameters: {} }]);
  assert.deepEqual(sorted.map((t) => t.name), ['capture_variable', 'send_link_button']);
});

test('WhatsApp: el dato teléfono no se le pide al cliente; en la web sí', () => {
  const vars = defaultContactVariables('es') as AgentVariable[];
  const wa = buildVariableCaptureInstructions(vars, { channel: 'whatsapp' });
  const web = buildVariableCaptureInstructions(vars, { channel: 'web' });
  assert.match(wa, /- telefono \(string, OPTIONAL\).*ALREADY KNOWN.*Never ask the customer for their phone number/);
  assert.doesNotMatch(web, /ALREADY KNOWN/);
  assert.match(wa, /- nombre \(string, OPTIONAL\): Nombre del cliente\n/);
  // estable: mismo texto para cualquier conversación del mismo canal
  assert.equal(buildVariableCaptureInstructions(vars, { channel: 'whatsapp' }), wa);
  // un teléfono obligatorio deja de serlo en WhatsApp
  const req = buildVariableCaptureInstructions([{ name: 'celular', type: 'string', required: true }], { channel: 'whatsapp' });
  assert.match(req, /- celular \(string, OPTIONAL\)/);
});

import { sanitizeWidgetMessageMetadata } from './widget-metadata.service';

test('widget: link_button pasa solo con https, url y texto', () => {
  assert.deepEqual(sanitizeWidgetMessageMetadata({ link_button: { url: 'https://baulito.co/productos/', text: 'Compra aquí', fallback: 'text' } }), {
    link_button: { url: 'https://baulito.co/productos/', text: 'Compra aquí' },
  });
  assert.deepEqual(sanitizeWidgetMessageMetadata({ link_button: { url: 'javascript:alert(1)', text: 'x' } }), {});
});
