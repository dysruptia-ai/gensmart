import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bandIsError, bandMessageKey, bandPrecheck, bandStatusFromResponse } from './newsletterBandState';

void test('banda: correo inválido y Turnstile pendiente se frenan antes de enviar', () => {
  assert.equal(bandPrecheck('no-es-correo', false, ''), 'invalid');
  assert.equal(bandPrecheck('  ana@empresa.com ', false, ''), null);
  assert.equal(bandPrecheck('ana@empresa.com', true, ''), 'captcha');
  assert.equal(bandPrecheck('ana@empresa.com', true, 'tok'), null);
});

void test('banda: respuesta de la API → estado (2xx siempre "revisa tu correo")', () => {
  assert.equal(bandStatusFromResponse(202, undefined), 'ok');
  assert.equal(bandStatusFromResponse(429, 'RATE_LIMIT_EXCEEDED'), 'tooMany');
  assert.equal(bandStatusFromResponse(400, 'CAPTCHA_FAILED'), 'captcha');
  assert.equal(bandStatusFromResponse(400, 'VALIDATION_ERROR'), 'invalid');
  assert.equal(bandStatusFromResponse(500, undefined), 'error');
});

void test('banda: mensajes y si son de error; "enviando" no muestra mensaje', () => {
  assert.equal(bandMessageKey('sending'), '');
  assert.equal(bandMessageKey('idle'), '');
  assert.equal(bandMessageKey('ok'), 'site.blog.newsletter.ok');
  assert.equal(bandMessageKey('invalid'), 'site.blog.newsletter.invalid');
  assert.equal(bandIsError('ok'), false);
  assert.equal(bandIsError('error'), true);
  assert.equal(bandIsError('sending'), false);
});

void test('banda: el texto de "ok" pide confirmar desde el correo, nunca dice "quedaste suscrito"', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const [lang, expected] of [
    ['es', 'Revisa tu correo para confirmar la suscripción.'],
    ['en', 'Check your email to confirm your subscription.'],
  ] as const) {
    const json = JSON.parse(await readFile(new URL(`../../../i18n/site/${lang}.json`, import.meta.url), 'utf8')) as {
      site: { blog: { newsletter: Record<string, string> } };
    };
    assert.equal(json.site.blog.newsletter['ok'], expected);
    assert.ok(!/suscrito|subscribed\b/i.test(json.site.blog.newsletter['ok'] ?? ''));
  }
});
