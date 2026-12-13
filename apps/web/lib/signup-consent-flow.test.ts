/**
 * `sign_up` de punta a punta en el navegador (sin React ni red): el caso de Nilson. Llega sin cookie de
 * consentimiento, acepta en el banner en esa misma página y se registra. Usa el store real
 * (lib/consent-store.ts) y lib/analytics.ts con `window`/`document` falsos: `gtm.js` no se descarga (solo
 * se registra el <script> que se habría insertado) y la respuesta de la API se da por buena.
 *
 * Cada escenario carga el store de nuevo (fuera de la caché de `require`): su estado (`ready`,
 * `__gsGtmLoaded`) es por página.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { stripGoogleSignupMarker, trackGoogleSignUpOnce, trackSignUp, withGoogleSignupMarker } from './analytics';

process.env.NEXT_PUBLIC_GTM_ID = 'GTM-TEST123';

// ── Navegador falso ────────────────────────────────────────────────────────────────────────────────────
const jar = new Map<string, string>();
const scripts: string[] = [];
const local = new Map<string, string>();
const fakeWindow = {
  dataLayer: [] as unknown[],
  location: { pathname: '/', search: '', hash: '', hostname: 'app.gensmart.co', protocol: 'https:' },
  history: { state: null, replaceState: (_s: unknown, _t: string, url: string) => go(url) },
  localStorage: { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v) },
} as {
  dataLayer: unknown[];
  location: { pathname: string; search: string; hash: string; hostname: string; protocol: string };
  history: { state: null; replaceState: (s: unknown, t: string, url: string) => void };
  localStorage: { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
  __gsGtmLoaded?: number;
  __gsConsentDefault?: number;
};
const fakeDocument = {
  get cookie(): string {
    return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  },
  set cookie(raw: string) {
    const [pair, ...attrs] = raw.split(';');
    const eq = pair!.indexOf('=');
    const name = pair!.slice(0, eq).trim();
    if (attrs.some((a) => a.trim() === 'Max-Age=0')) jar.delete(name);
    else jar.set(name, pair!.slice(eq + 1).trim());
  },
  createElement: () => ({ async: false, src: '' }),
  head: { appendChild: (el: { src: string }) => void scripts.push(el.src) },
};
const g = globalThis as unknown as Record<string, unknown>;
g.window = fakeWindow;
g.document = fakeDocument;

function go(url: string): void {
  const u = new URL(url, 'https://app.gensmart.co');
  fakeWindow.location.pathname = u.pathname;
  fakeWindow.location.search = u.search;
  fakeWindow.location.hash = u.hash;
}

type Store = typeof import('./consent-store');
/** Una "carga de página": store nuevo, `dataLayer` vacío, sin GTM. */
async function loadPage(url: string): Promise<Store> {
  go(url);
  fakeWindow.dataLayer = [];
  delete fakeWindow.__gsGtmLoaded;
  delete fakeWindow.__gsConsentDefault;
  const path = require.resolve('./consent-store');
  delete require.cache[path];
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('./consent-store') as Store;
}

const flush = () => new Promise((r) => setTimeout(r, 20));
const isArgs = (e: unknown): e is IArguments => Object.prototype.toString.call(e) === '[object Arguments]';
/** El `dataLayer` en una forma comparable: `gtag(...)` como `['consent','update',{…}]`. */
const layer = () => fakeWindow.dataLayer.map((e) => (isArgs(e) ? Array.from(e) : e));
const indexOf = (pred: (e: unknown) => boolean) => layer().findIndex(pred);
const consentUpdateIdx = () => indexOf((e) => Array.isArray(e) && e[0] === 'consent' && e[1] === 'update');
const gtmIdx = () => indexOf((e) => (e as { event?: string })?.event === 'gtm.js');
const signUps = () => layer().filter((e) => (e as { event?: string })?.event === 'sign_up') as Array<Record<string, unknown>>;

const EMAIL = 'Nilson.Prueba+x@Gmail.com';
const HEX64 = /^[a-f0-9]{64}$/;

beforeEach(() => {
  jar.clear();
  local.clear();
  scripts.length = 0;
});

/** Lo que hace /register al recibir la respuesta exitosa de la API (app/(platform)/(auth)/register/page.tsx). */
async function emailRegisterSucceeds(flow: 'normal' | 'partner_invite'): Promise<void> {
  const apiResponse = { message: 'ok', email: EMAIL.trim(), promoApplied: false };
  await trackSignUp({ method: 'email', flow, promo: 'no' }, apiResponse.email);
}

function assertNoPlainEmail(): void {
  const dump = JSON.stringify(layer()).toLowerCase();
  assert.equal(dump.includes('nilson'), false, 'el correo en claro no llega al dataLayer');
  assert.equal(dump.includes('@'), false);
}

// ── /register con correo ───────────────────────────────────────────────────────────────────────────────
for (const url of ['/register', '/register?plan=pro&ref=abc123&promo=NAVIDAD']) {
  test(`${url}: sin cookie → acepta todo → consent update, gtm.js y sign_up (con hash, sin correo)`, async () => {
    const store = await loadPage(url);
    store.initConsent();
    assert.equal(store.getConsentSnapshot().panel, 'banner', 'sale el banner');
    assert.equal(gtmIdx(), -1, 'sin consentimiento no se carga GTM');

    store.acceptAll();
    await emailRegisterSucceeds('normal');
    await flush();

    const upd = layer()[consentUpdateIdx()] as unknown[];
    assert.deepEqual(upd[2], { ad_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted', analytics_storage: 'granted' });
    assert.deepEqual(scripts, ['https://www.googletagmanager.com/gtm.js?id=GTM-TEST123'], '?plan/?ref/?promo no bloquean GTM');
    const su = signUps();
    assert.equal(su.length, 1);
    assert.ok(consentUpdateIdx() < gtmIdx() && gtmIdx() < indexOf((e) => (e as { event?: string })?.event === 'sign_up'));
    assert.deepEqual({ ...su[0], user_data: undefined }, { event: 'sign_up', method: 'email', flow: 'normal', promo: 'no', user_data: undefined });
    assert.match((su[0]!.user_data as { sha256_email_address: string }).sha256_email_address, HEX64);
    assertNoPlainEmail();
  });
}

test('/register: solo analítica → sign_up sin user_data', async () => {
  const store = await loadPage('/register');
  store.initConsent();
  store.saveConsent({ analytics: true, ads: false });
  await emailRegisterSucceeds('normal');
  await flush();
  const upd = layer()[consentUpdateIdx()] as unknown[];
  assert.deepEqual(upd[2], { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'granted' });
  assert.equal(scripts.length, 1);
  assert.deepEqual(signUps(), [{ event: 'sign_up', method: 'email', flow: 'normal', promo: 'no' }]);
});

test('/register: todo rechazado → GTM no se carga', async () => {
  const store = await loadPage('/register');
  store.initConsent();
  store.rejectAll();
  await emailRegisterSucceeds('normal');
  await flush();
  assert.equal(scripts.length, 0);
  assert.equal(gtmIdx(), -1);
  assert.equal(signUps()[0]!.user_data, undefined, 'sin publicidad no hay hash');
});

// ── /partner/CODIGO (invitación del socio, layout del sitio) ────────────────────────────────────────────
test('/partner/CODIGO: acepta todo → gtm.js y sign_up email/partner_invite con hash', async () => {
  const store = await loadPage('/partner/ABC123');
  store.initConsent();
  store.acceptAll();
  await emailRegisterSucceeds('partner_invite');
  await flush();
  assert.equal(scripts.length, 1);
  const su = signUps();
  assert.equal(su.length, 1);
  assert.equal(su[0]!.flow, 'partner_invite');
  assert.match((su[0]!.user_data as { sha256_email_address: string }).sha256_email_address, HEX64);
  assertNoPlainEmail();
});

test('/partner/CODIGO: solo analítica → sin user_data; rechazado → sin GTM', async () => {
  let store = await loadPage('/partner/ABC123');
  store.initConsent();
  store.saveConsent({ analytics: true, ads: false });
  await emailRegisterSucceeds('partner_invite');
  await flush();
  assert.deepEqual(signUps(), [{ event: 'sign_up', method: 'email', flow: 'partner_invite', promo: 'no' }]);

  jar.clear();
  scripts.length = 0;
  store = await loadPage('/partner/ABC123');
  store.initConsent();
  store.rejectAll();
  assert.equal(scripts.length, 0);
});

// ── Google: /register/google?t=… (token: sin GTM) → destino con ?signup=google ─────────────────────────
/** Lo que hace GoogleSignupTracker con la sesión cargada. */
function googleTracker(store: Store, userId: string): void {
  const marker = stripGoogleSignupMarker(fakeWindow.location.pathname, fakeWindow.location.search, fakeWindow.location.hash);
  if (!marker) return;
  trackGoogleSignUpOnce(userId, { flow: marker.inviteFlow ? 'partner_invite' : 'normal', promo: marker.promo }, EMAIL);
  fakeWindow.history.replaceState(null, '', marker.url);
  store.markUrlClean();
}

for (const [label, choice, loads, hashed] of [
  ['acepta todo', { analytics: true, ads: true }, true, true],
  ['solo analítica', { analytics: true, ads: false }, true, false],
  ['rechaza todo', { analytics: false, ads: false }, false, false],
] as const) {
  test(`Google: acepta en /register/google?t=… (${label}) → sign_up google en el destino`, async () => {
    const store = await loadPage('/register/google?t=TOKEN_DE_UN_SOLO_USO');
    store.initConsent();
    store.saveConsent(choice);
    assert.equal(scripts.length, 0, 'con el token en la URL no se carga GTM');

    // Navegación cliente al destino (router.replace): misma página, mismo store
    go(withGoogleSignupMarker('/welcome', false));
    googleTracker(store, '6f1c2a7e-0000-4000-8000-0000000000aa');
    await flush();

    assert.equal(scripts.length, loads ? 1 : 0);
    assert.equal(fakeWindow.location.search, '', 'URL limpia');
    const su = signUps();
    assert.equal(su.length, 1);
    assert.deepEqual({ ...su[0], user_data: undefined }, { event: 'sign_up', method: 'google', flow: 'normal', promo: 'no', user_data: undefined });
    assert.equal(su[0]!.user_data !== undefined, hashed);
    assertNoPlainEmail();
    if (loads) assert.ok(consentUpdateIdx() < gtmIdx());
  });
}

test('Google socio (formulario del sitio): /auth/google/done?signup=google → sign_up una vez', async () => {
  // La API ahora agrega `signup=google` al volver con la cuenta de socio recién creada
  jar.set('gs_consent', encodeURIComponent(`v=${(await import('./consent')).CONSENT_POLICY_VERSION}&a=1&m=1`));
  const store = await loadPage('/auth/google/done?from=%2Fdashboard%2Fpartners&signup=google');
  store.initConsent();
  googleTracker(store, '6f1c2a7e-0000-4000-8000-0000000000bb');
  // Llega al destino y el tracker vuelve a correr: no repite
  go('/dashboard/partners?signup=google');
  googleTracker(store, '6f1c2a7e-0000-4000-8000-0000000000bb');
  await flush();
  assert.equal(scripts.length, 1);
  assert.equal(signUps().length, 1);
});
