/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-81b: arreglos de la corrida B del pentest (autenticada, 12 dic. 2026).
 * - Siempre: decisión de revocación; recorte de webConfig por plan; correos y textos con
 *   `<img src=x onerror=alert(1)>` escapados; .ics escapado (RFC 5545).
 * - Con WEB81B_DB_TEST=1 (Postgres + Redis): logout invalida el access token (otra sesión sigue); reuso
 *   del refresh y cambio de contraseña revocan todo; PUT de agente en Solo/Pro; analytics-id y PUT
 *   /organization; límite de intentos de login por correo; webhooks con firma inválida sin efectos.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { isRevoked } from './session-revocation';
import { clampWebConfigToPlan } from './plan-web-config';

const dbEnabled = process.env['WEB81B_DB_TEST'] === '1';
const XSS = '<img src=x onerror=alert(1)>';

test('revocación: sid revocado o token anterior a la revocación del usuario', () => {
  assert.equal(isRevoked({ iat: 100 }, true, null), true);
  assert.equal(isRevoked({ iat: 100 }, false, null), false);
  assert.equal(isRevoked({ iat: 99 }, false, 100), true, 'emitido antes de revocar');
  assert.equal(isRevoked({ iat: 100 }, false, 100), false, 'mismo segundo: un login justo después funciona');
  assert.equal(isRevoked({ iat: 101 }, false, 100), false);
  assert.equal(isRevoked({}, false, 100), false);
});

test('webConfig: voz e imagen en false si el plan no las incluye; lo demás intacto', () => {
  const solo = { voiceMessages: false, imageVision: false };
  const starter = { voiceMessages: true, imageVision: false };
  const pro = { voiceMessages: true, imageVision: true };
  const wc = { primary_color: '#000000', voiceMessages: true, imageVision: true };
  assert.deepEqual(clampWebConfigToPlan(wc, solo), { primary_color: '#000000', voiceMessages: false, imageVision: false });
  assert.deepEqual(clampWebConfigToPlan(wc, starter), { primary_color: '#000000', voiceMessages: true, imageVision: false });
  assert.deepEqual(clampWebConfigToPlan(wc, pro), wc);
  assert.deepEqual(clampWebConfigToPlan({ primary_color: '#fff' }, solo), { primary_color: '#fff' }, 'sin las claves: no se agregan');
  assert.equal(clampWebConfigToPlan(null, solo), null);
});

test('correos: un nombre con HTML queda escapado en todos los campos de texto', async () => {
  const m = await import('../emails/index');
  const { buildContactEmail, contactSalesSchema } = await import('./contact-sales.service');
  const { buildDocsFeedbackEmail, docsFeedbackSchema } = await import('./docs-feedback.service');
  const { buildApplicationEmail } = await import('./partner.service');
  const { bodyToHtml } = await import('./email.service');
  const { DOC_FEEDBACK_REASONS } = await import('@gensmart/shared');
  const id = '00000000-0000-0000-0000-000000000000';

  const htmls: Array<[string, string]> = [];
  for (const l of ['es', 'en'] as const) {
    const add = (name: string, r: { html: string; subject: string }) => {
      htmls.push([`${name}/${l}`, r.html]);
      assert.ok(!/[\r\n]/.test(r.subject), `${name}: salto de línea en el asunto`);
    };
    add('welcome', m.welcomeEmail({ name: XSS, organizationName: XSS }, l));
    add('verify', m.verifyEmail({ name: XSS, token: 't' }, l));
    add('reset', m.passwordResetEmail({ name: XSS, token: 't' }, l));
    add('linked', m.accountLinkedEmail({ name: XSS, provider: XSS }, l));
    add('invitation', m.invitationEmail({ inviterName: XSS, organizationName: XSS, token: 't' }, l));
    add('org-access', m.orgAccessEmail({ storeName: XSS, token: 't' }, l));
    add('lead', m.highScoreLeadEmail({ name: XSS, score: 9, contactName: XSS, service: XSS, agentName: XSS, channelLabel: XSS, conversationId: id }, l));
    add('wait', m.inboxWaitAlertEmail({ name: XSS, waitingMinutes: 34, alertMinutes: 30, contactName: XSS, agentName: XSS, channelLabel: XSS, conversationId: id }, l));
    add('partner-applied', m.partnerAppliedEmail({ name: XSS }, l));
    add('partner-approved', m.partnerApprovedEmail({ name: XSS, code: 'K7M2QX9PRT', link: 'https://www.gensmart.co/x' }, l));
    add('partner-rejected', m.partnerRejectedEmail({ name: XSS, reason: XSS }, l));
    add('partner-payout', m.partnerPayoutEmail({ name: XSS, amount: XSS, date: XSS, reference: XSS }, l));
    add('plan-limit', m.planLimitEmail({ name: XSS, organizationName: XSS, used: 1, limit: 1 }, l));
    add('suspended', m.orgSuspendedEmail({ name: XSS, organizationName: XSS, reason: 'trial_expired' }, l));
    add('appt-new', m.appointmentNewEmail({ personName: XSS, date: '2026-12-03', time: '15:00', calendarName: XSS, phone: XSS, summary: XSS }, l));
    add('appt-ok', m.appointmentConfirmedEmail({ contactName: XSS, businessName: XSS, calendarName: XSS, date: '2026-12-03', time: '15:00', startTime: '2026-12-03T20:00:00.000Z', endTime: '2026-12-03T20:30:00.000Z', summary: XSS }, l));
    // El cuerpo es HTML de la organización (los valores ya llegan escapados); el resto, texto
    add('agent-notif', m.agentNotificationEmail({ subject: XSS, bodyHtml: '<p>ok</p>', agentName: XSS, conversationUrl: null }, l));
    add('agent-notif-test', m.agentNotificationTestEmail({ subject: XSS, toolName: XSS, recipient: XSS, sampleParams: { name: XSS } }, l));
  }
  const contact = buildContactEmail(contactSalesSchema.parse({ name: XSS, email: 'a@example.com', company: XSS, message: XSS, type: 'demo', language: 'es' }));
  htmls.push(['contact-sales', contact.content]);
  const docs = buildDocsFeedbackEmail(docsFeedbackSchema.parse({ page: 'primer-agente', language: 'es', helpful: false, reason: DOC_FEEDBACK_REASONS[0], comment: XSS }));
  htmls.push(['docs-feedback', docs.content]);
  const partner = buildApplicationEmail(
    { displayName: XSS, country: 'CO', website: XSS, language: 'es', promotionPlan: XSS } as Parameters<typeof buildApplicationEmail>[0],
    { email: 'a@example.com', name: XSS },
    'K7M2QX9PRT'
  );
  htmls.push(['partner-internal', partner.html]);
  htmls.push(['email-channel', bodyToHtml(`**${XSS}**\n${XSS}`)]);

  for (const [name, html] of htmls) {
    assert.ok(!html.includes('<img src=x'), `${name}: HTML sin escapar`);
    assert.ok(!/onerror=alert\(1\)>/.test(html.replace(/&lt;img src=x onerror=alert\(1\)&gt;/g, '')), `${name}: atributo suelto`);
  }
});

test('.ics: comas, punto y coma, barra invertida y saltos de línea escapados (RFC 5545)', async () => {
  const { icsText } = await import('./appointment-export.service');
  assert.equal(icsText('a,b;c\\d\ne\r\nf'), 'a\\,b\\;c\\\\d\\ne\\nf');
  assert.equal(icsText(XSS), XSS, 'un .ics es texto: el HTML no se interpreta, no se toca');
});

test('web-81b con la base', { skip: !dbEnabled }, async (t) => {
  process.env['WHATSAPP_APP_SECRET'] ||= 'web81b-test-secret';
  process.env['STRIPE_WEBHOOK_SECRET'] ||= 'whsec_web81b_test';
  const bcrypt = (await import('bcryptjs')).default;
  const express = (await import('express')).default;
  const cookieParser = (await import('cookie-parser')).default;
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const { redis } = await import('../config/redis');
  const { env } = await import('../config/env');
  const authService = await import('./auth.service');
  const authRouter = (await import('../routes/auth')).default;
  const organizationRouter = (await import('../routes/organization')).default;
  const { errorHandler } = await import('../middleware/errorHandler');

  const fx = await startInboxFixture('iweb81b');
  const app = express();
  app.post('/api/billing/webhook', express.raw({ type: 'application/json' }), (await import('../routes/stripe-webhook')).stripeWebhookHandler);
  for (const ch of ['whatsapp', 'messenger', 'instagram']) app.use(`/api/${ch}/webhook`, express.raw({ type: 'application/json' }));
  app.use(cookieParser());
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api/organization', organizationRouter);
  app.use('/api/whatsapp', (await import('../routes/whatsapp')).default);
  app.use('/api/messenger', (await import('../routes/messenger')).default);
  app.use('/api/instagram', (await import('../routes/instagram')).default);
  app.use('/api/telegram', (await import('../routes/telegram')).default);
  app.use(errorHandler);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const PASSWORD = 'Web81b-Prueba!';

  async function userWithPassword(orgId: string, role: string): Promise<{ id: string; email: string }> {
    const u = await fx.makeUser(orgId, `U${role}${Math.random().toString(36).slice(2, 6)}`, role);
    await fx.query('UPDATE users SET password_hash = $1 WHERE id = $2', [await bcrypt.hash(PASSWORD, 4), u.id]);
    const email = (await fx.query<{ email: string }>('SELECT email FROM users WHERE id = $1', [u.id])).rows[0]!.email;
    return { id: u.id, email };
  }
  async function signIn(email: string): Promise<{ accessToken: string; refreshToken: string }> {
    const r = await authService.login({ email, password: PASSWORD, ip: '127.0.0.1' });
    assert.ok('accessToken' in r);
    return r;
  }
  const agentsStatus = async (token: string) => (await fx.call(token, 'GET', '/agents')).status;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  try {
    const org = await fx.makeOrg('pro');

    await t.test('logout: el access token de esa sesión da 401; la otra sesión sigue', async () => {
      const u = await userWithPassword(org, 'owner');
      const a = await signIn(u.email);
      const b = await signIn(u.email);
      assert.equal(await agentsStatus(a.accessToken), 200);
      const out = await fetch(`${base}/auth/logout`, {
        method: 'POST',
        headers: { Origin: env.FRONTEND_URL, Cookie: `refresh_token=${a.refreshToken}` },
      });
      assert.equal(out.status, 204);
      assert.equal(await agentsStatus(a.accessToken), 401, 'la sesión cerrada ya no sirve');
      assert.equal(await agentsStatus(b.accessToken), 200, 'la del otro equipo sigue');
      // el refresh renovado conserva la sesión: tras el logout de B, su token renovado tampoco sirve
      const b2 = await authService.refreshToken(b.refreshToken);
      await fetch(`${base}/auth/logout`, { method: 'POST', headers: { Origin: env.FRONTEND_URL, Cookie: `refresh_token=${b2.refreshToken}` } });
      assert.equal(await agentsStatus(b2.accessToken), 401);
    });

    await t.test('logout con solo el access token (Authorization) también revoca esa sesión', async () => {
      const u = await userWithPassword(org, 'admin');
      const a = await signIn(u.email);
      const out = await fetch(`${base}/auth/logout`, { method: 'POST', headers: { Origin: env.FRONTEND_URL, Authorization: `Bearer ${a.accessToken}` } });
      assert.equal(out.status, 204);
      assert.equal(await agentsStatus(a.accessToken), 401);
    });

    await t.test('reuso del refresh: todas las sesiones del usuario quedan revocadas', async () => {
      const u = await userWithPassword(org, 'admin');
      const a = await signIn(u.email);
      const other = await signIn(u.email);
      const a2 = await authService.refreshToken(a.refreshToken);
      await sleep(1100); // la revocación cubre los tokens de segundos anteriores
      const oldId = (await fx.query<{ id: string }>('SELECT id FROM refresh_tokens WHERE token_hash = $1', [crypto.createHash('sha256').update(a.refreshToken).digest('hex')])).rows[0]!.id;
      await redis.del(`refresh:rotated:${oldId}`); // fuera de la ventana de gracia
      await assert.rejects(authService.refreshToken(a.refreshToken), { code: 'TOKEN_REUSE' });
      assert.equal(await agentsStatus(a2.accessToken), 401);
      assert.equal(await agentsStatus(other.accessToken), 401);
      const fresh = await signIn(u.email);
      assert.equal(await agentsStatus(fresh.accessToken), 200, 'un ingreso nuevo funciona');
    });

    await t.test('cambio de contraseña (enlace de recuperación): revoca las sesiones abiertas', async () => {
      const u = await userWithPassword(org, 'member');
      const a = await signIn(u.email);
      await sleep(1100);
      const token = crypto.randomBytes(16).toString('hex');
      await fx.query(`INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1, $2, NOW() + interval '1 hour')`, [
        u.id,
        crypto.createHash('sha256').update(token).digest('hex'),
      ]);
      await authService.resetPassword({ token, password: PASSWORD });
      assert.equal(await agentsStatus(a.accessToken), 401);
    });

    await t.test('quitar a una persona del equipo: 403 en la siguiente petición (orgContext lee la membresía)', async () => {
      const u = await userWithPassword(org, 'member');
      const a = await signIn(u.email);
      assert.equal(await agentsStatus(a.accessToken), 200);
      await fx.query('DELETE FROM user_organizations WHERE user_id = $1 AND organization_id = $2', [u.id, org]);
      assert.equal(await agentsStatus(a.accessToken), 403);
      await assert.rejects(authService.refreshToken(a.refreshToken), { code: 'NOT_A_MEMBER' });
    });

    await t.test('PUT de agente: Solo guarda voz e imagen en false; Pro las respeta', async () => {
      const solo = await fx.makeOrg('solo');
      const soloOwner = await fx.makeUser(solo, 'SoloOwner', 'owner');
      const soloAgent = await fx.makeAgent(solo, 'Solo');
      const proOwner = await fx.makeUser(org, 'ProOwner', 'owner');
      const proAgent = await fx.makeAgent(org, 'Pro');
      const body = { webConfig: { primary_color: '#123456', voiceMessages: true, imageVision: true } };
      const s = await fx.call(soloOwner.token, 'PUT', `/agents/${soloAgent}`, body);
      assert.equal(s.status, 200, JSON.stringify(s.json));
      const sw = (s.json['agent'] as { webConfig: Record<string, unknown> }).webConfig;
      assert.equal(sw['voiceMessages'], false);
      assert.equal(sw['imageVision'], false);
      assert.equal(sw['primary_color'], '#123456', 'el resto se guarda');
      const p = await fx.call(proOwner.token, 'PUT', `/agents/${proAgent}`, body);
      const pw = (p.json['agent'] as { webConfig: Record<string, unknown> }).webConfig;
      assert.equal(pw['voiceMessages'], true);
      assert.equal(pw['imageVision'], true);
    });

    await t.test('analytics-id: Miembro 403; Administrador 204', async () => {
      const member = await fx.makeUser(org, 'Miembro', 'member');
      const admin = await fx.makeUser(org, 'Admin', 'admin');
      const call = (token: string, method: string) =>
        fetch(`${base}/organization/analytics-id`, { method, headers: { Authorization: `Bearer ${token}` } });
      assert.equal((await call(member.token, 'DELETE')).status, 403);
      assert.equal((await call(member.token, 'GET')).status, 403);
      assert.equal((await call(admin.token, 'DELETE')).status, 204);
    });

    await t.test('PUT /organization: un id ajeno en el cuerpo da 400; el propio se acepta', async () => {
      const owner = await fx.makeUser(org, 'Dueno', 'owner');
      const put = (body: unknown) =>
        fetch(`${base}/organization`, {
          method: 'PUT',
          headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
      const other = await fx.makeOrg('pro');
      assert.equal((await put({ id: other, name: 'Cambiada 81b' })).status, 400);
      const name = (await fx.query<{ name: string }>('SELECT name FROM organizations WHERE id = $1', [org])).rows[0]!.name;
      assert.notEqual(name, 'Cambiada 81b', 'nada cambió');
      assert.equal((await put({ id: org, name: 'Propia 81b' })).status, 200);
      assert.equal((await put({ name: 'Sin id 81b' })).status, 200);
    });

    await t.test('login: 5 fallos del mismo correo e IP bloquean (también con un correo que no existe)', async () => {
      const u = await userWithPassword(org, 'member');
      const ghost = `nadie-${crypto.randomUUID()}@example.com`;
      for (const email of [u.email, ghost]) {
        for (let i = 0; i < 5; i++) {
          await assert.rejects(authService.login({ email, password: 'mala', ip: '198.51.100.81' }), { code: 'INVALID_CREDENTIALS' });
        }
        // mismo 429 exista o no el correo: no revela nada
        await assert.rejects(authService.login({ email, password: PASSWORD, ip: '198.51.100.81' }), { code: 'TOO_MANY_ATTEMPTS' });
      }
      const ok = await authService.login({ email: u.email, password: PASSWORD, ip: '198.51.100.82' });
      assert.ok('accessToken' in ok, 'otra IP del mismo dueño todavía puede (límite por correo: 20/h)');
    });

    await t.test('webhooks con firma inválida: rechazados y sin efectos', async () => {
      const count = async () => Number((await fx.query<{ n: string }>('SELECT COUNT(*)::text AS n FROM messages')).rows[0]!.n);
      const before = await count();
      const warnings: string[] = [];
      const origWarn = console.warn;
      console.warn = (...args: unknown[]) => { warnings.push(args.map(String).join(' ')); };
      try {
        const payload = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '1', changes: [] }] });
        for (const ch of ['whatsapp', 'messenger', 'instagram']) {
          const r = await fetch(`${base}/${ch}/webhook`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + '0'.repeat(64) },
            body: payload,
          });
          // Meta: se responde 200 de inmediato (si no, reintenta) y se descarta sin procesar
          assert.equal(r.status, 200, ch);
        }
        await sleep(200);
        for (const ch of ['whatsapp', 'messenger', 'instagram']) {
          assert.ok(warnings.some((w) => w.includes(`[${ch}] Invalid webhook signature`)), `${ch}: descartado por firma`);
        }
      } finally {
        console.warn = origWarn;
      }
      const tg = await fetch(`${base}/telegram/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': 'x'.repeat(32) },
        body: JSON.stringify({ update_id: 1 }),
      });
      assert.equal(tg.status, 401, 'telegram: secreto que no es de ningún agente');
      assert.equal((await fetch(`${base}/telegram/webhook`, { method: 'POST', body: '{}' })).status, 401, 'telegram: sin secreto');
      let handled = 0;
      const { stripeWebhookDeps } = await import('../routes/stripe-webhook');
      const orig = stripeWebhookDeps.handle;
      stripeWebhookDeps.handle = async () => { handled++; };
      try {
        const st = await fetch(`${base}/billing/webhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Stripe-Signature': `t=${Math.floor(Date.now() / 1000)},v1=${'0'.repeat(64)}` },
          body: JSON.stringify({ id: 'evt_x', type: 'checkout.session.completed' }),
        });
        assert.equal(st.status, 400, 'stripe: 400, lo que documenta Stripe');
        assert.deepEqual(await st.json(), { error: 'Invalid signature' }, 'sin detalles del error');
        assert.equal(handled, 0, 'stripe: el evento no se procesa');
      } finally {
        stripeWebhookDeps.handle = orig;
      }
      assert.equal(await count(), before, 'ningún mensaje nuevo');
    });
  } finally {
    server.close();
    await fx.cleanup();
  }
});

test('limitador: con logLabel, cada 429 deja un aviso en el log (sin la IP)', async () => {
  const { rateLimiter } = await import('../middleware/rateLimiter');
  const { redis } = await import('../config/redis');
  const prefix = `web81b-log-${crypto.randomUUID()}`;
  const limiter = rateLimiter({ windowSeconds: 60, maxRequests: 1, keyPrefix: prefix, logLabel: 'media proxy' });
  const warnings: string[] = [];
  const orig = console.warn;
  console.warn = (...a: unknown[]) => { warnings.push(a.map(String).join(' ')); };
  try {
    const run = async () => {
      let status = 200;
      const res = { status: (s: number) => { status = s; return { json: () => undefined }; } };
      await limiter({ ip: '203.0.113.9', socket: {} } as never, res as never, () => undefined);
      return status;
    };
    if ((await redis.ping().catch(() => null)) !== 'PONG') return; // sin Redis el limitador deja pasar
    assert.equal(await run(), 200);
    assert.equal(await run(), 429);
    assert.ok(warnings.some((w) => w.includes('[rate-limit] media proxy: 429')));
    assert.ok(!warnings.some((w) => w.includes('203.0.113.9')), 'sin la IP');
  } finally {
    console.warn = orig;
    await redis.del(`ratelimit:${prefix}:203.0.113.9`).catch(() => undefined);
    redis.disconnect();
  }
});
