/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-82: aviso legal a clientes.
 * - Sin base de datos: plantilla ES/EN (nombre escapado, sin nombre, sin enlace de baja), CSV, resumen.
 * - Con WEB82_DB_TEST=1 (Postgres real; organizaciones propias con fecha de 2001 y un corte en 2001, así
 *   que solo cuentan las de la prueba; filas `@example.test` y un notice_id propio que se borran al final):
 *   destinatarios (corte, dueños, sin duplicados, idioma), idempotencia, `--max` y fallos.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { legalNoticeEmail, LEGAL_NOTICE_ID } from '../emails/templates/legal-notice';
import { recipientsCsv, summarize, toCsv, type LegalNoticeRecipient, type SendDeps } from './legal-notice.service';

test('plantilla ES/EN: asunto, saludo con nombre escapado y enlaces', () => {
  const es = legalNoticeEmail({ name: '<b>Ana</b> & "Co"' }, 'es');
  assert.equal(es.subject, 'Actualizamos los Términos y la Política de privacidad de GenSmart');
  assert.ok(es.html.includes('Hola, &lt;b&gt;Ana&lt;/b&gt; &amp; &quot;Co&quot;:') || es.html.includes('Hola, &lt;b&gt;Ana&lt;/b&gt; &amp; &#34;Co&#34;:'));
  assert.ok(!es.html.includes('<b>Ana</b>'));
  assert.ok(es.html.includes('/legal/terminos-del-servicio"') && es.html.includes('/legal/politica-de-cookies"'));
  assert.ok(es.html.includes('mailto:legal@gensmart.co'));
  assert.ok(es.text.includes('11 de enero de 2027'));
  assert.ok(es.html.includes('Se aplican a su cuenta desde el 11 de enero de 2027'), 'vista previa');

  const en = legalNoticeEmail({ name: 'Ana' }, 'en');
  assert.equal(en.subject, "We've updated GenSmart's Terms of Service and Privacy Policy");
  assert.ok(en.text.startsWith('Hi Ana,'));
  assert.ok(en.html.includes('/en/legal/privacy-policy"') && !en.html.includes('{{'));
});

test('plantilla: el nombre no se interpreta como Markdown', () => {
  const e = legalNoticeEmail({ name: '[clic](https://evil.example)' }, 'es');
  assert.ok(!e.html.includes('href="https://evil.example"'));
  assert.ok(e.text.includes('Hola, [clic](https://evil.example):'));
});

test('plantilla sin nombre: "Hola:" / "Hi there,"', () => {
  assert.ok(legalNoticeEmail({ name: '' }, 'es').text.startsWith('Hola:'));
  assert.ok(legalNoticeEmail({ name: '   ' }, 'es').text.startsWith('Hola:'));
  assert.ok(legalNoticeEmail({ name: null }, 'en').text.startsWith('Hi there,'));
});

test('plantilla: transaccional, sin enlace de baja', () => {
  for (const lang of ['es', 'en'] as const) {
    const e = legalNoticeEmail({ name: 'Ana' }, lang);
    assert.ok(!/unsubscribe|darse de baja|newsletter\/unsubscribe/i.test(e.html));
    assert.ok(e.text.includes(lang === 'es' ? 'se envía aunque no reciba nuestro boletín' : "even if you don't receive our newsletter"));
  }
});

test('CSV: comillas, fórmulas neutralizadas y resumen por idioma', () => {
  assert.equal(toCsv(['a'], [['=1+1'], ['x"y']]), '"a"\n"\'=1+1"\n"x""y"\n');
  const r = (email: string, language: 'es' | 'en'): LegalNoticeRecipient => ({
    userId: 'u', organizationId: 'o', email, name: null, language, organizationName: 'Org, S.A.', organizationCreatedAt: new Date('2026-01-01T00:00:00Z'),
  });
  const list = [r('a@x.co', 'es'), r('b@x.co', 'en'), r('c@x.co', 'es')];
  assert.deepEqual(summarize(list, new Set(['b@x.co'])), { total: 3, es: 2, en: 1, alreadySent: 1, pending: 2 });
  assert.ok(recipientsCsv(list).includes('"a@x.co","es","Org, S.A.","2026-01-01T00:00:00.000Z"'));
});

// ── Con base de datos ────────────────────────────────────────────────────────

const dbEnabled = process.env['WEB82_DB_TEST'] === '1';

test('base de datos: destinatarios, idempotencia, --max, fallos y dry-run', { skip: !dbEnabled }, async () => {
  const { query, pool } = await import('../config/database');
  const svc = await import('./legal-notice.service');
  const tag = crypto.randomBytes(4).toString('hex');
  const noticeId = `web82-test-${tag}`;
  const mail = (n: string) => `web82-${n}-${tag}@example.test`;
  const cutoff = new Date('2001-06-01T00:00:00Z');
  const userIds: string[] = [];
  const orgIds: string[] = [];

  async function user(n: string, name: string, emailOverride?: string, language = 'en'): Promise<string> {
    const u = await query<{ id: string }>(
      `INSERT INTO users (email, password_hash, name, language) VALUES ($1, 'x', $2, $3) RETURNING id`,
      [emailOverride ?? mail(n), name, language]
    );
    userIds.push(u.rows[0]!.id);
    return u.rows[0]!.id;
  }
  async function org(name: string, createdAt: string, language: string): Promise<string> {
    const o = await query<{ id: string }>(
      `INSERT INTO organizations (name, slug, created_at, settings) VALUES ($1, $2, $3, jsonb_build_object('language', $4::text)) RETURNING id`,
      [name, `web82-${name.toLowerCase()}-${tag}`, createdAt, language]
    );
    orgIds.push(o.rows[0]!.id);
    return o.rows[0]!.id;
  }
  const member = (u: string, o: string, role: string) =>
    query(`INSERT INTO user_organizations (user_id, organization_id, role) VALUES ($1, $2, $3)`, [u, o, role]);

  try {
    // Dueña de dos organizaciones antes del corte: un solo correo, en el idioma de la más antigua (es).
    const multi = await user('multi', 'Ana');
    await member(multi, await org('Old', '2001-01-01T00:00:00Z', 'es'), 'owner');
    await member(multi, await org('Newer', '2001-02-01T00:00:00Z', 'en'), 'owner');
    // Dueño en inglés (idioma desconocido → en).
    const en = await user('en', '');
    await member(en, await org('Fr', '2001-03-01T00:00:00Z', 'fr'), 'owner');
    // Admin (no dueño) y dueño de una organización después del corte: fuera.
    const admin = await user('admin', 'Admin');
    await member(admin, orgIds[0]!, 'admin');
    const late = await user('late', 'Late');
    await member(late, await org('Late', '2001-07-01T00:00:00Z', 'es'), 'owner');
    // web-82b: organización en 'en' con dueña en español → es; organización 'es' con dueño en inglés → es.
    const ownerEs = await user('owneres', 'Lucía', undefined, 'es');
    await member(ownerEs, await org('OrgEn', '2001-05-01T00:00:00Z', 'en'), 'owner');
    const ownerEn = await user('owneren', 'John', undefined, 'en');
    await member(ownerEn, await org('OrgEs', '2001-05-02T00:00:00Z', 'es'), 'owner');
    // Mayúsculas en el correo: se normaliza.
    const upper = await user('upper', 'Upper', mail('UPPER').toUpperCase());
    await member(upper, await org('Upper', '2001-04-01T00:00:00Z', 'es'), 'owner');

    const recipients = await svc.getRecipients(query, cutoff);
    const mine = recipients.filter((r) => r.email.endsWith(`-${tag}@example.test`));
    assert.deepEqual(
      mine.map((r) => [r.email, r.language, r.organizationName]).sort(),
      [
        [mail('en'), 'en', 'Fr'],
        [mail('multi'), 'es', 'Old'],
        [mail('owneren'), 'es', 'OrgEs'],
        [mail('owneres'), 'es', 'OrgEn'],
        [mail('upper'), 'es', 'Upper'],
      ].sort()
    );
    assert.equal(recipients.length, mine.length, 'el corte de 2001 deja solo las organizaciones de la prueba');

    // dry-run: no llama al envío ni escribe en la tabla.
    const sentBefore = await svc.getSentEmails(query, noticeId);
    assert.deepEqual(svc.summarize(recipients, sentBefore), { total: 5, es: 4, en: 1, alreadySent: 0, pending: 5 });

    const calls: string[] = [];
    let failNext = mail('en');
    const deps: SendDeps = {
      query,
      send: async (to) => {
        calls.push(to);
        if (to === failNext) throw new Error('550 rejected');
        return { messageId: `<msg-${calls.length}@test>` };
      },
      sleep: async () => undefined,
      now: () => new Date(),
    };

    // --max=2: dos intentos; uno falla y se registra como failed.
    const first = await svc.sendPending(deps, { noticeId, templateNoticeId: LEGAL_NOTICE_ID, cutoff, max: 2, delayMs: 0 });
    assert.equal(first.attempted, 2);
    assert.equal(first.sent + first.failed, 2);

    // Siguiente corrida: no reenvía a quien tiene sent, reintenta el failed.
    failNext = '';
    calls.length = 0;
    const second = await svc.sendPending(deps, { noticeId, templateNoticeId: LEGAL_NOTICE_ID, cutoff, max: 90, delayMs: 0 });
    const sentFirst = (await query<{ email: string }>(`SELECT email FROM legal_notice_sends WHERE notice_id = $1 AND status = 'sent'`, [noticeId])).rows.map((r) => r.email);
    assert.equal(sentFirst.length, 5);
    assert.equal(second.remaining, 0);
    assert.equal(new Set(calls).size, calls.length, 'sin duplicados en una corrida');

    // Tercera: nada que enviar.
    calls.length = 0;
    const third = await svc.sendPending(deps, { noticeId, templateNoticeId: LEGAL_NOTICE_ID, cutoff, max: 90, delayMs: 0 });
    assert.equal(third.attempted, 0);
    assert.equal(calls.length, 0);

    // Una prueba a una dirección ya enviada no pisa el `sent`.
    await svc.sendTests(deps, noticeId, [mail('multi')], 0, LEGAL_NOTICE_ID);
    const row = await query<{ status: string }>(`SELECT status FROM legal_notice_sends WHERE notice_id = $1 AND email = $2`, [noticeId, mail('multi')]);
    assert.equal(row.rows[0]!.status, 'sent');

    // Una prueba a otra dirección queda como test.
    await svc.sendTests(deps, noticeId, [mail('probe')], 0, LEGAL_NOTICE_ID);
    const probe = await query<{ status: string }>(`SELECT status FROM legal_notice_sends WHERE notice_id = $1 AND email = $2`, [noticeId, mail('probe')]);
    assert.equal(probe.rows[0]!.status, 'test');

    // CSV de envíos.
    const csv = await svc.sendsCsv(query, noticeId);
    assert.ok(csv.includes('"sent"'));
    assert.notEqual(noticeId, LEGAL_NOTICE_ID);
  } finally {
    await query('DELETE FROM legal_notice_sends WHERE notice_id = $1', [noticeId]);
    if (orgIds.length) await query('DELETE FROM organizations WHERE id = ANY($1::uuid[])', [orgIds]);
    if (userIds.length) await query('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
    await pool.end();
  }
});
