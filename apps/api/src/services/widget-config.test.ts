/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/** web-51: la configuración pública del widget y «Funciona con GenSmart». Sin red ni base de datos. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareWebConfigAiNotice, widgetPublicConfig } from './widget-config';

const agent = { id: 'a1', name: 'Ventas', avatar_url: null, avatar_initials: null };

test('show_powered_by sin valor guardado cuenta como encendido', () => {
  assert.equal(widgetPublicConfig(agent, {}, 'Hola').show_powered_by, true);
});

test('show_powered_by respeta el valor guardado', () => {
  assert.equal(widgetPublicConfig(agent, { show_powered_by: false }, 'Hola').show_powered_by, false);
  assert.equal(widgetPublicConfig(agent, { show_powered_by: true }, 'Hola').show_powered_by, true);
});

test('los valores por defecto de siempre', () => {
  const c = widgetPublicConfig(agent, {}, 'Hola');
  assert.equal(c.primary_color, '#25D366');
  assert.equal(c.position, 'bottom-right');
  assert.equal(c.avatar_initials, 'V');
  assert.equal(c.welcome_message, 'Hola');
});

// ── web-70: aviso de IA ──────────────────────────────────────────────────────

test('web-70/web-75: la clave de caché sube a v4 (show_ai_notice)', async () => {
  const { widgetConfigCacheKey } = await import('./widget-config');
  assert.equal(widgetConfigCacheKey('x'), 'widget:config:v4:x');
});

test('web-70: org_name, privacy_url y privacy_contact cuando son válidos', () => {
  const c = widgetPublicConfig(
    agent,
    { privacy_url: 'https://acme.co/privacidad', privacy_contact: '  hola@acme.co  ' },
    'Hola',
    { name: 'Acme SAS' }
  );
  assert.equal(c.org_name, 'Acme SAS');
  assert.equal(c.privacy_url, 'https://acme.co/privacidad');
  assert.equal(c.privacy_contact, 'hola@acme.co');
});

test('web-70: sin privacy_url ni privacy_contact no van las claves', () => {
  const c = widgetPublicConfig(agent, {}, 'Hola', { name: 'Acme' });
  assert.equal('privacy_url' in c, false);
  assert.equal('privacy_contact' in c, false);
  assert.equal('org_name' in widgetPublicConfig(agent, {}, 'Hola'), false);
});

test('web-70: se omiten URLs que no son http(s) o muy largas, y contactos inválidos', async () => {
  const { safePrivacyUrl, safePrivacyContact } = await import('./widget-config');
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,hi', 'ftp://x.co', 'acme.co', '', 42, null, `https://a.co/${'x'.repeat(500)}`]) {
    assert.equal(safePrivacyUrl(bad), null, String(bad));
    assert.equal('privacy_url' in widgetPublicConfig(agent, { privacy_url: bad }, 'Hola'), false);
  }
  assert.equal(safePrivacyUrl('http://acme.co/p'), 'http://acme.co/p');
  assert.equal(safePrivacyContact('x'.repeat(121)), null);
  assert.equal(safePrivacyContact('   '), null);
  assert.equal(safePrivacyContact({}), null);
  assert.equal(safePrivacyContact('a\nb\tc'), 'a b c');
});

test('web-70: los datos del aviso no dependen de show_powered_by', () => {
  const c = widgetPublicConfig(agent, { show_powered_by: false, privacy_url: 'https://a.co' }, 'Hola', { name: 'Acme', slug: 'acme' });
  assert.equal(c.show_powered_by, false);
  assert.equal(c.org_name, 'Acme');
  assert.equal(c.privacy_url, 'https://a.co/');
});

// ── web-75: el cliente puede apagar el aviso de IA ─────────────────────────────

test('web-75: show_ai_notice sin valor guardado cuenta como encendido; false lo apaga', () => {
  assert.equal(widgetPublicConfig(agent, {}, 'Hola').show_ai_notice, true);
  assert.equal(widgetPublicConfig(agent, { show_ai_notice: true }, 'Hola').show_ai_notice, true);
  assert.equal(widgetPublicConfig(agent, { show_ai_notice: false }, 'Hola').show_ai_notice, false);
});

test('web-75: la config pública no lleva quién ni cuándo apagó el aviso', () => {
  const c = widgetPublicConfig(agent, { show_ai_notice: false, ai_notice_hidden_by: 'u1', ai_notice_hidden_at: '2026-12-10T00:00:00.000Z' }, 'Hola');
  assert.equal('ai_notice_hidden_by' in c, false);
  assert.equal('ai_notice_hidden_at' in c, false);
});

test('web-75: en el agente de demo de socio el aviso va siempre encendido', () => {
  const demo = { ...agent, partner_demo_of: 'p1' };
  assert.equal(widgetPublicConfig(demo, { show_ai_notice: false }, 'Hola').show_ai_notice, true);
  const saved = prepareWebConfigAiNotice({}, { show_ai_notice: false }, { userId: 'u1', locked: true });
  assert.equal(saved['show_ai_notice'], true);
  assert.equal('ai_notice_hidden_by' in saved, false);
});

test('web-75: al apagar, el servidor guarda quién y cuándo; no acepta esos campos del cliente', () => {
  const now = new Date('2026-12-10T12:00:00.000Z');
  // El cliente intenta mandarlos con el aviso encendido: se descartan
  const on = prepareWebConfigAiNotice({}, { show_ai_notice: true, ai_notice_hidden_by: 'x', ai_notice_hidden_at: 'y' }, { userId: 'u1', now });
  assert.deepEqual(on, { show_ai_notice: true });
  // Encendido (o sin valor) → apagado: los pone el servidor, aunque el cliente mande otros
  const off = prepareWebConfigAiNotice({ primary_color: '#000' }, { show_ai_notice: false, ai_notice_hidden_by: 'x', ai_notice_hidden_at: 'y' }, { userId: 'u1', now });
  assert.equal(off['ai_notice_hidden_by'], 'u1');
  assert.equal(off['ai_notice_hidden_at'], '2026-12-10T12:00:00.000Z');
  // Sigue apagado: conserva los guardados (el formulario no los manda)
  const again = prepareWebConfigAiNotice(off, { show_ai_notice: false, ai_notice_hidden_by: 'z' }, { userId: 'u2', now: new Date() });
  assert.equal(again['ai_notice_hidden_by'], 'u1');
  assert.equal(again['ai_notice_hidden_at'], '2026-12-10T12:00:00.000Z');
  // Se vuelve a encender: se borran
  const back = prepareWebConfigAiNotice(off, { show_ai_notice: true }, { userId: 'u2' });
  assert.equal('ai_notice_hidden_by' in back, false);
  assert.equal('ai_notice_hidden_at' in back, false);
  // Un guardado que no toca la clave (sin valor = encendido) también los borra si estaba encendido
  assert.deepEqual(prepareWebConfigAiNotice({}, { primary_color: '#111' }, { userId: 'u1' }), { primary_color: '#111' });
});
