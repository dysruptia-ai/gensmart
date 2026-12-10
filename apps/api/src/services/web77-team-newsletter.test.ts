/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-77, puntos 4, 5 y 8.
 * - Nombre de subcuenta sin espacios ni comillas sueltas.
 * - Newsletter: el enlace de baja de la vista previa y de la prueba lleva a `?test=1`; el real no cambia.
 * - `source` del blog: forma nueva con `-` y la vieja con `:` aceptadas.
 * - Con la base (WEB77_DB_TEST=1): persona quitada de su última organización → 403 NO_ORGANIZATION_ACCESS
 *   con su contraseña; con otra contraseña, el 401 de siempre (igual que un correo desconocido).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanSubAccountName } from './sub-account-name';
import { normalizeSource } from './newsletter.service';
import { renderCampaign } from './newsletter-campaigns.service';
import { hashRemovedEmail } from './removed-member-login.service';

test('nombre de subcuenta: recorta espacios y comillas sueltas al inicio y al final', () => {
  assert.equal(cleanSubAccountName('  "Clínica Sur"  '), 'Clínica Sur');
  assert.equal(cleanSubAccountName('“Tienda Ana”'), 'Tienda Ana');
  assert.equal(cleanSubAccountName("'O'Brien & Co'"), "O'Brien & Co");
  assert.equal(cleanSubAccountName('«Ventas» Norte'), 'Ventas» Norte');
  assert.equal(cleanSubAccountName('Sin cambios'), 'Sin cambios');
});

test('newsletter: el enlace de baja de la prueba lleva a la página de prueba; el real no cambia', () => {
  const c = { id: '1a2b3c4d-0000-0000-0000-000000000000', subject_es: 'Hola', body_es: 'Texto', subject_en: 'Hi', body_en: 'Text', post_card_es: null, post_card_en: null };
  const test = renderCampaign(c, 'es', null);
  assert.match(test.html, /newsletter\/baja\?test=1/);
  assert.doesNotMatch(test.html, /token=/);
  const testEn = renderCampaign(c, 'en', null);
  assert.match(testEn.html, /\/en\/newsletter\/unsubscribe\?test=1/);
  const real = renderCampaign(c, 'es', 'tok-real');
  assert.match(real.html, /newsletter\/baja\?token=tok-real/);
  assert.doesNotMatch(real.html, /test=1/);
});

test('newsletter source: forma nueva y valores viejos', () => {
  assert.equal(normalizeSource('blog-category-whatsapp'), 'blog-category-whatsapp');
  assert.equal(normalizeSource('blog-post-como-vender-por-whatsapp'), 'blog-post-como-vender-por-whatsapp');
  assert.equal(normalizeSource('blog-category:whatsapp'), 'blog-category:whatsapp');
  assert.equal(normalizeSource('blog-post:mi-slug'), 'blog-post:mi-slug');
  assert.equal(normalizeSource('blog-index'), 'blog-index');
  assert.equal(normalizeSource('blog-category-'), 'blog');
  assert.equal(normalizeSource('otro'), 'blog');
});

test('el correo de una persona quitada se guarda solo como hash, sin mayúsculas ni espacios', () => {
  assert.equal(hashRemovedEmail(' Ana@Ejemplo.com '), hashRemovedEmail('ana@ejemplo.com'));
  assert.equal(hashRemovedEmail('ana@ejemplo.com').length, 64);
  assert.doesNotMatch(hashRemovedEmail('ana@ejemplo.com'), /ana/);
});

const dbEnabled = process.env['WEB77_DB_TEST'] === '1';

test('inicio de sesión de una persona quitada del equipo (con la base)', { skip: !dbEnabled }, async () => {
  const bcrypt = (await import('bcryptjs')).default;
  const { pool, query } = await import('../config/database');
  const { redis } = await import('../config/redis');
  const { login } = await import('./auth.service');
  const { removeMember } = await import('./organization.service');
  const { AppError } = await import('../middleware/errorHandler');

  const sfx = Math.random().toString(36).slice(2, 8);
  const orgId = (await query<{ id: string }>(`INSERT INTO organizations (name, slug, plan) VALUES ($1, $1, 'pro') RETURNING id`, [`w77-${sfx}`])).rows[0]!.id;
  const hash = await bcrypt.hash('Correcta123!', 4);
  const mk = async (email: string, role: string): Promise<string> => {
    const id = (await query<{ id: string }>(
      `INSERT INTO users (organization_id, email, name, password_hash, role, email_verified, language)
       VALUES ($1, $2, 'Prueba', $3, $4, true, 'es') RETURNING id`, [orgId, email, hash, role])).rows[0]!.id;
    await query(`INSERT INTO user_organizations (user_id, organization_id, role) VALUES ($1, $2, $3)`, [id, orgId, role]);
    return id;
  };
  const ownerEmail = `w77-owner-${sfx}@example.com`;
  const memberEmail = `w77-member-${sfx}@example.com`;
  const ownerId = await mk(ownerEmail, 'owner');
  const memberId = await mk(memberEmail, 'member');
  const codeOf = async (email: string, password: string): Promise<string> => {
    try {
      await login({ email, password, ip: `203.0.113.${Math.floor(Math.random() * 200)}` });
      return 'ok';
    } catch (err) {
      return err instanceof AppError ? `${err.statusCode} ${err.code}` : String(err);
    }
  };
  try {
    await removeMember(orgId, ownerId, memberId);
    const gone = await query('SELECT 1 FROM users WHERE id = $1', [memberId]);
    assert.equal(gone.rows.length, 0, 'quitarla de su última organización borra la fila (como antes)');

    assert.equal(await codeOf(memberEmail, 'Correcta123!'), '403 NO_ORGANIZATION_ACCESS');
    assert.equal(await codeOf(memberEmail.toUpperCase(), 'Correcta123!'), '403 NO_ORGANIZATION_ACCESS');
    assert.equal(await codeOf(memberEmail, 'Incorrecta1!'), '401 INVALID_CREDENTIALS', 'contraseña mala: lo genérico');
    assert.equal(await codeOf(`w77-nadie-${sfx}@example.com`, 'Correcta123!'), '401 INVALID_CREDENTIALS');

    // Pasados los 90 días, vuelve a lo genérico
    await query(`UPDATE removed_member_logins SET removed_at = NOW() - INTERVAL '91 days' WHERE email_hash = $1`, [hashRemovedEmail(memberEmail)]);
    assert.equal(await codeOf(memberEmail, 'Correcta123!'), '401 INVALID_CREDENTIALS');
  } finally {
    await query('DELETE FROM removed_member_logins WHERE email_hash = ANY($1)', [[hashRemovedEmail(memberEmail), hashRemovedEmail(ownerEmail)]]);
    await query('DELETE FROM user_organizations WHERE organization_id = $1', [orgId]);
    await query('DELETE FROM users WHERE organization_id = $1', [orgId]);
    await query('DELETE FROM organizations WHERE id = $1', [orgId]);
    await redis.quit().catch(() => undefined);
    await pool.end();
  }
});
