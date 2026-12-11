/**
 * web-76: `sign_up` del registro con Google (marcador `?signup=google`, una vez por usuario) y correo
 * cifrado en `user_data` (solo con consentimiento de publicidad). Sin red: `window`/`document` falsos.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeEmailForHash,
  sha256Hex,
  stripGoogleSignupMarker,
  trackGoogleSignUpOnce,
  trackSignUp,
  withGoogleSignupMarker,
} from './analytics';
import { CONSENT_POLICY_VERSION, shouldLoadGtm, readConsent } from './consent';

const store = new Map<string, string>();
const fakeWindow = {
  dataLayer: [] as unknown[],
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
};
const fakeDocument = { cookie: '' };
(globalThis as unknown as { window: typeof fakeWindow }).window = fakeWindow;
(globalThis as unknown as { document: typeof fakeDocument }).document = fakeDocument;

const consentCookie = (analytics: boolean, ads: boolean) =>
  `gs_consent=${encodeURIComponent(`v=${CONSENT_POLICY_VERSION}&a=${analytics ? 1 : 0}&m=${ads ? 1 : 0}`)}`;
const flush = () => new Promise((r) => setTimeout(r, 20));

beforeEach(() => {
  fakeWindow.dataLayer.length = 0;
  store.clear();
  fakeDocument.cookie = consentCookie(true, true);
});

// SHA-256 calculados aparte (`printf … | shasum -a 256`)
const HASH_JSMITH_GMAIL = '2d974c2de0956a540ed36cfa50622b60ab5de35cec066ad1b6d02832f96bbf81';
const HASH_ANA = 'a07616677c5b9be9d378646a461a7aecd6d35a41106431d912fbfee20b0e1a51';

test('cookie de prueba válida para readConsent', () => {
  assert.deepEqual(readConsent(fakeDocument.cookie), { version: CONSENT_POLICY_VERSION, analytics: true, ads: true });
});

test('normalización: minúsculas, sin espacios; Gmail sin puntos ni +etiqueta', () => {
  assert.equal(normalizeEmailForHash('  J.Smith+promo@Gmail.com '), 'jsmith@gmail.com');
  assert.equal(normalizeEmailForHash('j.smith@googlemail.com'), 'jsmith@googlemail.com');
  assert.equal(normalizeEmailForHash('Ana.Perez+x@Empresa.co'), 'ana.perez+x@empresa.co', 'fuera de Gmail no se tocan puntos ni +');
});

test('el hash coincide con un valor conocido', async () => {
  assert.equal(await sha256Hex(normalizeEmailForHash('J.Smith+promo@gmail.com')), HASH_JSMITH_GMAIL);
  assert.equal(await sha256Hex('ana.perez@empresa.co'), HASH_ANA);
});

test('registro con correo + publicidad aceptada → user_data.sha256_email_address; nunca el correo en claro', async () => {
  await trackSignUp({ method: 'email', flow: 'normal', promo: 'no' }, 'Ana.Perez@Empresa.co');
  assert.deepEqual(fakeWindow.dataLayer, [
    { event: 'sign_up', method: 'email', flow: 'normal', promo: 'no', user_data: { sha256_email_address: HASH_ANA } },
  ]);
  assert.equal(JSON.stringify(fakeWindow.dataLayer).toLowerCase().includes('ana.perez'), false);
  assert.equal(JSON.stringify(fakeWindow.dataLayer).includes('@'), false);
});

test('sin consentimiento de publicidad (solo analítica) → sin user_data', async () => {
  fakeDocument.cookie = consentCookie(true, false);
  await trackSignUp({ method: 'email', flow: 'normal', promo: 'no' }, 'ana.perez@empresa.co');
  assert.deepEqual(fakeWindow.dataLayer, [{ event: 'sign_up', method: 'email', flow: 'normal', promo: 'no' }]);
});

test('sin cookie de consentimiento → sin user_data, y GTM no se carga (modo basic)', async () => {
  fakeDocument.cookie = '';
  await trackSignUp({ method: 'email', flow: 'normal', promo: 'no' }, 'ana.perez@empresa.co');
  assert.equal('user_data' in (fakeWindow.dataLayer[0] as object), false);
  assert.equal(shouldLoadGtm('basic', readConsent(fakeDocument.cookie)), false);
});

test('registro nuevo con Google → un sign_up method google (flow, promo, hash)', async () => {
  const href = withGoogleSignupMarker('/welcome', false);
  assert.equal(href, '/welcome?signup=google');
  const m = stripGoogleSignupMarker('/welcome', '?signup=google');
  assert.deepEqual(m, { url: '/welcome', promo: false, inviteFlow: false });
  assert.equal(trackGoogleSignUpOnce('6f1c2a7e-0000-4000-8000-000000000001', { flow: 'normal', promo: m!.promo }, 'J.Smith@gmail.com'), true);
  await flush();
  assert.deepEqual(fakeWindow.dataLayer, [
    { event: 'sign_up', method: 'google', flow: 'normal', promo: 'no', user_data: { sha256_email_address: HASH_JSMITH_GMAIL } },
  ]);
});

test('inicio de sesión con Google (sin marcador) → ningún sign_up', () => {
  assert.equal(stripGoogleSignupMarker('/dashboard', ''), null);
  assert.equal(stripGoogleSignupMarker('/dashboard', '?from=x'), null);
});

test('recargar con el marcador → ningún sign_up más (por id de usuario)', async () => {
  const id = '6f1c2a7e-0000-4000-8000-000000000002';
  assert.equal(trackGoogleSignUpOnce(id, { flow: 'normal', promo: false }), true);
  assert.equal(trackGoogleSignUpOnce(id, { flow: 'normal', promo: false }), false);
  await flush();
  assert.equal(fakeWindow.dataLayer.length, 1);
});

test('con ?promo=NAVIDAD25 → signup_promo=yes y promo yes; la URL limpia conserva el resto', async () => {
  const href = withGoogleSignupMarker('/welcome?from=%2Fdashboard%2Fbilling', true);
  assert.equal(href, '/welcome?from=%2Fdashboard%2Fbilling&signup=google&signup_promo=yes');
  const m = stripGoogleSignupMarker('/welcome', href.slice('/welcome'.length));
  assert.deepEqual(m, { url: '/welcome?from=%2Fdashboard%2Fbilling', promo: true, inviteFlow: false });
  trackGoogleSignUpOnce('6f1c2a7e-0000-4000-8000-000000000003', { flow: 'partner', promo: true });
  await flush();
  assert.deepEqual(fakeWindow.dataLayer, [{ event: 'sign_up', method: 'google', flow: 'partner', promo: 'yes' }]);
});

test('sign_up queda en el dataLayer aunque GTM no esté cargado (sin consentimiento, sin user_data)', async () => {
  fakeDocument.cookie = '';
  trackGoogleSignUpOnce('6f1c2a7e-0000-4000-8000-000000000004', { flow: 'normal', promo: false }, 'x@gmail.com');
  await flush();
  assert.deepEqual(fakeWindow.dataLayer, [{ event: 'sign_up', method: 'google', flow: 'normal', promo: 'no' }]);
});

test('web-79: registro con Google desde la invitación del socio → flow partner_invite y URL limpia', async () => {
  const href = withGoogleSignupMarker('/welcome', false, true);
  assert.equal(href, '/welcome?signup=google&signup_flow=partner_invite');
  const m = stripGoogleSignupMarker('/welcome', href.slice('/welcome'.length));
  assert.deepEqual(m, { url: '/welcome', promo: false, inviteFlow: true });
  trackGoogleSignUpOnce('6f1c2a7e-0000-4000-8000-000000000079', { flow: 'partner_invite', promo: false });
  await flush();
  assert.deepEqual(fakeWindow.dataLayer.at(-1), { event: 'sign_up', method: 'google', flow: 'partner_invite', promo: 'no' });
});
