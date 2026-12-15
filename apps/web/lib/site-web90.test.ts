import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanParams } from './analytics';
import { SITE_LINKS, SITE_WHATSAPP_URL } from './site-links';
import { sitePageType } from './site-routes';

test('whatsapp_click: solo `location` con formato slug', () => {
  for (const location of ['header', 'footer', 'contact']) {
    assert.deepEqual(cleanParams('whatsapp_click', { location }), { location });
  }
  assert.deepEqual(cleanParams('whatsapp_click', { location: 'Header Desktop!' }), {});
  assert.deepEqual(cleanParams('whatsapp_click', { location: 'https://wa.me/573212558052' }), {});
  assert.deepEqual(cleanParams('whatsapp_click', { location: 'footer', phone: '+573212558052' }), { location: 'footer' });
});

test('chat_widget_open: solo `page` con formato slug, nunca una ruta', () => {
  for (const page of ['home', 'docs', 'blog', 'contact', 'other']) {
    assert.deepEqual(cleanParams('chat_widget_open', { page }), { page });
  }
  assert.deepEqual(cleanParams('chat_widget_open', { page: '/en/blog/mi-articulo' }), {});
  assert.deepEqual(cleanParams('chat_widget_open', { page: 'ana@example.com' }), {});
  assert.deepEqual(cleanParams('chat_widget_open', { page: 42 }), {});
});

test('sitePageType: tipo de página por ruta pública o reescrita', () => {
  assert.equal(sitePageType('/'), 'home');
  assert.equal(sitePageType('/en'), 'home');
  assert.equal(sitePageType('/precios'), 'pricing');
  assert.equal(sitePageType('/en/pricing'), 'pricing');
  assert.equal(sitePageType('/contacto'), 'contact');
  assert.equal(sitePageType('/en/docs'), 'docs');
  assert.equal(sitePageType('/en/blog'), 'blog');
  assert.equal(sitePageType('/es/pricing'), 'pricing');
  assert.equal(sitePageType('/no-existe'), 'other');
});

test('WhatsApp: una sola URL, externa', () => {
  assert.equal(SITE_WHATSAPP_URL, 'https://wa.me/573212558052?text=Hola');
  assert.deepEqual(SITE_LINKS.whatsapp, { href: SITE_WHATSAPP_URL, external: true });
});

test('widget.js emite gensmart:widget-open solo desde openChat, dentro de try/catch', () => {
  const src = readFileSync(new URL('../public/widget.js', import.meta.url), 'utf8');
  assert.equal(src.match(/gensmart:widget-open/g)?.length, 1);
  const open = src.slice(src.indexOf('function openChat()'), src.indexOf('function closeChat()'));
  assert.match(open, /try \{\s*window\.dispatchEvent\(new CustomEvent\('gensmart:widget-open'\)\);\s*\} catch/);
});
