/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/** web-51: la configuración pública del widget y «Funciona con GenSmart». Sin red ni base de datos. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { widgetPublicConfig } from './widget-config';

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

test('web-70: la clave de caché sube a v3', async () => {
  const { widgetConfigCacheKey } = await import('./widget-config');
  assert.equal(widgetConfigCacheKey('x'), 'widget:config:v3:x');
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
