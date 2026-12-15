/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-89: aviso de 30 días por los cambios de plan (`terms-2026-12-15`) y registro de avisos.
 * - Sin base de datos: registro (ids, cortes, fechas), plantilla ES/EN (nombre escapado, sin nombre, sin
 *   enlace de baja, fecha de vigor), `--notice` obligatorio, y que `terms-2026-12-12` no cambió.
 * - Con WEB89_DB_TEST=1 (Postgres real; organizaciones de 2001, filas `@example.test` y notice_id propios que
 *   se borran al final): exclusión de cuentas internas, sin duplicados, idioma, el aviso viejo sigue sin
 *   excluir internas y sin reenviar, y el script sin `--notice` no envía nada.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  getLegalNotice,
  legalNoticeEmail,
  LEGAL_NOTICE_ID,
  LEGAL_NOTICES,
  PLAN_CHANGES_NOTICE_ID,
} from '../emails/templates/legal-notice';
import { resolveNoticeArg, type SendDeps } from './legal-notice.service';

test('registro: los dos avisos con su corte (00:00 Bogotá), vigor y exclusión de internas', () => {
  assert.deepEqual(Object.keys(LEGAL_NOTICES).sort(), ['terms-2026-12-12', 'terms-2026-12-15']);
  const old = getLegalNotice(LEGAL_NOTICE_ID)!;
  assert.equal(old.cutoff.toISOString(), '2026-12-08T05:00:00.000Z');
  assert.equal(old.excludeInternal, false, 'el aviso ya enviado no cambia');
  assert.equal(old.effectiveDate, '2027-01-11');
  const plan = getLegalNotice(PLAN_CHANGES_NOTICE_ID)!;
  assert.equal(plan.cutoff.toISOString(), '2026-12-15T05:00:00.000Z');
  assert.equal(plan.excludeInternal, true);
  assert.equal(plan.effectiveDate, '2027-01-14');
  assert.ok(plan.filePrefix.includes(PLAN_CHANGES_NOTICE_ID) && old.filePrefix.includes(LEGAL_NOTICE_ID));
  assert.equal(getLegalNotice('toString'), undefined);
  assert.equal(getLegalNotice('nope'), undefined);
});

test('--notice es obligatorio', () => {
  assert.deepEqual(resolveNoticeArg(['node', 'x', '--send']), { kind: 'missing' });
  assert.deepEqual(resolveNoticeArg(['node', 'x', '--notice', '--send']), { kind: 'missing' });
  assert.deepEqual(resolveNoticeArg(['node', 'x', '--notice=', '--send']), { kind: 'missing' });
  assert.deepEqual(resolveNoticeArg(['--notice=otro']), { kind: 'unknown', id: 'otro' });
  const ok = resolveNoticeArg(['--send', '--notice=terms-2026-12-15']);
  assert.ok(ok.kind === 'ok' && ok.notice.noticeId === PLAN_CHANGES_NOTICE_ID);
});

test('plantilla terms-2026-12-15 ES: texto aprobado, nombre escapado y enlace', () => {
  const es = legalNoticeEmail({ name: '<b>Ana</b> & "Co"' }, 'es', PLAN_CHANGES_NOTICE_ID);
  assert.equal(es.subject, 'Cambio en cómo se cobran los cambios de plan en GenSmart');
  assert.ok(es.html.includes('Aplica a su cuenta desde el 14 de enero de 2027.'), 'vista previa');
  assert.ok(!es.html.includes('<b>Ana</b>'));
  assert.ok(es.html.includes('Hola, &lt;b&gt;Ana&lt;/b&gt; &amp;'));
  assert.ok(es.html.includes('/legal/terminos-del-servicio"'));
  assert.ok(!es.html.includes('{{') && !es.text.includes('{{'));
  assert.ok(es.html.includes('mailto:legal@gensmart.co'));
  assert.ok(es.text.includes('Para su cuenta, el cambio aplica desde el 14 de enero de 2027'));
  assert.ok(es.text.includes('«Mantener mi plan actual»'));
  assert.ok(es.text.includes('antes del 14 de enero de 2027 desde Plan y facturación'));
  assert.ok(es.text.includes('Dysruptia LLC'));
  assert.ok(!es.text.includes('11 de enero'), 'no mezcla el aviso anterior');
});

test('plantilla terms-2026-12-15 EN y sin nombre', () => {
  const en = legalNoticeEmail({ name: 'Ana' }, 'en', PLAN_CHANGES_NOTICE_ID);
  assert.equal(en.subject, 'A change to how plan changes are billed on GenSmart');
  assert.ok(en.html.includes('It applies to your account from January 14, 2027.'));
  assert.ok(en.text.startsWith('Hi Ana,'));
  assert.ok(en.html.includes('/en/legal/terms-of-service"'));
  assert.ok(en.text.includes('"Keep my current plan"'));
  assert.ok(legalNoticeEmail({ name: null }, 'en', PLAN_CHANGES_NOTICE_ID).text.startsWith('Hi there,'));
  assert.ok(legalNoticeEmail({ name: '  ' }, 'es', PLAN_CHANGES_NOTICE_ID).text.startsWith('Hola:'));
  const md = legalNoticeEmail({ name: '[clic](https://evil.example)' }, 'es', PLAN_CHANGES_NOTICE_ID);
  assert.ok(!md.html.includes('href="https://evil.example"'));
});

test('plantilla terms-2026-12-15: transaccional, sin enlace de baja', () => {
  for (const lang of ['es', 'en'] as const) {
    const e = legalNoticeEmail({ name: 'Ana' }, lang, PLAN_CHANGES_NOTICE_ID);
    assert.ok(!/unsubscribe|darse de baja/i.test(e.html));
    assert.ok(e.text.includes(lang === 'es' ? 'se envía aunque no reciba nuestro boletín' : "even if you don't receive our newsletter"));
  }
});

test('terms-2026-12-12 sigue igual (por defecto y por id)', () => {
  for (const lang of ['es', 'en'] as const) {
    assert.deepEqual(legalNoticeEmail({ name: 'Ana' }, lang), legalNoticeEmail({ name: 'Ana' }, lang, LEGAL_NOTICE_ID));
  }
  assert.equal(legalNoticeEmail({ name: 'Ana' }, 'es').subject, 'Actualizamos los Términos y la Política de privacidad de GenSmart');
  assert.throws(() => legalNoticeEmail({ name: 'Ana' }, 'es', 'nope'), /Unknown legal notice/);
});

// ── Con base de datos ────────────────────────────────────────────────────────

const dbEnabled = process.env['WEB89_DB_TEST'] === '1';

test('base de datos: internas excluidas, sin duplicados, idioma y aviso viejo intacto', { skip: !dbEnabled }, async () => {
  const { query, pool } = await import('../config/database');
  const svc = await import('./legal-notice.service');
  const tag = crypto.randomBytes(4).toString('hex');
  const newId = `web89-new-${tag}`;
  const oldId = `web89-old-${tag}`;
  const mail = (n: string) => `web89-${n}-${tag}@example.test`;
  const cutoff = new Date('2001-06-01T00:00:00Z');
  const userIds: string[] = [];
  const orgIds: string[] = [];

  async function user(n: string, name: string, language = 'en'): Promise<string> {
    const u = await query<{ id: string }>(
      `INSERT INTO users (email, password_hash, name, language) VALUES ($1, 'x', $2, $3) RETURNING id`,
      [mail(n), name, language]
    );
    userIds.push(u.rows[0]!.id);
    return u.rows[0]!.id;
  }
  async function org(name: string, createdAt: string, language: string, billingSource = 'stripe'): Promise<string> {
    const o = await query<{ id: string }>(
      `INSERT INTO organizations (name, slug, created_at, settings, billing_source)
       VALUES ($1, $2, $3, jsonb_build_object('language', $4::text), $5) RETURNING id`,
      [name, `web89-${name.toLowerCase()}-${tag}`, createdAt, language, billingSource]
    );
    orgIds.push(o.rows[0]!.id);
    return o.rows[0]!.id;
  }
  const member = (u: string, o: string, role: string) =>
    query(`INSERT INTO user_organizations (user_id, organization_id, role) VALUES ($1, $2, $3)`, [u, o, role]);

  try {
    // Dueño solo de una cuenta interna: fuera del aviso nuevo, dentro del viejo.
    const internal = await user('internal', 'Interna', 'es');
    await member(internal, await org('Internal', '2001-01-01T00:00:00Z', 'es', 'internal'), 'owner');
    // Dueña de una interna (más antigua, en es) y una normal (en): recibe el nuevo por la normal, en inglés.
    const mixed = await user('mixed', 'Mixta');
    await member(mixed, await org('MixInt', '2001-01-02T00:00:00Z', 'es', 'internal'), 'owner');
    await member(mixed, await org('MixNormal', '2001-02-01T00:00:00Z', 'en'), 'owner');
    // Dueño de dos normales: un solo correo, idioma de la más antigua (es). Tiendanube también recibe.
    const multi = await user('multi', 'Ana');
    await member(multi, await org('Old', '2001-01-03T00:00:00Z', 'es', 'tiendanube'), 'owner');
    await member(multi, await org('Newer', '2001-03-01T00:00:00Z', 'en'), 'owner');
    // Organización en 'en' con dueño en español → es.
    const ownerEs = await user('owneres', 'Lucía', 'es');
    await member(ownerEs, await org('OrgEn', '2001-04-01T00:00:00Z', 'en'), 'owner');
    // Después del corte: fuera.
    const late = await user('late', 'Late');
    await member(late, await org('Late', '2001-07-01T00:00:00Z', 'es'), 'owner');

    const mine = <T extends { email: string }>(list: T[]): T[] => list.filter((r) => r.email.endsWith(`-${tag}@example.test`));
    const fresh = mine(await svc.getRecipients(query, cutoff, { excludeInternal: true }));
    assert.deepEqual(
      fresh.map((r) => [r.email, r.language, r.organizationName]).sort(),
      [
        [mail('mixed'), 'en', 'MixNormal'],
        [mail('multi'), 'es', 'Old'],
        [mail('owneres'), 'es', 'OrgEn'],
      ].sort()
    );
    // Sin la opción (como terms-2026-12-12): las internas cuentan.
    const old = mine(await svc.getRecipients(query, cutoff));
    assert.deepEqual(
      old.map((r) => [r.email, r.language, r.organizationName]).sort(),
      [
        [mail('internal'), 'es', 'Internal'],
        [mail('mixed'), 'es', 'MixInt'],
        [mail('multi'), 'es', 'Old'],
        [mail('owneres'), 'es', 'OrgEn'],
      ].sort()
    );

    const calls: { to: string; subject: string }[] = [];
    const deps: SendDeps = {
      query,
      send: async (to, email) => {
        calls.push({ to, subject: email.subject });
        return { messageId: `<msg-${calls.length}@test>` };
      },
      sleep: async () => undefined,
      now: () => new Date(),
    };

    // El aviso "viejo" ya enviado a todos: una segunda corrida no reenvía.
    await svc.sendPending(deps, { noticeId: oldId, templateNoticeId: LEGAL_NOTICE_ID, cutoff, max: 90, delayMs: 0 });
    const oldCalls = calls.filter((c) => c.to.endsWith(`-${tag}@example.test`)).length;
    assert.equal(oldCalls, 4);
    calls.length = 0;
    const again = await svc.sendPending(deps, { noticeId: oldId, templateNoticeId: LEGAL_NOTICE_ID, cutoff, max: 90, delayMs: 0 });
    assert.equal(again.attempted, 0);

    // El nuevo: otro notice_id, así que el registro del viejo no lo frena; sin internas, sin duplicados.
    const first = await svc.sendPending(deps, {
      noticeId: newId, templateNoticeId: PLAN_CHANGES_NOTICE_ID, cutoff, excludeInternal: true, max: 90, delayMs: 0,
    });
    assert.equal(first.sent, 3);
    assert.deepEqual(calls.map((c) => c.to).sort(), [mail('mixed'), mail('multi'), mail('owneres')].sort());
    const subjects = new Map(calls.map((c) => [c.to, c.subject]));
    assert.equal(subjects.get(mail('mixed')), 'A change to how plan changes are billed on GenSmart');
    assert.equal(subjects.get(mail('multi')), 'Cambio en cómo se cobran los cambios de plan en GenSmart');
    calls.length = 0;
    const second = await svc.sendPending(deps, {
      noticeId: newId, templateNoticeId: PLAN_CHANGES_NOTICE_ID, cutoff, excludeInternal: true, max: 90, delayMs: 0,
    });
    assert.equal(second.attempted, 0);
    assert.equal(calls.length, 0);

    // El script sin --notice: lista los avisos y no toca la tabla.
    const before = await query<{ n: string }>(`SELECT count(*)::text AS n FROM legal_notice_sends`);
    const run = promisify(execFile);
    const script = path.join(__dirname, '..', 'scripts', 'send-legal-notice.ts');
    const tsx = path.join(__dirname, '..', '..', 'node_modules', '.bin', 'tsx');
    const tsxBin = (await import('node:fs')).existsSync(tsx) ? tsx : path.join(__dirname, '..', '..', '..', '..', 'node_modules', '.bin', 'tsx');
    const out = await run(tsxBin, [script, '--send'], { env: { ...process.env, SMTP_HOST: '' } });
    assert.ok(out.stdout.includes('--notice=<id> is required') && out.stdout.includes(PLAN_CHANGES_NOTICE_ID));
    const after = await query<{ n: string }>(`SELECT count(*)::text AS n FROM legal_notice_sends`);
    assert.equal(after.rows[0]!.n, before.rows[0]!.n);
  } finally {
    await query('DELETE FROM legal_notice_sends WHERE notice_id = ANY($1::text[])', [[newId, oldId]]);
    if (orgIds.length) await query('DELETE FROM organizations WHERE id = ANY($1::uuid[])', [orgIds]);
    if (userIds.length) await query('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
    await pool.end();
  }
});
