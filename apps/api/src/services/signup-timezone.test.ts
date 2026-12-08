/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-71b: la zona horaria del navegador al registrarse.
 * - Siempre: signupTimezone y los esquemas (una zona inválida o ausente nunca hace fallar el registro).
 * - Con SIGNUP_TZ_DB_TEST=1: cuenta por correo y por Google (createAccount, sin correos), subcuenta que
 *   hereda la zona, calendario nuevo con la zona de la organización y edición que no la cambia.
 * - web-71c: settings.language = el idioma del usuario creado (correo, Google), heredado en subcuentas, y en
 *   Tiendanube solo si se conoce.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { partnerSignupDraftSchema, registerSchema } from '@gensmart/shared';
import { signupTimezone } from './auth.service';
import { oauthCompleteSchema } from './social-auth.service';

test('signupTimezone: solo zonas IANA reales', () => {
  assert.equal(signupTimezone('America/Bogota'), 'America/Bogota');
  assert.equal(signupTimezone('America/Argentina/Buenos_Aires'), 'America/Argentina/Buenos_Aires');
  assert.equal(signupTimezone('Asia/Calcutta'), 'Asia/Calcutta'); // alias que algunos navegadores devuelven
  assert.equal(signupTimezone('UTC'), 'UTC');
  for (const bad of [undefined, null, 42, '', 'Mars/Olympus', '+05:00', 'America/Bogota; DROP TABLE', 'x'.repeat(80), `America/${'A'.repeat(70)}`]) {
    assert.equal(signupTimezone(bad), null, String(bad));
  }
});

const baseRegister = {
  name: 'Ana Prueba',
  email: 'ana@example.com',
  password: 'Prueba1234',
  organizationName: 'Negocio de Ana',
  turnstileToken: 'tok',
  acceptTerms: true,
};

test('esquemas: zona válida pasa; inválida o ausente no bloquea el registro', () => {
  assert.equal(registerSchema.parse({ ...baseRegister, timezone: 'America/Bogota' }).timezone, 'America/Bogota');
  assert.equal(registerSchema.parse({ ...baseRegister }).timezone, undefined);
  assert.equal(registerSchema.parse({ ...baseRegister, timezone: 'x'.repeat(500) }).timezone, undefined);
  assert.equal(registerSchema.parse({ ...baseRegister, timezone: 123 }).timezone, undefined);
  const complete = { token: 't', name: 'Ana Prueba', organizationName: 'Negocio de Ana', acceptTerms: true };
  assert.equal(oauthCompleteSchema.parse({ ...complete, timezone: 'Europe/Madrid' }).timezone, 'Europe/Madrid');
  assert.equal(oauthCompleteSchema.parse({ ...complete, timezone: { a: 1 } }).timezone, undefined);
  assert.equal(oauthCompleteSchema.parse(complete).timezone, undefined);
  const draft = partnerSignupDraftSchema.safeParse({
    displayName: 'Socio Prueba', country: 'co', website: '', promotionPlan: 'Lo comparto con mis clientes.',
    language: 'es', acceptTerms: true, acceptServiceTerms: true, timezone: 'America/Lima',
  });
  assert.ok(draft.success && draft.data.timezone === 'America/Lima');
});

const dbEnabled = process.env['SIGNUP_TZ_DB_TEST'] === '1';

test('zona horaria con la base', { skip: !dbEnabled }, async () => {
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const { createAccount } = await import('./auth.service');
  const { createSubAccount } = await import('./sub-account.service');
  const { createCalendar, updateCalendar } = await import('./calendar.service');
  const fx = await startInboxFixture('itz');
  const created: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  const settingsOf = async (orgId: string) =>
    (await fx.query<{ settings: Record<string, unknown> }>('SELECT settings FROM organizations WHERE id = $1', [orgId])).rows[0]!.settings;
  async function account(label: string, timezone: unknown, google: boolean, language: 'es' | 'en' = 'es'): Promise<string> {
    const r = await createAccount({
      email: `tz-${label}-${suffix}@example.com`,
      name: `TZ ${label}`,
      organizationName: `TZ ${label} ${suffix}`,
      passwordHash: 'x',
      passwordSet: !google,
      emailVerified: google,
      language,
      googleSub: google ? `sub-${label}-${suffix}` : undefined,
      timezone: timezone as string | undefined,
    });
    created.push(r.org.id);
    return r.org.id;
  }
  try {
    // lo que tiene hoy una organización nueva, con el idioma del usuario (web-71c)
    const def: Record<string, unknown> = { ...(await settingsOf(await fx.makeOrg('pro'))), language: 'es' };
    for (const google of [false, true]) {
      const tag = google ? 'g' : 'c';
      // válida: se guarda y se conserva el resto de settings
      const ok = await settingsOf(await account(`${tag}-ok`, 'America/Bogota', google));
      assert.equal(ok['timezone'], 'America/Bogota');
      assert.deepEqual({ ...ok, timezone: def['timezone'] }, def);
      // inválida o ausente: la cuenta se crea igual que hoy
      assert.deepEqual(await settingsOf(await account(`${tag}-bad`, 'Mars/Olympus', google)), def);
      assert.deepEqual(await settingsOf(await account(`${tag}-none`, undefined, google)), def);
    }

    // web-71c: el idioma es el del usuario creado, por correo y por Google
    assert.equal((await settingsOf(await account('c-en', undefined, false, 'en')))['language'], 'en');
    assert.equal((await settingsOf(await account('g-en', undefined, true, 'en')))['language'], 'en');
    assert.equal((await settingsOf(await account('g-es', undefined, true, 'es')))['language'], 'es');

    // subcuenta: hereda la zona y el idioma de la principal, con el resto de settings por defecto
    const parent = await account('parent', 'America/Mexico_City', false);
    await fx.query(`UPDATE organizations SET plan = 'pro' WHERE id = $1`, [parent]);
    const sub = await createSubAccount(parent, { name: `TZ hija ${suffix}`, label: 'Hija' });
    created.push(sub.childOrgId);
    const child = await settingsOf(sub.childOrgId);
    assert.equal(child['timezone'], 'America/Mexico_City');
    assert.deepEqual({ ...child, timezone: def['timezone'] }, def);
    // principal sin zona ni idioma propios: la subcuenta queda como hoy
    const plain = await fx.makeOrg('pro');
    const today = await settingsOf(plain);
    await fx.query(`UPDATE organizations SET settings = settings - 'timezone' - 'language' WHERE id = $1`, [plain]);
    const sub2 = await createSubAccount(plain, { name: `TZ hija2 ${suffix}`, label: 'Hija 2' });
    created.push(sub2.childOrgId);
    assert.deepEqual(await settingsOf(sub2.childOrgId), today);
    // principal en inglés: la subcuenta también
    const parentEn = await account('parent-en', 'Europe/London', false, 'en');
    await fx.query(`UPDATE organizations SET plan = 'pro' WHERE id = $1`, [parentEn]);
    const sub3 = await createSubAccount(parentEn, { name: `TZ hija3 ${suffix}`, label: 'Hija 3' });
    created.push(sub3.childOrgId);
    assert.equal((await settingsOf(sub3.childOrgId))['language'], 'en');

    // Tiendanube: idioma solo si se conoce (el de la tienda, o el del usuario que ya existía)
    const { provisionOrganization } = await import('./auth.service');
    const tn = async (label: string, email: string, knownLanguage?: 'es' | 'en') => {
      const r = await provisionOrganization({
        email, name: 'Tienda', organizationName: `TN ${label} ${suffix}`, plan: 'pro', billingSource: 'tiendanube',
        externalSubscriptionId: `tn-${label}-${suffix}`, language: knownLanguage ?? 'en', knownLanguage,
      });
      created.push(r.organizationId);
      return settingsOf(r.organizationId);
    };
    assert.equal((await tn('es', `tn-es-${suffix}@example.com`, 'es'))['language'], 'es');
    assert.deepEqual(await tn('none', `tn-none-${suffix}@example.com`), today); // sin idioma conocido: como hoy
    // usuario que ya existía (en español): manda el suyo aunque la tienda no lo diga
    assert.equal((await tn('existing', `tz-c-ok-${suffix}@example.com`))['language'], 'es');

    // calendario nuevo sin zona: la de la organización; con zona: la que llega; editar no la cambia
    const cal = await createCalendar(parent, { name: 'Citas' });
    assert.equal(cal.timezone, 'America/Mexico_City');
    const cal2 = await createCalendar(parent, { name: 'Otra', timezone: 'Europe/Madrid' });
    assert.equal(cal2.timezone, 'Europe/Madrid');
    await fx.query(`UPDATE organizations SET settings = settings || '{"timezone":"Asia/Tokyo"}'::jsonb WHERE id = $1`, [parent]);
    const edited = await updateCalendar(parent, cal.id, { name: 'Citas 2' });
    assert.equal(edited?.timezone, 'America/Mexico_City');
    const calDefault = await createCalendar(plain, { name: 'Sin zona' });
    assert.equal(calDefault.timezone, 'UTC');
    created.push(plain);
  } finally {
    for (const id of created) {
      await fx.query('DELETE FROM calendars WHERE organization_id = $1', [id]);
      await fx.query('DELETE FROM sub_accounts WHERE parent_organization_id = $1 OR child_organization_id = $1', [id]);
    }
    for (const id of created) {
      await fx.query('DELETE FROM user_organizations WHERE organization_id = $1', [id]);
      await fx.query('DELETE FROM users WHERE organization_id = $1 AND email LIKE $2', [id, `tn-%-${suffix}@example.com`]);
      await fx.query('DELETE FROM users WHERE organization_id = $1', [id]);
      await fx.query('DELETE FROM organizations WHERE id = $1', [id]);
    }
    await fx.cleanup();
  }
});
