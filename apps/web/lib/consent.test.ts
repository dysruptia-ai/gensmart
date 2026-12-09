import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  CONSENT_DEFAULT_SCRIPT,
  CONSENT_POLICY_VERSION,
  NO_CONSENT_PATH_RE,
  consentCookie,
  consentUpdate,
  cookieMatches,
  parseConsentMode,
  prefixesToClear,
  parseGtmId,
  readConsent,
  shouldLoadGtm,
  urlHasSecret,
} from './consent';

test('NEXT_PUBLIC_GTM_ID vacía o mal formada = no se carga nada', () => {
  assert.equal(parseGtmId(undefined), null);
  assert.equal(parseGtmId(''), null);
  assert.equal(parseGtmId('G-99K74HCEZE'), null);
  assert.equal(parseGtmId('GTM-TG68VK9C'), 'GTM-TG68VK9C');
  assert.equal(parseGtmId(' gtm-tg68vk9c '), 'GTM-TG68VK9C');
});

test('NEXT_PUBLIC_CONSENT_MODE: basic por defecto', () => {
  assert.equal(parseConsentMode(undefined), 'basic');
  assert.equal(parseConsentMode('otro'), 'basic');
  assert.equal(parseConsentMode('advanced'), 'advanced');
});

test('gs_consent: ida y vuelta, 180 días, Secure solo en https', () => {
  const c = { version: CONSENT_POLICY_VERSION, analytics: true, ads: false };
  const cookie = consentCookie(c, true);
  assert.match(cookie, /^gs_consent=[^;]+; Max-Age=15552000; Path=\/; SameSite=Lax; Secure$/);
  assert.doesNotMatch(consentCookie(c, false), /Secure/);
  const value = cookie.split(';')[0]!;
  assert.deepEqual(readConsent(`foo=1; ${value}; bar=2`), c);
});

test('gs_consent de otra versión, dañada o ausente = volver a preguntar', () => {
  const old = consentCookie({ version: '2026-11-25', analytics: true, ads: true }, false).split(';')[0]!;
  assert.equal(readConsent(old), null);
  assert.equal(readConsent('gs_consent=basura'), null);
  assert.equal(readConsent('gs_consent=%E0%A4%A'), null);
  assert.equal(readConsent(''), null);
});

test('consent update con lo elegido (Consent Mode v2)', () => {
  assert.deepEqual(consentUpdate({ analytics: true, ads: false }), {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    analytics_storage: 'granted',
  });
  assert.deepEqual(consentUpdate({ analytics: false, ads: false }), {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    analytics_storage: 'denied',
  });
});

test('basic: sin consentimiento o rechazado no se carga GTM; advanced siempre', () => {
  assert.equal(shouldLoadGtm('basic', null), false);
  assert.equal(shouldLoadGtm('basic', { analytics: false, ads: false }), false);
  assert.equal(shouldLoadGtm('basic', { analytics: true, ads: false }), true);
  assert.equal(shouldLoadGtm('advanced', null), true);
});

test('URLs con secreto: GTM espera a que la página las limpie', () => {
  assert.equal(urlHasSecret('/verify-email', '?token=abc'), true);
  assert.equal(urlHasSecret('/register/google', '?t=abc'), true);
  assert.equal(urlHasSecret('/dashboard/billing', '?success=1&session_id=cs_test_1'), true);
  assert.equal(urlHasSecret('/reset-password/abc', ''), true);
  assert.equal(urlHasSecret('/org-access/abc', ''), true);
  assert.equal(urlHasSecret('/precios', '?plan=pro&utm_source=x'), false);
});

test('sin nada en /widget/* ni /admin/*', () => {
  for (const p of ['/widget/abc', '/widget', '/admin', '/admin/partners']) assert.match(p, NO_CONSENT_PATH_RE, p);
  for (const p of ['/', '/precios', '/dashboard', '/widgets-x', '/administrar']) assert.doesNotMatch(p, NO_CONSENT_PATH_RE, p);
});

test('script en línea: los valores por defecto de Google, con dataLayer.push(arguments), sin red', () => {
  const pushed: unknown[] = [];
  const win: Record<string, unknown> = { dataLayer: pushed };
  new Function('window', 'location', CONSENT_DEFAULT_SCRIPT)(win, { pathname: '/precios' });
  const args = Array.from(pushed[0] as ArrayLike<unknown>);
  assert.equal(Object.prototype.toString.call(pushed[0]), '[object Arguments]');
  assert.deepEqual(args, [
    'consent',
    'default',
    {
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
      analytics_storage: 'denied',
      functionality_storage: 'granted',
      security_storage: 'granted',
      wait_for_update: 500,
    },
  ]);
  assert.doesNotMatch(CONSENT_DEFAULT_SCRIPT, /googletagmanager|https?:/);
  // En el widget no hace nada
  const widget: Record<string, unknown> = {};
  new Function('window', 'location', CONSENT_DEFAULT_SCRIPT)(widget, { pathname: '/widget/abc' });
  assert.equal(widget['dataLayer'], undefined);
});

test('la versión de gs_consent es la "Última actualización" de la Política de cookies (es y en)', () => {
  for (const file of ['es/politica-de-cookies.md', 'en/cookie-policy.md']) {
    const md = readFileSync(path.join(__dirname, '..', 'content', 'legal', file), 'utf-8');
    assert.match(md, new RegExp(`lastUpdated: "${CONSENT_POLICY_VERSION}"`), file);
  }
});

test('web-75: al retirar una categoría se borran solo sus cookies; aceptar no borra nada', () => {
  const names = ['_ga', '_ga_99K74HCEZE', '_gcl_au', '_gcl_aw', '_gcl_dc', '_fbp', '_fbc', 'gs_consent', 'refresh_token', '_gat', '_fbx'];
  const cleared = (prev: { analytics: boolean; ads: boolean } | null, next: { analytics: boolean; ads: boolean }) =>
    names.filter((n) => cookieMatches(n, prefixesToClear(prev, next)));
  assert.deepEqual(cleared({ analytics: true, ads: true }, { analytics: false, ads: true }), ['_ga', '_ga_99K74HCEZE']);
  assert.deepEqual(cleared({ analytics: true, ads: true }, { analytics: true, ads: false }), ['_gcl_au', '_gcl_aw', '_gcl_dc', '_fbp', '_fbc']);
  assert.deepEqual(cleared({ analytics: true, ads: true }, { analytics: false, ads: false }), ['_ga', '_ga_99K74HCEZE', '_gcl_au', '_gcl_aw', '_gcl_dc', '_fbp', '_fbc']);
  assert.deepEqual(cleared({ analytics: false, ads: false }, { analytics: true, ads: true }), []);
  assert.deepEqual(cleared(null, { analytics: false, ads: false }), []);
  assert.deepEqual(cleared({ analytics: true, ads: false }, { analytics: true, ads: false }), []);
});

test('web-75: gs_consent de la versión 2026-12-05 vuelve a preguntar', () => {
  const old = consentCookie({ version: '2026-12-05', analytics: true, ads: true }, false).split(';')[0]!;
  assert.equal(readConsent(old), null);
  assert.equal(CONSENT_POLICY_VERSION, '2026-12-10');
});
