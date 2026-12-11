/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-79: página de invitación del socio.
 * - Siempre: quién invita (solo el nombre: el de la ficha o el de Admin), la misma respuesta para inexistente,
 *   inválido y no aprobado (la misma consulta), el secreto del sitio, la ruta de la invitación, `source` en el
 *   estado de OAuth, y el límite de clics.
 * - Con WEB79_DB_TEST=1 (Postgres real; filas `@example.test` propias que se borran al final; SMTP_HOST vacío):
 *   la consulta real con ficha publicada, sin ficha, con ficha sin publicar, no aprobado, minúsculas y espacios;
 *   el clic solo de socios aprobados; el registro sin nombre de negocio queda atribuido por `ref` y la
 *   organización toma el nombre de la persona; el registro pendiente de Google devuelve `source`.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { PARTNER_INVITE_PATHS, partnerInvitePath, registerSchema } from '@gensmart/shared';
import { PARTNER_INVITE_SQL, getPartnerInvite, toInviteInfo, type InviteDeps } from './partner-invite.service';
import { PARTNER_CLICK_RATE_LIMIT, PARTNER_INVITE_RATE_LIMIT, isSiteServerRequest } from '../routes/partners';
import { startOAuth, consumeOAuthState, type KeyValueStore } from './social-auth.service';
import type { OAuthProvider } from './oauth/types';

function memoryStore(): KeyValueStore {
  const data = new Map<string, string>();
  return {
    async set(k: string, v: string) {
      data.set(k, v);
      return 'OK';
    },
    async get(k: string) {
      return data.get(k) ?? null;
    },
    async getdel(k: string) {
      const v = data.get(k) ?? null;
      data.delete(k);
      return v;
    },
    async del(k: string) {
      data.delete(k);
      return 1;
    },
  };
}

test('ruta de la invitación: /invitacion/CODIGO y /en/invitation/CODIGO', () => {
  assert.deepEqual(PARTNER_INVITE_PATHS, { es: '/invitacion', en: '/en/invitation' });
  assert.equal(partnerInvitePath('SBVTKNPP2B', 'es'), '/invitacion/SBVTKNPP2B');
  assert.equal(partnerInvitePath('SBVTKNPP2B', 'en'), '/en/invitation/SBVTKNPP2B');
});

test('quién invita: el nombre de la ficha publicada o, sin ficha, el de Admin; nunca otro dato', () => {
  assert.deepEqual(toInviteInfo({ display_name: 'Nombre Admin', profile_name: 'Dysruptia' }), { name: 'Dysruptia' });
  assert.deepEqual(toInviteInfo({ display_name: 'Nombre Admin', profile_name: null }), { name: 'Nombre Admin' });
  assert.deepEqual(toInviteInfo({ display_name: '  Con espacios ', profile_name: '   ' }), { name: 'Con espacios' });
  assert.equal(toInviteInfo({ display_name: ' ', profile_name: null }), null);
  assert.equal(toInviteInfo({ display_name: 'x'.repeat(300), profile_name: null })!.name.length, 120);
  // Solo el nombre: sin logo ni correo en la forma pública
  assert.deepEqual(Object.keys(toInviteInfo({ display_name: 'A', profile_name: null })!), ['name']);
  // La consulta no lee logos, ni correo, y solo socios aprobados
  assert.doesNotMatch(PARTNER_INVITE_SQL, /logo|email/i);
  assert.match(PARTNER_INVITE_SQL, /p\.status = 'approved'/);
  assert.match(PARTNER_INVITE_SQL, /dp\.published/);
});

test('misma respuesta y misma consulta para inexistente, inválido y no aprobado; días de la configuración', async () => {
  const calls: unknown[][] = [];
  const deps = (rows: Array<{ display_name: string; profile_name: string | null }>): InviteDeps => ({
    query: async (_sql, params) => {
      calls.push(params);
      return { rows };
    },
    trialDays: async () => 15,
  });
  const none = await getPartnerInvite('ZZZZZZZZZZ', deps([]));
  const invalid = await getPartnerInvite('<script>', deps([]));
  assert.deepEqual(none, { partner: null, trialDays: 15 });
  assert.deepEqual(invalid, none);
  // Un código inválido también consulta (con ''): el mismo trabajo que uno inexistente
  assert.deepEqual(calls, [['ZZZZZZZZZZ'], ['']]);
  // Normaliza minúsculas, espacios y guiones
  calls.length = 0;
  const ok = await getPartnerInvite(' sbvt-knpp 2b ', deps([{ display_name: 'Prueba Socios GenSmart', profile_name: null }]));
  assert.deepEqual(calls, [['SBVTKNPP2B']]);
  assert.deepEqual(ok, { partner: { name: 'Prueba Socios GenSmart' }, trialDays: 15 });
  // Los días salen de la configuración, no de un número fijo
  const other = await getPartnerInvite('ZZZZZZZZZZ', { query: async () => ({ rows: [] }), trialDays: async () => 21 });
  assert.equal(other.trialDays, 21);
});

test('el secreto del sitio: solo con REVALIDATE_SECRET configurado e igual', () => {
  assert.equal(isSiteServerRequest('abc', 'abc'), true);
  assert.equal(isSiteServerRequest('abd', 'abc'), false);
  assert.equal(isSiteServerRequest(undefined, 'abc'), false);
  assert.equal(isSiteServerRequest('', ''), false);
  assert.equal(isSiteServerRequest('abc', ''), false);
  assert.equal(isSiteServerRequest('abc', undefined), false);
});

test('límites: clics 30 por IP cada 10 min (sin cambios); lecturas de la invitación sin secreto, 60', () => {
  assert.deepEqual(PARTNER_CLICK_RATE_LIMIT, { windowSeconds: 600, maxRequests: 30 });
  assert.deepEqual(PARTNER_INVITE_RATE_LIMIT, { windowSeconds: 600, maxRequests: 60 });
});

test('registro: el nombre de negocio es opcional (la invitación no lo pide)', () => {
  const base = { name: 'Ana', email: 'ana@example.test', password: 'Clave1234', turnstileToken: 't', acceptTerms: true as const };
  assert.equal(registerSchema.safeParse(base).success, true);
  assert.equal(registerSchema.safeParse({ ...base, organizationName: 'A' }).success, false, 'si llega, sigue con mínimo 2');
});

test('Google: `source=partner_invite` se guarda en el estado y vuelve', async () => {
  const store = memoryStore();
  const provider = {
    id: 'google',
    isConfigured: () => true,
    buildAuthUrl: () => 'https://accounts.example.test/auth',
  } as unknown as OAuthProvider;
  const { state } = await startOAuth(provider, { intent: 'register', from: '/dashboard', lang: 'es', ref: 'SBVTKNPP2B', source: 'partner_invite' }, store);
  const saved = await consumeOAuthState(state, 'google', store);
  assert.equal(saved?.source, 'partner_invite');
  assert.equal(saved?.ref, 'SBVTKNPP2B');
});

// ── Con base de datos ────────────────────────────────────────────────────────

const dbEnabled = process.env['WEB79_DB_TEST'] === '1';

test('base de datos: invitación, clic y registro atribuido', { skip: !dbEnabled }, async () => {
  const { query } = await import('../config/database');
  const { generatePartnerCode, recordPartnerClick } = await import('./partner.service');
  const { register } = await import('./auth.service');
  const { resolveOAuthIdentity, getPendingSignup } = await import('./social-auth.service');
  const tag = crypto.randomBytes(4).toString('hex');
  const mail = (n: string) => `web79-${n}-${tag}@example.test`;
  const userIds: string[] = [];
  const orgIds: string[] = [];

  async function partner(status: string, name: string, profile?: { name: string; published: boolean }): Promise<string> {
    const u = await query<{ id: string }>(`INSERT INTO users (email, password_hash, name) VALUES ($1, 'x', $2) RETURNING id`, [mail(name.replace(/\W/g, '')), name]);
    userIds.push(u.rows[0]!.id);
    const code = generatePartnerCode();
    const p = await query<{ id: string }>(
      `INSERT INTO partners (user_id, code, status, display_name, country, promotion_plan, language, terms_version, terms_accepted_at)
       VALUES ($1, $2, $3, $4, 'co', 'x', 'es', '2026-12-05', NOW()) RETURNING id`,
      [u.rows[0]!.id, code, status, name]
    );
    if (profile) {
      await query(`INSERT INTO partner_directory_profiles (partner_id, name, url, published) VALUES ($1, $2, 'https://example.test', $3)`, [
        p.rows[0]!.id, profile.name, profile.published,
      ]);
    }
    return code;
  }

  try {
    const withProfile = await partner('approved', 'Admin Con Ficha', { name: 'Ficha Publicada', published: true });
    const noProfile = await partner('approved', 'Socio <b>Sin</b> Ficha');
    const hiddenProfile = await partner('approved', 'Admin Ficha Oculta', { name: 'Ficha Sin Publicar', published: false });
    const applied = await partner('applied', 'Socio Pendiente');
    const suspended = await partner('suspended', 'Socio Suspendido');

    assert.deepEqual((await getPartnerInvite(withProfile)).partner, { name: 'Ficha Publicada' });
    assert.deepEqual((await getPartnerInvite(noProfile)).partner, { name: 'Socio <b>Sin</b> Ficha' }, 'texto tal cual: la web lo escapa');
    assert.deepEqual((await getPartnerInvite(hiddenProfile)).partner, { name: 'Admin Ficha Oculta' });
    const lower = `${withProfile.slice(0, 4).toLowerCase()} ${withProfile.slice(4).toLowerCase()}`;
    assert.deepEqual((await getPartnerInvite(lower)).partner, { name: 'Ficha Publicada' }, 'minúsculas y espacios');
    const none = await getPartnerInvite('ZZZZZZZZZZ');
    assert.equal(none.partner, null);
    assert.ok(none.trialDays > 0);
    for (const c of [applied, suspended, 'hola', '']) assert.deepEqual(await getPartnerInvite(c), none, c);

    // Clic: solo socios aprobados
    const meta = { ip: `10.79.${tag.length}.1`, userAgent: 'web79', secret: 'web79-secret' };
    assert.equal(await recordPartnerClick({ code: withProfile, path: '/invitacion/' + withProfile }, meta), true);
    assert.equal(await recordPartnerClick({ code: withProfile, path: '/invitacion/' + withProfile }, meta), false, 'una vez por IP y día');
    assert.equal(await recordPartnerClick({ code: applied, path: '/invitacion/x' }, meta), false);
    const clicks = await query<{ landing_path: string }>(
      `SELECT c.landing_path FROM partner_clicks c JOIN partners p ON p.id = c.partner_id WHERE p.code = ANY($1)`,
      [[withProfile, applied]]
    );
    assert.deepEqual(clicks.rows.map((r) => r.landing_path), ['/invitacion/' + withProfile]);

    // Registro desde la invitación: sin nombre de negocio, con el `ref` del socio
    const email = mail('registro');
    await register({ name: 'Ana Pérez', email, password: 'Clave1234', acceptTerms: true, ref: noProfile, language: 'es' });
    const org = await query<{ id: string; name: string; slug: string; partner_code: string | null; signup_ref_code: string }>(
      `SELECT o.id, o.name, o.slug, p.code AS partner_code, o.signup_ref_code FROM users u
       JOIN organizations o ON o.id = u.organization_id LEFT JOIN partners p ON p.id = o.referred_by_partner_id
       WHERE u.email = $1`,
      [email]
    );
    orgIds.push(org.rows[0]!.id);
    assert.equal(org.rows[0]!.partner_code, noProfile, 'atribuido al socio');
    assert.equal(org.rows[0]!.name, 'Ana Pérez');
    assert.match(org.rows[0]!.slug, /^ana-p-rez-[0-9a-f]{6}$/);
    // Otra "Ana Pérez" no choca con el slug
    const email2 = mail('registro2');
    await register({ name: 'Ana Pérez', email: email2, password: 'Clave1234', acceptTerms: true, ref: applied, language: 'es' });
    const org2 = await query<{ id: string; referred_by_partner_id: string | null }>(
      `SELECT o.id, o.referred_by_partner_id FROM users u JOIN organizations o ON o.id = u.organization_id WHERE u.email = $1`,
      [email2]
    );
    orgIds.push(org2.rows[0]!.id);
    assert.equal(org2.rows[0]!.referred_by_partner_id, null, 'un socio no aprobado no atribuye');

    // Google: el registro pendiente devuelve `source` para el `sign_up` de la web
    const store = memoryStore();
    const provider = { id: 'google' } as unknown as OAuthProvider;
    const out = await resolveOAuthIdentity(
      provider,
      { sub: `sub-${tag}`, email: mail('google'), emailVerified: true, name: 'G' },
      { provider: 'google', nonce: 'n', codeVerifier: 'v', intent: 'register', from: '/dashboard', lang: 'es', ref: withProfile, source: 'partner_invite' },
      store
    );
    assert.equal(out.kind, 'signup');
    const pending = await getPendingSignup((out as { token: string }).token, store);
    assert.equal(pending.source, 'partner_invite');
  } finally {
    if (orgIds.length) {
      await query(`DELETE FROM users WHERE organization_id = ANY($1)`, [orgIds]);
      await query(`DELETE FROM organizations WHERE id = ANY($1)`, [orgIds]);
    }
    await query(`DELETE FROM partner_clicks WHERE partner_id IN (SELECT id FROM partners WHERE user_id = ANY($1))`, [userIds]);
    await query(`DELETE FROM partner_directory_profiles WHERE partner_id IN (SELECT id FROM partners WHERE user_id = ANY($1))`, [userIds]);
    await query(`DELETE FROM partners WHERE user_id = ANY($1)`, [userIds]);
    await query(`DELETE FROM users WHERE id = ANY($1)`, [userIds]);
  }
});

after(async () => {
  if (!dbEnabled) return;
  const { pool } = await import('../config/database');
  await pool.end();
});
