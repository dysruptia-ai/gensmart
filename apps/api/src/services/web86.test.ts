/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-86: datos de pago (cifrados) y documento fiscal de los socios.
 * - Siempre: cifrado y descifrado (AAD por socio, versión de llave, manipulación), llavero, máscaras,
 *   IBAN/ABA/SWIFT/correo/cuenta, asistente W-9 / W-8BEN / W-8BEN-E, PDF por los bytes, titular y la URL
 *   firmada que vence (S3 simulado).
 * - Con WEB86_DB_TEST=1: endpoints reales con S3 simulado: el dato en claro no queda en la base, en los logs
 *   ni en las respuestas (salvo "Ver datos de pago"), un socio no ve lo de otro, 403 a quien no es
 *   superadmin, subida (PDF válido, falso .pdf, > 5 MB), revisar, histórico, pago bloqueado y un solo correo.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import {
  holderMatchesPartner,
  isValidAba,
  isValidAccountNumber,
  isValidIban,
  isValidSwift,
  maskAccount,
  maskPayoutDetails,
  maskPayoutEmail,
  partnerPayoutBlockers,
  partnerPayoutMethodSchema,
  partnerTaxDocumentMetaSchema,
  partnerTaxFormFor,
} from '@gensmart/shared';
import { decodePayoutKey, loadPayoutKeyring, openPayoutDetails, sealPayoutDetails, type PayoutKeyring } from './partner-payout-crypto';
import { memoryPartnerDocStorage } from './partner-docs-storage';
import { isPdfBuffer } from './partner-payout-setup.service';

const KEY_B64 = crypto.randomBytes(32).toString('base64');
const ring = (): PayoutKeyring => {
  const r = loadPayoutKeyring({ PARTNER_PAYOUT_ENCRYPTION_KEY: KEY_B64 });
  assert.ok(r.keyring);
  return r.keyring;
};
const PARTNER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'latin1');

test('cifrado: ida y vuelta, IV distinto, el texto en claro no aparece', () => {
  const details = { method: 'paypal', email: 'pagos.secretos@gmail.com' };
  const a = sealPayoutDetails(details, PARTNER, ring());
  const b = sealPayoutDetails(details, PARTNER, ring());
  assert.equal(a.iv.length, 12);
  assert.notDeepEqual(a.iv, b.iv);
  assert.notDeepEqual(a.ciphertext, b.ciphertext);
  assert.equal(a.keyVersion, 1);
  assert.ok(!a.ciphertext.toString('latin1').includes('pagos.secretos'));
  assert.ok(!a.ciphertext.toString('base64').includes(Buffer.from('pagos.secretos').toString('base64')));
  assert.deepEqual(openPayoutDetails(a, PARTNER, ring()), details);
});

test('cifrado: otro socio, otra llave o un byte cambiado no descifran (sin filtrar el dato)', () => {
  const sealed = sealPayoutDetails({ method: 'wise', email: 'x@y.co' }, PARTNER, ring());
  assert.throws(() => openPayoutDetails(sealed, OTHER, ring()), /could not be decrypted/);
  const other = loadPayoutKeyring({ PARTNER_PAYOUT_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64') }).keyring!;
  assert.throws(() => openPayoutDetails(sealed, PARTNER, other), /could not be decrypted/);
  const tampered = { ...sealed, ciphertext: Buffer.from(sealed.ciphertext) };
  tampered.ciphertext[0] = tampered.ciphertext[0]! ^ 0xff;
  assert.throws(() => openPayoutDetails(tampered, PARTNER, ring()), (err: Error) => !err.message.includes('x@y.co'));
  assert.throws(() => openPayoutDetails({ ...sealed, keyVersion: 9 }, PARTNER, ring()), /version 9/);
});

test('llavero: falta, inválida, igual a ENCRYPTION_KEY, y rotación con la llave vieja', () => {
  assert.equal(loadPayoutKeyring({}).problem, 'missing');
  assert.equal(loadPayoutKeyring({ PARTNER_PAYOUT_ENCRYPTION_KEY: 'corta' }).problem, 'invalid');
  assert.equal(loadPayoutKeyring({ PARTNER_PAYOUT_ENCRYPTION_KEY: crypto.randomBytes(16).toString('base64') }).problem, 'invalid');
  const raw = crypto.randomBytes(32);
  assert.equal(
    loadPayoutKeyring({ PARTNER_PAYOUT_ENCRYPTION_KEY: raw.toString('base64'), ENCRYPTION_KEY: raw.toString('hex') }).problem,
    'same_as_encryption_key'
  );
  assert.equal(decodePayoutKey(KEY_B64)?.length, 32);
  // Rotación: lo cifrado con v1 se sigue leyendo con v2 como actual y v1 como _V1
  const old = sealPayoutDetails({ method: 'wise', email: 'a@b.co' }, PARTNER, ring());
  const rotated = loadPayoutKeyring({
    PARTNER_PAYOUT_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'),
    PARTNER_PAYOUT_ENCRYPTION_KEY_VERSION: '2',
    PARTNER_PAYOUT_ENCRYPTION_KEY_V1: KEY_B64,
  }).keyring!;
  assert.equal(rotated.currentVersion, 2);
  assert.deepEqual(openPayoutDetails(old, PARTNER, rotated), { method: 'wise', email: 'a@b.co' });
  assert.equal(sealPayoutDetails({ a: 1 }, PARTNER, rotated).keyVersion, 2);
});

test('máscaras', () => {
  assert.equal(maskPayoutEmail('pedro.perez@gmail.com'), 'p***@gmail.com');
  assert.equal(maskPayoutEmail('@x.co'), '***');
  assert.equal(maskAccount('0123-4567-8901'), '****8901');
  assert.equal(maskAccount('12'), '****');
  const bank = partnerPayoutMethodSchema.parse({
    method: 'bank', holderName: 'Ana Pérez', bankName: 'Deutsche Bank', country: 'de', accountType: 'checking', iban: 'DE89 3704 0044 0532 0130 00',
  });
  assert.equal(maskPayoutDetails(bank), '****3000');
  assert.equal(maskPayoutDetails(partnerPayoutMethodSchema.parse({ method: 'wise', email: 'Ana@Wise.com' })), 'a***@wise.com');
});

test('IBAN: dígito de control y largo por país', () => {
  assert.ok(isValidIban('DE89370400440532013000'));
  assert.ok(isValidIban('gb82 west 1234 5698 7654 32'));
  assert.ok(isValidIban('ES9121000418450200051332'));
  assert.ok(!isValidIban('DE89370400440532013001'), 'control');
  assert.ok(!isValidIban('DE8937040044053201300'), 'largo');
  assert.ok(!isValidIban('XX89370400440532013000'), 'país');
  assert.ok(!isValidIban(''));
});

test('ABA: 9 dígitos con dígito de control', () => {
  assert.ok(isValidAba('011000015'));
  assert.ok(isValidAba('021000021'));
  assert.ok(isValidAba('026009593'));
  assert.ok(!isValidAba('021000022'));
  assert.ok(!isValidAba('12345678'));
  assert.ok(!isValidAba('02100002A'));
});

test('SWIFT, número de cuenta y correo', () => {
  assert.ok(isValidSwift('DEUTDEFF'));
  assert.ok(isValidSwift('deutdeff500'));
  assert.ok(isValidSwift('BCOLCOBM'));
  assert.ok(!isValidSwift('DEUTDEF'));
  assert.ok(!isValidSwift('DEUTDEFF5'));
  assert.ok(!isValidSwift('1EUTDEFF'));
  assert.ok(isValidAccountNumber('12345678'));
  assert.ok(isValidAccountNumber('123-456789-01'));
  assert.ok(!isValidAccountNumber('123'));
  assert.ok(!isValidAccountNumber('12a45678'));
  assert.ok(!isValidAccountNumber('123--456'));
  assert.ok(!isValidAccountNumber('1'.repeat(35)));
  assert.equal(partnerPayoutMethodSchema.safeParse({ method: 'paypal', email: 'no-es-correo' }).success, false);
  assert.equal(partnerPayoutMethodSchema.safeParse({ method: 'wise', email: 'ok@dominio.co' }).success, true);
  assert.equal(partnerPayoutMethodSchema.safeParse({ method: 'cash', email: 'ok@dominio.co' }).success, false);
});

test('cuenta bancaria: lo que pide cada país', () => {
  const base = { method: 'bank', holderName: 'Ana Pérez', bankName: 'Banco', accountType: 'savings' };
  const codes = (v: unknown) => {
    const r = partnerPayoutMethodSchema.safeParse(v);
    return r.success ? [] : r.error.issues.filter((i) => i.code === 'custom').map((i) => `${String(i.path[0])}:${i.message}`);
  };
  // EE. UU.: cuenta + ABA
  assert.deepEqual(codes({ ...base, country: 'US', accountNumber: '123456789', aba: '021000021' }), []);
  assert.deepEqual(codes({ ...base, country: 'US', accountNumber: '123456789', aba: '021000022' }), ['aba:INVALID_ABA']);
  // Colombia: cuenta + SWIFT
  assert.deepEqual(codes({ ...base, country: 'CO', accountNumber: '0012345678', swift: 'BCOLCOBM' }), []);
  assert.deepEqual(codes({ ...base, country: 'CO', accountNumber: '0012345678' }), ['swift:INVALID_SWIFT']);
  // España: IBAN del país
  assert.deepEqual(codes({ ...base, country: 'ES', iban: 'ES9121000418450200051332' }), []);
  assert.deepEqual(codes({ ...base, country: 'ES', iban: 'DE89370400440532013000' }), ['iban:IBAN_COUNTRY_MISMATCH']);
  assert.deepEqual(codes({ ...base, country: 'ES', iban: 'ES9121000418450200051333' }), ['iban:INVALID_IBAN']);
});

test('titular: coincide con el nombre del socio o con su ficha', () => {
  assert.ok(holderMatchesPartner('ANA MARIA PEREZ GOMEZ', ['Ana Pérez']));
  assert.ok(holderMatchesPartner('Agencia Norte S.A.S.', ['Ana Pérez', 'Agencia Norte']));
  assert.ok(!holderMatchesPartner('Carlos Ruiz', ['Ana Pérez', 'Agencia Norte']));
  assert.ok(!holderMatchesPartner('', ['Ana']));
});

test('asistente: las cuatro combinaciones', () => {
  assert.equal(partnerTaxFormFor('person', true), 'W-9');
  assert.equal(partnerTaxFormFor('company', true), 'W-9');
  assert.equal(partnerTaxFormFor('person', false), 'W-8BEN');
  assert.equal(partnerTaxFormFor('company', false), 'W-8BEN-E');
  assert.equal(partnerTaxDocumentMetaSchema.safeParse({ entityType: 'company', usPerson: 'false', formType: 'W-8BEN-E' }).success, true);
  assert.equal(partnerTaxDocumentMetaSchema.safeParse({ entityType: 'company', usPerson: 'false', formType: 'W-8BEN' }).success, false);
  assert.equal(partnerTaxDocumentMetaSchema.safeParse({ entityType: 'person', usPerson: 'true', formType: 'W-9' }).success, true);
});

test('bloqueos del pago', () => {
  assert.deepEqual(partnerPayoutBlockers({ taxStatus: 'pending', hasMethod: false }), ['missing_document', 'missing_method']);
  assert.deepEqual(partnerPayoutBlockers({ taxStatus: 'in_review', hasMethod: true }), ['document_in_review']);
  assert.deepEqual(partnerPayoutBlockers({ taxStatus: 'rejected', hasMethod: true }), ['document_rejected']);
  assert.deepEqual(partnerPayoutBlockers({ taxStatus: 'approved', hasMethod: true }), []);
});

test('PDF por los bytes, no por la extensión', () => {
  assert.ok(isPdfBuffer(PDF));
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
  assert.ok(!isPdfBuffer(png));
  assert.ok(!isPdfBuffer(Buffer.from('%PDF-1.4 sin fin de archivo ................')));
  assert.ok(!isPdfBuffer(Buffer.from('<html>%PDF-1.4</html>\n%%EOF')));
});

test('URL firmada (S3 simulado): vence a los 5 minutos', async () => {
  let clock = Date.parse('2026-12-14T15:00:00Z');
  const s = memoryPartnerDocStorage(() => clock);
  await s.put('partners/x/tax_form/a.pdf', PDF, '');
  await assert.rejects(s.put('partners/x/tax_form/a.pdf', PDF, ''), /PreconditionFailed/);
  const url = await s.signedDownloadUrl('partners/x/tax_form/a.pdf', 'f.pdf', 300);
  assert.ok(!s.isExpired(url));
  clock += 299_000;
  assert.ok(!s.isExpired(url));
  clock += 2_000;
  assert.ok(s.isExpired(url));
});

// ── Con la base ──────────────────────────────────────────────────────────────

const dbEnabled = process.env['WEB86_DB_TEST'] === '1';

test('web-86 datos de pago y documentos con la base', { skip: !dbEnabled }, async () => {
  process.env['PARTNER_PAYOUT_ENCRYPTION_KEY'] = KEY_B64;
  const cryptoMod = await import('./partner-payout-crypto');
  cryptoMod.resetPayoutKeyringForTests();
  let clock = Date.now();
  const storage = memoryPartnerDocStorage(() => clock);
  const storageMod = await import('./partner-docs-storage');
  storageMod.setPartnerDocStorageForTests(storage);

  // Todo lo que se escribe en el log durante la prueba
  const logs: string[] = [];
  const orig = { log: console.log, error: console.error, warn: console.warn };
  const capture = (fn: (...a: unknown[]) => void) => (...a: unknown[]) => {
    logs.push(a.map((x) => (x instanceof Error ? `${x.message} ${x.stack ?? ''}` : typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
    fn(...a);
  };
  console.log = capture(orig.log);
  console.error = capture(orig.error);
  console.warn = capture(orig.warn);

  const { startInboxFixture } = await import('./inbox-test-fixture');
  const fx = await startInboxFixture('w86');
  const express = (await import('express')).default;
  const { errorHandler } = await import('../middleware/errorHandler');
  const partnersRouter = (await import('../routes/partners')).default;
  const adminRouter = (await import('../routes/admin')).default;
  const { generateAccessToken } = await import('../config/jwt');
  const { redis } = await import('../config/redis');
  const { notifyPayoutOnce } = await import('./partner-admin.service');

  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use('/api/partners', partnersRouter);
  app.use('/api/admin', adminRouter);
  app.use(errorHandler);
  const server = app.listen(0);
  await new Promise<void>((r) => server.once('listening', () => r()));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  const partnerIds: string[] = [];
  const responses: string[] = [];

  const req = async (method: string, path: string, token: string, body?: unknown, form?: FormData) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
    });
    const text = await res.text();
    if (!path.endsWith('/reveal')) responses.push(text);
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      /* vacío */
    }
    return { status: res.status, json };
  };
  const code = () => Array.from({ length: 10 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join('');
  const pdfForm = (buf: Buffer, name: string, fields: Record<string, string> = {}) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.append(k, v);
    f.append('file', new Blob([new Uint8Array(buf)], { type: 'application/pdf' }), name);
    return f;
  };
  const errCode = (r: { json: Record<string, unknown> }) => (r.json['error'] as { code?: string } | undefined)?.code;

  const SECRET_EMAIL = `cobros.${crypto.randomBytes(4).toString('hex')}@paypal-prueba.com`;
  const SECRET_IBAN = 'DE89370400440532013000';
  const SECRET_HOLDER = `Titular ${crypto.randomBytes(3).toString('hex')} Distinto`;

  try {
    const org = await fx.makeOrg('pro');
    const mk = async (name: string) => {
      const u = await fx.makeUser(org, name, 'owner');
      const p = await fx.query<{ id: string }>(
        `INSERT INTO partners (user_id, code, status, display_name, country, promotion_plan, language, terms_version, terms_accepted_at, approved_at)
         VALUES ($1, $2, 'approved', $3, 'co', 'x', 'es', 'v1', NOW(), NOW()) RETURNING id`,
        [u.id, code(), name]
      );
      partnerIds.push(p.rows[0]!.id);
      return { ...u, partnerId: p.rows[0]!.id };
    };
    const A = await mk('SocioA');
    const B = await mk('SocioB');
    const plain = await fx.makeUser(org, 'Normal', 'member');
    const adminUser = await fx.makeUser(org, 'Admin', 'owner');
    await fx.query('UPDATE users SET is_super_admin = true WHERE id = $1', [adminUser.id]);
    const superToken = generateAccessToken({ userId: adminUser.id, orgId: org, role: 'owner', email: 'admin@example.com', isSuperAdmin: true });

    // Estado inicial
    let setup = await req('GET', '/partners/me/payout-setup', A.token);
    assert.equal(setup.status, 200);
    assert.equal(setup.json['taxStatus'], 'pending');
    assert.deepEqual(setup.json['blockers'], ['missing_document', 'missing_method']);
    assert.deepEqual(setup.json['available'], { method: true, documents: true });
    assert.equal((await req('GET', '/partners/me/payout-setup', plain.token)).status, 403);

    // Validación: 400 con campo y código, sin el valor
    const bad = await req('PUT', '/partners/me/payout-method', A.token, {
      method: 'bank', holderName: SECRET_HOLDER, bankName: 'Deutsche', country: 'DE', accountType: 'checking', iban: 'DE89370400440532013001',
    });
    assert.equal(bad.status, 400);
    assert.deepEqual((bad.json['error'] as { details: unknown }).details, { fields: [{ field: 'iban', code: 'INVALID_IBAN' }] });

    // Banco con titular distinto: se guarda con aviso, enmascarado
    const saved = await req('PUT', '/partners/me/payout-method', A.token, {
      method: 'bank', holderName: SECRET_HOLDER, bankName: 'Deutsche', country: 'DE', accountType: 'checking', iban: SECRET_IBAN, swift: 'DEUTDEFF',
    });
    assert.equal(saved.status, 200);
    assert.deepEqual(
      { masked: (saved.json['method'] as Record<string, unknown>)['masked'], mismatch: (saved.json['method'] as Record<string, unknown>)['holderMismatch'] },
      { masked: '****3000', mismatch: true }
    );
    // Cambio a PayPal: una sola activa, la anterior en el historial
    const paypal = await req('PUT', '/partners/me/payout-method', A.token, { method: 'paypal', email: SECRET_EMAIL });
    assert.equal(paypal.status, 200);
    const active = await fx.query<{ n: string }>('SELECT COUNT(*) AS n FROM partner_payout_methods WHERE partner_id = $1 AND replaced_at IS NULL', [A.partnerId]);
    assert.equal(Number(active.rows[0]!.n), 1);
    setup = await req('GET', '/partners/me/payout-setup', A.token);
    assert.equal((setup.json['history'] as unknown[]).length, 2);
    assert.equal((setup.json['method'] as Record<string, unknown>)['masked'], maskPayoutEmail(SECRET_EMAIL));

    // En la base no hay dato en claro (ninguna columna, ni el texto cifrado)
    const rows = await fx.query<{ t: string }>('SELECT row_to_json(m)::text AS t FROM partner_payout_methods m WHERE partner_id = $1', [A.partnerId]);
    const rawBytes = await fx.query<{ c: Buffer }>('SELECT ciphertext AS c FROM partner_payout_methods WHERE partner_id = $1', [A.partnerId]);
    for (const secret of [SECRET_EMAIL, SECRET_IBAN, SECRET_HOLDER, 'Deutsche']) {
      for (const r of rows.rows) assert.ok(!r.t.includes(secret), `base: ${secret}`);
      for (const r of rawBytes.rows) assert.ok(!r.c.toString('latin1').includes(secret), `bytes: ${secret}`);
    }

    // Otro socio no ve nada de A
    const setupB = await req('GET', '/partners/me/payout-setup', B.token);
    assert.equal(setupB.json['method'], null);
    assert.deepEqual(setupB.json['history'], []);

    // Admin: 403 sin superadmin; con superadmin, enmascarado y "Ver datos de pago" registrado
    assert.equal((await req('GET', `/admin/partners/${A.partnerId}/payout-setup`, A.token)).status, 403);
    assert.equal((await req('POST', `/admin/partners/${A.partnerId}/payout-method/reveal`, plain.token, {})).status, 403);
    const adminSetup = await req('GET', `/admin/partners/${A.partnerId}/payout-setup`, superToken);
    assert.equal(adminSetup.status, 200);
    assert.equal((adminSetup.json['method'] as Record<string, unknown>)['masked'], maskPayoutEmail(SECRET_EMAIL));
    const reveal = await req('POST', `/admin/partners/${A.partnerId}/payout-method/reveal`, superToken, {});
    assert.equal(reveal.status, 200);
    assert.equal((reveal.json['details'] as Record<string, unknown>)['email'], SECRET_EMAIL);
    const log = await fx.query<{ admin_id: string }>('SELECT admin_id FROM partner_payout_method_reveals WHERE partner_id = $1', [A.partnerId]);
    assert.deepEqual(log.rows.map((r) => r.admin_id), [adminUser.id]);
    assert.equal(((await req('GET', `/admin/partners/${A.partnerId}/payout-setup`, superToken)).json['reveals'] as unknown[]).length, 1);
    assert.equal((await req('POST', `/admin/partners/${B.partnerId}/payout-method/reveal`, superToken, {})).status, 404);

    // Subidas
    const meta = { entityType: 'person', usPerson: 'false', formType: 'W-8BEN' };
    const fake = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(200)]);
    let up = await req('POST', '/partners/me/documents/tax_form', A.token, undefined, pdfForm(fake, 'formulario.pdf', meta));
    assert.equal(up.status, 400);
    assert.equal(errCode(up), 'INVALID_PDF');
    const big = Buffer.concat([PDF.subarray(0, 9), Buffer.alloc(5 * 1024 * 1024 + 10, 0x20), Buffer.from('\n%%EOF\n')]);
    up = await req('POST', '/partners/me/documents/tax_form', A.token, undefined, pdfForm(big, 'grande.pdf', meta));
    assert.equal(up.status, 413);
    up = await req('POST', '/partners/me/documents/tax_form', A.token, undefined, pdfForm(PDF, 'w9.pdf', { ...meta, formType: 'W-9' }));
    assert.equal(up.status, 400);
    assert.equal((await req('POST', '/partners/me/documents/otro', A.token, undefined, pdfForm(PDF, 'x.pdf'))).status, 404);
    assert.equal((await req('POST', '/partners/me/documents/tax_form', plain.token, undefined, pdfForm(PDF, 'x.pdf', meta))).status, 403);
    up = await req('POST', '/partners/me/documents/tax_form', A.token, undefined, pdfForm(PDF, 'Mi W-8BEN firmado.pdf', meta));
    assert.equal(up.status, 201);
    const doc1 = up.json['document'] as { id: string; status: string; formType: string };
    assert.equal(doc1.status, 'in_review');
    assert.equal(doc1.formType, 'W-8BEN');
    assert.equal(storage.objects.size, 1);
    const key1 = [...storage.objects.keys()][0]!;
    assert.match(key1, new RegExp(`^partners/${A.partnerId}/tax_form/[0-9a-f-]{36}\\.pdf$`));
    assert.ok(logs.some((l) => l.includes('hello@gensmart.co') && l.includes('W-8BEN por revisar')), 'aviso interno');

    // Descarga: solo superadmin, URL de 5 minutos, registrada; el documento de A no se pide por B
    assert.equal((await req('POST', `/admin/partners/${A.partnerId}/documents/${doc1.id}/download`, A.token, {})).status, 403);
    assert.equal((await req('POST', `/admin/partners/${B.partnerId}/documents/${doc1.id}/download`, superToken, {})).status, 404);
    const dl = await req('POST', `/admin/partners/${A.partnerId}/documents/${doc1.id}/download`, superToken, {});
    assert.equal(dl.status, 200);
    const url = String(dl.json['url']);
    assert.ok(!storage.isExpired(url));
    clock += 5 * 60 * 1000 + 1;
    assert.ok(storage.isExpired(url));
    const dlog = await fx.query<{ n: string }>('SELECT COUNT(*) AS n FROM partner_document_downloads WHERE document_id = $1', [doc1.id]);
    assert.equal(Number(dlog.rows[0]!.n), 1);

    // Rechazar (motivo obligatorio), el socio ve el motivo; subir otro deja el anterior como histórico
    const reviewPath = (id: string) => `/admin/partners/${A.partnerId}/documents/${id}/review`;
    assert.equal((await req('POST', reviewPath(doc1.id), superToken, { decision: 'reject' })).status, 400);
    assert.equal((await req('POST', reviewPath(doc1.id), A.token, { decision: 'approve' })).status, 403);
    assert.equal((await req('POST', reviewPath(doc1.id), superToken, { decision: 'reject', reason: 'Falta la firma' })).status, 200);
    setup = await req('GET', '/partners/me/payout-setup', A.token);
    assert.equal(setup.json['taxStatus'], 'rejected');
    assert.equal((setup.json['taxDocument'] as Record<string, unknown>)['rejectionReason'], 'Falta la firma');
    assert.ok(logs.some((l) => l.includes('necesita un cambio')), 'correo de rechazo');
    up = await req('POST', '/partners/me/documents/tax_form', A.token, undefined, pdfForm(PDF, 'corregido.pdf', meta));
    const doc2 = up.json['document'] as { id: string };
    const hist = await fx.query<{ id: string; replaced_at: Date | null }>('SELECT id, replaced_at FROM partner_documents WHERE partner_id = $1 ORDER BY created_at', [A.partnerId]);
    assert.equal(hist.rows.length, 2);
    assert.ok(hist.rows[0]!.replaced_at, 'el anterior queda como histórico');
    assert.equal(storage.objects.size, 2, 'el PDF anterior no se borra');
    assert.equal((await req('POST', reviewPath(doc1.id), superToken, { decision: 'approve' })).status, 404, 'no se revisa uno reemplazado');

    // Pago: B (sin documento ni método) queda fuera; A entra al aprobar
    const comm = (partnerId: string, amount: number) =>
      fx.query(
        `INSERT INTO partner_commissions (partner_id, organization_id, organization_name, kind, stripe_invoice_id, invoice_number, plan,
           billing_interval, list_price_usd, percent, amount_usd, status, hold_until)
         VALUES ($1, $2, 'Negocio', 'commission', $3, 1, 'pro', 'monthly', 79, 25, $4, 'approved', NOW())`,
        [partnerId, org, `in_w86_${crypto.randomBytes(5).toString('hex')}`, amount]
      );
    await comm(A.partnerId, 19.75);
    await comm(B.partnerId, 10);
    const filter = await req('GET', '/admin/partners?payout=missing_method', superToken);
    const ids = (filter.json['partners'] as Array<{ id: string }>).map((p) => p.id);
    assert.ok(ids.includes(B.partnerId) && !ids.includes(A.partnerId));
    const inReview = await req('GET', '/admin/partners?payout=in_review', superToken);
    assert.ok((inReview.json['partners'] as Array<{ id: string }>).some((p) => p.id === A.partnerId));

    let cut = await req('GET', '/admin/partners/payouts', superToken);
    const rowOf = (id: string) => (cut.json['rows'] as Array<{ partnerId: string; payable: boolean; payoutBlockers: string[]; method: string | null }>).find((r) => r.partnerId === id)!;
    assert.deepEqual([rowOf(A.partnerId).payable, rowOf(A.partnerId).payoutBlockers], [false, ['document_in_review']]);
    assert.deepEqual([rowOf(B.partnerId).payable, rowOf(B.partnerId).payoutBlockers], [false, ['missing_document', 'missing_method']]);
    const payB = await req('POST', `/admin/partners/${B.partnerId}/payouts`, superToken, { paidAt: '2026-12-10', amountUsd: 10, reference: 'TRF-B' });
    assert.equal(payB.status, 409);
    assert.equal(errCode(payB), 'PAYOUT_NOT_READY');

    assert.equal((await req('POST', reviewPath(doc2.id), superToken, { decision: 'approve' })).status, 200);
    assert.ok(logs.some((l) => l.includes('Aprobamos tu documento de socio')), 'correo de aprobación');
    cut = await req('GET', '/admin/partners/payouts', superToken);
    assert.deepEqual([rowOf(A.partnerId).payable, rowOf(A.partnerId).method], [true, 'paypal']);

    const mailsBefore = logs.filter((l) => l.includes('Registramos tu pago de socio')).length;
    const payA = await req('POST', `/admin/partners/${A.partnerId}/payouts`, superToken, { paidAt: '2026-12-10', amountUsd: 19.75, reference: 'TRF-A' });
    assert.equal(payA.status, 201);
    const payoutId = String(payA.json['id']);
    const row = await fx.query<{ method: string; notified_at: Date | null }>('SELECT method, notified_at FROM partner_payouts WHERE id = $1', [payoutId]);
    assert.equal(row.rows[0]!.method, 'paypal');
    assert.ok(row.rows[0]!.notified_at);
    assert.equal(logs.filter((l) => l.includes('Registramos tu pago de socio')).length - mailsBefore, 1, 'un correo por pago');
    // Un segundo intento con el mismo pago no envía otro
    let sent = 0;
    const again = await notifyPayoutOnce(payoutId, { email: 'x@example.com', name: 'X', language: 'es' }, { amountUsd: 19.75, paidAt: '2026-12-10', reference: 'TRF-A', method: 'paypal' }, {
      paid: async () => {
        sent += 1;
      },
    });
    assert.equal(again, false);
    assert.equal(sent, 0);
    // El socio ve el método en su historial de pagos
    const comms = await req('GET', '/partners/me/commissions', A.token);
    assert.equal((comms.json['payouts'] as Array<{ method: string }>)[0]?.method, 'paypal');
    const detail = await req('GET', `/admin/partners/${A.partnerId}`, superToken);
    assert.equal(((detail.json['partner'] as { payouts: Array<{ method: string }> }).payouts)[0]?.method, 'paypal');

    // Ni las respuestas (salvo "Ver datos de pago") ni los logs llevan el dato en claro
    for (const secret of [SECRET_EMAIL, SECRET_IBAN, SECRET_HOLDER]) {
      assert.ok(!responses.some((r) => r.includes(secret)), `respuesta: ${secret}`);
      assert.ok(!logs.some((l) => l.includes(secret)), `log: ${secret}`);
    }
  } finally {
    console.log = orig.log;
    console.error = orig.error;
    console.warn = orig.warn;
    server.close();
    for (const id of partnerIds) {
      await fx.query('DELETE FROM partner_payouts WHERE partner_id = $1', [id]);
      await fx.query('DELETE FROM partner_commissions WHERE partner_id = $1', [id]);
      await fx.query('DELETE FROM partners WHERE id = $1', [id]);
    }
    storageMod.setPartnerDocStorageForTests(undefined);
    await redis.quit().catch(() => undefined);
    await fx.cleanup();
  }
});
