/**
 * web-79/web-80: página de invitación del socio (rutas, selector de idioma, lectura en el servidor) y el mensaje
 * de resultado de los formularios del sitio.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INVALID_CODE_KEY, decodeInviteSegment, headerTrialTarget, fetchPartnerInvite, inviteCounterpart, matchInvitePath } from './partner-invite';
import { counterpart } from './site-routes';
import { revealMessage } from '../components/site/revealMessage';
import { validateInvite } from '../components/site/invitation/inviteFormat';
import { SITE_TRIAL_DAYS } from '../components/site/siteTrial';

test('web-80: rutas /partner/X (es), /en/partner/X (en) y la interna /es/partner/X', () => {
  assert.deepEqual(matchInvitePath('/partner/SBVTKNPP2B'), { lang: 'es', segment: 'SBVTKNPP2B', internal: false, legacy: false });
  assert.deepEqual(matchInvitePath('/en/partner/sbvt%20knpp2b/'), { lang: 'en', segment: 'sbvt%20knpp2b', internal: false, legacy: false });
  assert.deepEqual(matchInvitePath('/es/partner/SBVTKNPP2B'), { lang: 'es', segment: 'SBVTKNPP2B', internal: true, legacy: false });
  assert.equal(matchInvitePath('/partner'), null);
  assert.equal(matchInvitePath('/partner/'), null);
  assert.equal(matchInvitePath('/partner/a/b'), null);
  assert.equal(matchInvitePath('/en/partner'), null);
  assert.equal(matchInvitePath('/partner/' + 'x'.repeat(65)), null);
  assert.equal(matchInvitePath('/precios'), null);
});

test('web-80: /partners (el programa) y sus subpáginas no son invitaciones', () => {
  for (const p of ['/partners', '/en/partners', '/partners/directory', '/partners/terms', '/en/partners/directory', '/en/partners/terms', '/partners/SBVTKNPP2B']) {
    assert.equal(matchInvitePath(p), null, p);
  }
});

test('web-80: las rutas de web-79 se reconocen como viejas (el proxy las redirige con 301)', () => {
  assert.deepEqual(matchInvitePath('/invitacion/SBVTKNPP2B'), { lang: 'es', segment: 'SBVTKNPP2B', internal: false, legacy: true });
  assert.deepEqual(matchInvitePath('/en/invitation/SBVTKNPP2B/'), { lang: 'en', segment: 'SBVTKNPP2B', internal: false, legacy: true });
  assert.deepEqual(matchInvitePath('/es/invitation/SBVTKNPP2B'), { lang: 'es', segment: 'SBVTKNPP2B', internal: true, legacy: true });
  assert.equal(matchInvitePath('/invitacion'), null);
  assert.equal(matchInvitePath('/invitacion/a/b'), null);
});

test('selector de idioma: la otra versión conserva el código', () => {
  assert.deepEqual(inviteCounterpart('/partner/SBVTKNPP2B'), { lang: 'en', path: '/en/partner/SBVTKNPP2B' });
  assert.deepEqual(counterpart('/en/partner/SBVTKNPP2B'), { lang: 'es', path: '/partner/SBVTKNPP2B' });
  assert.deepEqual(counterpart('/es/partner/SBVTKNPP2B'), { lang: 'en', path: '/en/partner/SBVTKNPP2B' });
  // El resto del sitio sigue igual
  assert.deepEqual(counterpart('/precios'), { lang: 'en', path: '/en/pricing' });
  assert.deepEqual(counterpart('/partners'), { lang: 'en', path: '/en/partners' });
});

test('web-80: el botón del encabezado baja al formulario en la invitación (los dos idiomas) y en el resto va a /register', () => {
  assert.deepEqual(headerTrialTarget('/partner/SBVTKNPP2B'), { anchor: '#crear' });
  assert.deepEqual(headerTrialTarget('/en/partner/SBVTKNPP2B'), { anchor: '#crear' });
  for (const p of ['/', '/en', '/precios', '/partners', '/en/partners', '/partners/directory']) {
    assert.deepEqual(headerTrialTarget(p), { to: 'register' }, p);
  }
});

test('el segmento se decodifica sin lanzar', () => {
  assert.equal(decodeInviteSegment('sbvt%20knpp2b'), 'sbvt knpp2b');
  assert.equal(decodeInviteSegment('%E0%A4%A'), '%E0%A4%A');
});

function fakeFetch(status: number, body: unknown) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, json: async () => body } as Response;
  }) as unknown as typeof fetch;
  return { impl, calls };
}

test('lectura en el servidor: con el secreto del sitio, caché por código y solo el nombre', async () => {
  const before = process.env['REVALIDATE_SECRET'];
  process.env['REVALIDATE_SECRET'] = 'secreto-de-prueba';
  try {
    const f = fakeFetch(200, { partner: { name: '  Dysruptia ', logo: { src: 'x' }, email: 'no@ex.test' }, trialDays: 15 });
    const res = await fetchPartnerInvite('SBVTKNPP2B', f.impl);
    assert.deepEqual(res, { partner: { name: 'Dysruptia' }, trialDays: 15 }, 'sin logo ni otros campos');
    assert.match(f.calls[0]!.url, /\/api\/partners\/invite\/SBVTKNPP2B$/);
    assert.deepEqual(f.calls[0]!.init.headers, { 'x-site-secret': 'secreto-de-prueba' });
    assert.equal((f.calls[0]!.init as { next?: { revalidate?: number } }).next?.revalidate, 300);
  } finally {
    if (before === undefined) delete process.env['REVALIDATE_SECRET'];
    else process.env['REVALIDATE_SECRET'] = before;
  }
});

test('código inválido: siempre el mismo marcador (una sola entrada de caché) y sin socio', async () => {
  const f = fakeFetch(200, { partner: { name: 'No debería verse' }, trialDays: 20 });
  assert.deepEqual(await fetchPartnerInvite(null, f.impl), { partner: null, trialDays: 20 });
  assert.match(f.calls[0]!.url, new RegExp(`/invite/${INVALID_CODE_KEY}$`));
});

test('días de prueba: los de la API; si falla o responde raro, los del sitio (nunca 14 fijo)', async () => {
  assert.deepEqual(await fetchPartnerInvite('SBVTKNPP2B', fakeFetch(500, {}).impl), { partner: null, trialDays: SITE_TRIAL_DAYS });
  assert.deepEqual(await fetchPartnerInvite('SBVTKNPP2B', fakeFetch(200, { partner: { name: '' }, trialDays: -3 }).impl), {
    partner: null,
    trialDays: SITE_TRIAL_DAYS,
  });
  const boom = (async () => {
    throw new Error('caída');
  }) as unknown as typeof fetch;
  assert.deepEqual(await fetchPartnerInvite('SBVTKNPP2B', boom), { partner: null, trialDays: SITE_TRIAL_DAYS });
});

test('formulario: mismo formato que la API (contraseña con mayúscula y número) y términos', () => {
  assert.deepEqual(validateInvite({ name: 'Ana', email: 'ana@example.test', password: 'Clave1234', terms: true }), {});
  assert.deepEqual(validateInvite({ name: 'A', email: 'ana', password: 'clave', terms: false }), {
    name: true,
    email: true,
    password: true,
    terms: true,
  });
});

test('mensaje de resultado: se desplaza (suave salvo movimiento reducido) y recibe el foco', () => {
  for (const reduced of [false, true]) {
    const calls: unknown[] = [];
    const el = {
      scrollIntoView: (o: unknown) => calls.push(['scroll', o]),
      focus: (o: unknown) => calls.push(['focus', o]),
    } as unknown as HTMLElement;
    revealMessage(el, { matchMedia: () => ({ matches: reduced }) as MediaQueryList });
    assert.deepEqual(calls, [
      ['scroll', { behavior: reduced ? 'auto' : 'smooth', block: 'center' }],
      ['focus', { preventScroll: true }],
    ]);
  }
  revealMessage(null, { matchMedia: () => ({ matches: false }) as MediaQueryList });
});
