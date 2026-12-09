/**
 * web-62: idioma, diccionario y enlace de «Funciona con GenSmart» del widget. web-70: el aviso de IA,
 * la otra excepción en la que el widget nombra a GenSmart (su política de privacidad). Pruebas puras.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { poweredByUrl, WIDGET_TEXT, widgetLanguage, showAiNotice } from './widget-text';

test('idioma: español solo si el navegador empieza por es', () => {
  assert.equal(widgetLanguage('es-CO'), 'es');
  assert.equal(widgetLanguage('es'), 'es');
  assert.equal(widgetLanguage('ES-mx'), 'es');
  assert.equal(widgetLanguage('en-US'), 'en');
  assert.equal(widgetLanguage('pt-BR'), 'en');
  assert.equal(widgetLanguage(''), 'en');
  assert.equal(widgetLanguage(undefined), 'en');
});

test('diccionario: las mismas claves en ES y EN, sin textos vacíos', () => {
  assert.deepEqual(Object.keys(WIDGET_TEXT.es).sort(), Object.keys(WIDGET_TEXT.en).sort());
  for (const lang of ['es', 'en'] as const) {
    for (const [k, v] of Object.entries(WIDGET_TEXT[lang])) assert.ok(v.trim(), `${lang}.${k}`);
  }
});

test('diccionario: nada de planes, límites, pagos ni GenSmart (el aviso de IA va aparte)', () => {
  for (const lang of ['es', 'en'] as const) {
    for (const [k, v] of Object.entries(WIDGET_TEXT[lang])) {
      assert.doesNotMatch(v, /plan|l[ií]mite|limit|pago|payment|upgrade|gensmart|online/i, `${lang}.${k}`);
    }
  }
});

test('«Funciona con GenSmart»: con slug lleva utm_content codificado', () => {
  assert.equal(
    poweredByUrl('es', 'flores ana&co'),
    'https://www.gensmart.co/?utm_source=widget&utm_medium=referral&utm_campaign=powered-by&utm_content=flores%20ana%26co'
  );
  assert.equal(
    poweredByUrl('en', 'flores-ana'),
    'https://www.gensmart.co/en?utm_source=widget&utm_medium=referral&utm_campaign=powered-by&utm_content=flores-ana'
  );
});

test('«Funciona con GenSmart»: sin slug va sin utm_content', () => {
  assert.equal(poweredByUrl('es', undefined), 'https://www.gensmart.co/?utm_source=widget&utm_medium=referral&utm_campaign=powered-by');
  assert.equal(poweredByUrl('en', null), 'https://www.gensmart.co/en?utm_source=widget&utm_medium=referral&utm_campaign=powered-by');
});

// ── web-70: aviso de IA ──────────────────────────────────────────────────────
import { aiNotice, aiNoticeText, GENSMART_PRIVACY_URL } from './widget-text';

test('aviso ES: con empresa, voz, URL y contacto', () => {
  const txt = aiNoticeText('es', { orgName: 'Acme', voice: true, privacyUrl: 'https://acme.co/p', privacyContact: 'hola@acme.co' });
  assert.equal(
    txt,
    'Estás hablando con un asistente de inteligencia artificial de Acme. Guardamos esta conversación y la procesan proveedores tecnológicos externos para responderte. Al continuar, aceptas este tratamiento.\n' +
      'Si envías una nota de voz, la transcribiremos de forma automática con un proveedor externo para entender tu mensaje.\n' +
      'Más información en la política de privacidad de Acme y en la de GenSmart.\n' +
      'Si prefieres hablar con una persona, escríbenos a hola@acme.co.'
  );
  const links = aiNotice('es', { orgName: 'Acme', voice: true, privacyUrl: 'https://acme.co/p' }).flat().filter((s) => s.href);
  assert.deepEqual(links.map((l) => l.href), ['https://acme.co/p', GENSMART_PRIVACY_URL.es]);
});

test('aviso ES: sin empresa, sin voz, sin URL ni contacto', () => {
  assert.equal(
    aiNoticeText('es', { voice: false }),
    'Estás hablando con un asistente de inteligencia artificial. Guardamos esta conversación y la procesan proveedores tecnológicos externos para responderte. Al continuar, aceptas este tratamiento.\n' +
      'Más información en la política de privacidad de GenSmart.'
  );
});

test('aviso EN: con y sin empresa, voz, URL y contacto', () => {
  assert.equal(
    aiNoticeText('en', { orgName: 'Acme', voice: true, privacyUrl: 'https://acme.co/p', privacyContact: '+1 555 0100' }),
    'You are chatting with an artificial intelligence assistant for Acme. We store this conversation and it is processed by third-party technology providers so we can reply to you. By continuing, you accept this processing.\n' +
      'If you send a voice message, we will automatically transcribe it with a third-party provider to understand your message.\n' +
      "More information in Acme's privacy policy and GenSmart's.\n" +
      'If you prefer to talk to a person, contact us at +1 555 0100.'
  );
  assert.equal(
    aiNoticeText('en', { orgName: null, voice: false }),
    'You are chatting with an artificial intelligence assistant. We store this conversation and it is processed by third-party technology providers so we can reply to you. By continuing, you accept this processing.\n' +
      "More information in GenSmart's privacy policy."
  );
});

test('aviso: enlace de GenSmart sin UTM, en el idioma', () => {
  assert.equal(GENSMART_PRIVACY_URL.es, 'https://www.gensmart.co/legal/politica-de-privacidad');
  assert.equal(GENSMART_PRIVACY_URL.en, 'https://www.gensmart.co/en/legal/privacy-policy');
  for (const lang of ['es', 'en'] as const) {
    const hrefs = aiNotice(lang, { voice: false }).flat().filter((s) => s.href).map((s) => s.href);
    assert.deepEqual(hrefs, [GENSMART_PRIVACY_URL[lang]]);
    assert.doesNotMatch(hrefs[0]!, /utm_/);
  }
});

test('aviso: GenSmart solo aparece en el enlace a su política (excepción del diccionario)', () => {
  for (const lang of ['es', 'en'] as const) {
    for (const seg of aiNotice(lang, { orgName: 'Acme', voice: true, privacyUrl: 'https://a.co', privacyContact: 'x' }).flat()) {
      if (/gensmart/i.test(seg.text)) assert.ok(seg.href === GENSMART_PRIVACY_URL[lang], seg.text);
    }
  }
});

test('web-75: el aviso se oculta solo con show_ai_notice === false; config vieja sin la clave lo muestra', () => {
  assert.equal(showAiNotice({}), true);
  assert.equal(showAiNotice({ show_ai_notice: true }), true);
  assert.equal(showAiNotice({ show_ai_notice: false }), false);
  assert.equal(showAiNotice({ show_ai_notice: 'false' }), true);
});
