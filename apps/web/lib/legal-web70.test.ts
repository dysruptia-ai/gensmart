/**
 * web-70: los 8 documentos legales v4 cargan sin `{{…}}` sin resolver, sus enlaces internos existen en
 * su idioma, el Anexo A tiene su ancla y las versiones coinciden con `lastUpdated`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PARTNER_TERMS_VERSION, TERMS_VERSION } from '@gensmart/shared';
import { getLegalDoc } from './legal';
import { LEGAL_DOCS, TERMS_ANNEX_A_ANCHOR } from './legal-routes';
import { CONSENT_POLICY_VERSION } from './consent';
import { matchPublicPath, SITE_LANGUAGES } from './site-routes';

// web-75: cookies, privacidad y términos pasan a 2026-12-10; los de socios siguen en 2026-12-05 (web-85: 2026-12-14)
// web-82: privacidad pasa a 2026-12-12 (modelos de IA); cookies y términos siguen en 2026-12-10
// web-87: términos pasan a 2026-12-15 (subir de plan cobra al momento; bajar aplica al fin del período)
// web-86: privacidad y socios pasan a 2026-12-15 (datos de pago y documento fiscal de los socios; los aprueba Nilson)
const LAST_UPDATED: Record<string, string> = { cookies: '2026-12-10', privacy: '2026-12-15', terms: '2026-12-15', partnerTerms: '2026-12-15' };

test('los 8 documentos cargan sin valores sin resolver y con su fecha', () => {
  for (const lang of SITE_LANGUAGES) {
    for (const route of LEGAL_DOCS) {
      const doc = getLegalDoc(route.id, lang);
      assert.doesNotMatch(doc.html, /\{\{|\}\}/, `${lang}:${route.id}`);
      assert.equal(doc.lastUpdated, LAST_UPDATED[route.id], `${lang}:${route.id}`);
      assert.doesNotMatch(doc.html, /<h1/, `${lang}:${route.id} (el h1 lo pone la página)`);
    }
  }
});

test('versiones de Términos, socios y consentimiento = lastUpdated', () => {
  for (const lang of SITE_LANGUAGES) {
    assert.equal(TERMS_VERSION, getLegalDoc('terms', lang).lastUpdated);
    assert.equal(PARTNER_TERMS_VERSION, getLegalDoc('partnerTerms', lang).lastUpdated);
    assert.equal(CONSENT_POLICY_VERSION, getLegalDoc('cookies', lang).lastUpdated);
    // web-82: la versión del consentimiento sigue a la Política de cookies, no a la de privacidad
    // (el cambio de privacidad del 12 dic. no toca las cookies: el banner no vuelve a salir).
  }
});

test('los enlaces internos existen en el idioma del documento', () => {
  for (const lang of SITE_LANGUAGES) {
    for (const route of LEGAL_DOCS) {
      const html = getLegalDoc(route.id, lang).html;
      for (const [, href] of html.matchAll(/href="(\/[^"#]*)/g)) {
        const m = matchPublicPath(href!);
        assert.ok(m, `${lang}:${route.id} → ${href}`);
        assert.equal(m.lang, lang, `${lang}:${route.id} → ${href}`);
      }
    }
  }
});

test('el Anexo A tiene su ancla estable en cada idioma', () => {
  assert.match(getLegalDoc('terms', 'es').html, new RegExp(`<h2 id="${TERMS_ANNEX_A_ANCHOR.es}">Anexo A`));
  assert.match(getLegalDoc('terms', 'en').html, new RegExp(`<h2 id="${TERMS_ANNEX_A_ANCHOR.en}">Annex A`));
});

test('los cupos del agente de demo, con el formato de cada idioma', () => {
  assert.match(getLegalDoc('partnerTerms', 'es').html, /1\.000 mensajes al mes y hasta 500 contactos/);
  assert.match(getLegalDoc('partnerTerms', 'en').html, /1,000 messages/);
});
