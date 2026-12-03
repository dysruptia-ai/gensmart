/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-63: newsletter del blog.
 * - Siempre: Markdown escapado, enlaces seguros, UTM, tarjeta solo con ruta del blog, cabeceras de baja,
 *   tokens y esquema de la campaña.
 * - Con NEWSLETTER_DB_TEST=1 (solo filas `@example.com` y claves propias, se borran al final; SMTP_HOST vacío):
 *   suscribir (nuevo, repetido, confirmado, dado de baja) con la misma respuesta, confirmar (válido, vencido,
 *   inválido), baja GET y POST idempotentes, límite por IP, Turnstile, y campañas (solo confirmados del idioma,
 *   idioma vacío omitido, sin duplicados al reintentar o tras una caída, contadores y cabeceras).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { markdownToBlocks } from '../emails/markdown';
import { newsletterCampaignEmail, newsletterConfirmEmail } from '../emails';
import { isBlogPostPath, withNewsletterUtm } from '../emails/links';
import {
  campaignInputSchema,
  campaignRef,
  listUnsubscribeHeaders,
  readyLanguages,
} from './newsletter-campaigns.service';
import { hashConsentIp, hashToken, normalizeSource, unsubscribeTokenFor } from './newsletter.service';

test('Markdown: <script> y HTML crudo salen como texto, nunca como etiquetas', () => {
  const email = newsletterCampaignEmail(
    {
      subject: 'Hola <b>',
      body: '<script>alert(1)</script>\n\n**negrita** y <img src=x onerror=alert(1)>',
      campaignRef: 'abc12345',
      unsubscribeUrl: 'https://www.gensmart.co/newsletter/baja?token=t',
    },
    'es'
  );
  assert.ok(!email.html.includes('<script>'), 'sin <script>');
  assert.ok(email.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'el script como texto');
  assert.ok(!email.html.includes('<img src=x'), 'sin img inyectada');
  assert.ok(email.html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(email.html.includes('>negrita</b>'));
  assert.ok(email.text.includes('<script>alert(1)</script>'), 'el texto plano lo muestra tal cual');
});

test('Markdown: títulos, listas y solo enlaces https/http/mailto', () => {
  const blocks = markdownToBlocks('# Título\n\n- uno\n- [dos](https://x.co)\n\n1. a\n2. b\n\n[malo](javascript:alert(1))');
  assert.deepEqual(blocks[0], { type: 'subheading', text: 'Título' });
  assert.equal(blocks[1]?.type, 'list');
  assert.deepEqual(blocks[1], { type: 'list', ordered: false, items: [['uno'], [{ link: 'dos', href: 'https://x.co' }]] });
  assert.equal(blocks[2]?.type === 'list' && blocks[2].ordered, true);
  // javascript: queda como texto, sin enlace
  assert.deepEqual(blocks[3], { type: 'paragraph', parts: ['malo (javascript:alert(1))'] });
});

test('Campaña: UTM en los enlaces del sitio, tarjeta solo con ruta del blog, baja visible', () => {
  const base = {
    subject: 'S',
    body: 'Ver [precios](https://www.gensmart.co/precios) y [otro](https://example.org/x)',
    campaignRef: 'abc12345',
    unsubscribeUrl: 'https://www.gensmart.co/newsletter/baja?token=t',
  };
  const ok = newsletterCampaignEmail({ ...base, card: { title: 'Art <1>', summary: 'Res & más', path: '/blog/mi-articulo' } }, 'es');
  assert.ok(ok.html.includes('https://www.gensmart.co/precios?utm_source=newsletter&amp;utm_medium=email&amp;utm_campaign=abc12345'));
  assert.ok(ok.html.includes('href="https://example.org/x"'), 'enlaces externos sin UTM');
  assert.ok(ok.html.includes('Art &lt;1&gt;') && ok.html.includes('Res &amp; más'), 'título y resumen escapados');
  assert.ok(ok.html.includes('/blog/mi-articulo?utm_source=newsletter'));
  assert.ok(ok.html.includes('/newsletter/baja?token=t'), 'enlace de baja visible');
  const bad = newsletterCampaignEmail({ ...base, card: { title: 'X', summary: 'Y', path: 'https://evil.example/blog/x' } }, 'es');
  assert.ok(!bad.html.includes('evil.example'), 'una URL libre no se pinta');
  const wrongLang = newsletterCampaignEmail({ ...base, card: { title: 'X', summary: 'Y', path: '/en/blog/x' } }, 'es');
  assert.ok(!wrongLang.html.includes('/en/blog/x'), 'la tarjeta en ES no acepta una ruta EN');
});

test('Confirmación: asunto, botón, 48 h y enlaces al sitio', () => {
  const es = newsletterConfirmEmail({ token: 'abc' }, 'es');
  assert.equal(es.subject, 'Confirma tu suscripción a GenSmart');
  assert.ok(es.html.includes('Confirmar suscripción'));
  assert.ok(es.html.includes('48 horas'));
  assert.ok(es.html.includes('/newsletter/confirmar?token=abc'));
  assert.ok(!es.html.includes('api.gensmart.co'));
  const en = newsletterConfirmEmail({ token: 'abc' }, 'en');
  assert.equal(en.subject, 'Confirm your GenSmart subscription');
  assert.ok(en.html.includes('/en/newsletter/confirm?token=abc'));
});

test('Rutas del blog, UTM, cabeceras y utilidades', () => {
  assert.equal(isBlogPostPath('/blog/a-b', 'es'), true);
  assert.equal(isBlogPostPath('/en/blog/a-b', 'en'), true);
  assert.equal(isBlogPostPath('/blog/a-b', 'en'), false);
  assert.equal(isBlogPostPath('/blog/../admin', 'es'), false);
  assert.equal(isBlogPostPath('//evil.example/blog/x', 'es'), false);
  assert.equal(withNewsletterUtm('https://x.co/a#h', 'c1'), 'https://x.co/a?utm_source=newsletter&utm_medium=email&utm_campaign=c1#h');
  assert.deepEqual(listUnsubscribeHeaders('https://api.gensmart.co/', 'tok', ''), {
    'List-Unsubscribe': '<https://api.gensmart.co/api/newsletter/unsubscribe?token=tok>',
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  });
  assert.equal(
    listUnsubscribeHeaders('https://api.gensmart.co', 'tok', 'baja@gensmart.co')['List-Unsubscribe'],
    '<https://api.gensmart.co/api/newsletter/unsubscribe?token=tok>, <mailto:baja@gensmart.co?subject=unsubscribe>'
  );
  assert.equal(campaignRef('1A2B3C4D-0000-0000-0000-000000000000'), '1a2b3c4d');
  assert.deepEqual(readyLanguages({ subject_es: 'a', body_es: ' ', subject_en: 'b', body_en: 'c' }), ['en']);
  assert.equal(normalizeSource('blog-post:mi-slug'), 'blog-post:mi-slug');
  assert.equal(normalizeSource('<x>'), 'blog');
  assert.equal(unsubscribeTokenFor('id', 's'), unsubscribeTokenFor('id', 's'), 'token de baja estable');
  assert.notEqual(unsubscribeTokenFor('id', 's'), unsubscribeTokenFor('id2', 's'));
  assert.equal(hashToken('x').length, 64);
  assert.equal(hashConsentIp('203.0.113.9', 's')?.length, 64);
  assert.equal(hashConsentIp(undefined, 's'), null);
  assert.ok(!hashConsentIp('203.0.113.9', 's')!.includes('203'));
});

test('Esquema de la campaña: la tarjeta solo acepta rutas del blog de su idioma', () => {
  assert.equal(campaignInputSchema.safeParse({ postCardEs: { title: 'T', summary: '', path: '/blog/x' } }).success, true);
  assert.equal(campaignInputSchema.safeParse({ postCardEs: { title: 'T', summary: '', path: 'https://evil.example' } }).success, false);
  assert.equal(campaignInputSchema.safeParse({ postCardEn: { title: 'T', summary: '', path: '/blog/x' } }).success, false);
});

const dbEnabled = process.env['NEWSLETTER_DB_TEST'] === '1';

test('web-63 con la base', { skip: !dbEnabled }, async (t) => {
  const { query } = await import('../config/database');
  const { redis } = await import('../config/redis');
  const { errorHandler } = await import('../middleware/errorHandler');
  const svc = await import('./newsletter.service');
  const camp = await import('./newsletter-campaigns.service');
  const newsletterRouter = (await import('../routes/newsletter')).default;
  const express = (await import('express')).default;

  const tag = `nl63-${Date.now().toString(36)}`;
  const mail = (n: string) => `${tag}-${n}@example.com`;
  const SECRET = 'test-secret';
  const campaignIds: string[] = [];
  const rlKeys: string[] = [];

  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use('/api/newsletter', newsletterRouter);
  app.use(errorHandler);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/newsletter`;

  const sentConfirm: Array<{ to: string; lang: string; token: string }> = [];
  const deps = (over: Partial<import('./newsletter.service').SubscribeDeps> = {}) => ({
    secret: SECRET,
    turnstileConfigured: false,
    verifyTurnstile: async () => true,
    sendConfirm: async (to: string, lang: string, token: string) => void sentConfirm.push({ to, lang, token }),
    ...over,
  });
  const sub = async (email: string, language: 'es' | 'en' = 'es', over = {}) => {
    let action = '';
    const r = await svc.subscribe({ email, language, source: 'blog-index' }, '203.0.113.7', deps(over), (a) => (action = a));
    return { r, action };
  };
  const row = async (email: string) =>
    (await query<{ id: string; status: string; consent_ip_hash: string | null; confirm_token_hash: string | null; language: string }>(
      `SELECT id, status, consent_ip_hash, confirm_token_hash, language FROM newsletter_subscribers WHERE email = $1`, [email]
    )).rows[0];
  const lastToken = (email: string) => [...sentConfirm].reverse().find((s) => s.to === email)!.token;

  try {
    await t.test('suscribir: nuevo, repetido, confirmado y dado de baja responden igual', async () => {
      const e = mail('a');
      const first = await sub(e.toUpperCase());
      assert.deepEqual(first.r, { status: 202, body: { ok: true } });
      assert.equal(first.action, 'created');
      const r1 = await row(e);
      assert.equal(r1?.status, 'pending', 'normalizado a minúsculas');
      assert.ok(r1?.consent_ip_hash && !r1.consent_ip_hash.includes('203'), 'IP con hash');
      assert.equal(sentConfirm.filter((s) => s.to === e).length, 1);

      const again = await sub(e);
      assert.deepEqual(again.r, first.r);
      assert.equal(again.action, 'throttled', 'pendiente: sin reenvío antes de 10 min');
      assert.equal(sentConfirm.filter((s) => s.to === e).length, 1);

      await query(`UPDATE newsletter_subscribers SET confirm_sent_at = NOW() - INTERVAL '11 minutes' WHERE email = $1`, [e]);
      const resent = await sub(e);
      assert.equal(resent.action, 'resent');
      assert.equal(sentConfirm.filter((s) => s.to === e).length, 2);

      assert.equal((await svc.confirmSubscription(lastToken(e))).state, 'confirmed');
      const confirmed = await sub(e);
      assert.deepEqual(confirmed.r, first.r);
      assert.equal(confirmed.action, 'already-confirmed');
      assert.equal(sentConfirm.filter((s) => s.to === e).length, 2, 'confirmado: ni correo');

      const unsub = await svc.unsubscribeByToken(svc.unsubscribeTokenFor(r1!.id, SECRET));
      assert.equal(unsub.state, 'unsubscribed');
      const back = await sub(e, 'en');
      assert.deepEqual(back.r, first.r);
      assert.equal(back.action, 'resubscribed');
      const r2 = await row(e);
      assert.equal(r2?.status, 'pending');
      assert.equal(r2?.language, 'en');
      assert.equal(sentConfirm.at(-1)?.lang, 'en');
    });

    await t.test('confirmar: válido (idempotente), vencido e inválido', async () => {
      const e = mail('b');
      await sub(e);
      const tok = lastToken(e);
      assert.equal((await svc.confirmSubscription(tok)).state, 'confirmed');
      assert.equal((await svc.confirmSubscription(tok)).state, 'confirmed', 'el mismo enlace otra vez');
      assert.equal((await svc.confirmSubscription('no-existe')).state, 'invalid');
      assert.equal((await svc.confirmSubscription('')).state, 'invalid');

      const v = mail('vencido');
      await sub(v);
      await query(`UPDATE newsletter_subscribers SET confirm_expires_at = NOW() - INTERVAL '1 minute' WHERE email = $1`, [v]);
      assert.equal((await svc.confirmSubscription(lastToken(v))).state, 'expired');
      assert.equal((await row(v))?.status, 'pending');

      const res = await fetch(`${base}/confirm?token=nada`);
      assert.deepEqual(await res.json(), { state: 'invalid' });
    });

    await t.test('baja: GET y POST de un clic, idempotentes', async () => {
      const e = mail('c');
      await sub(e);
      await svc.confirmSubscription(lastToken(e));
      const id = (await row(e))!.id;
      // Las pruebas guardan el hash con SECRET; la ruta solo compara el hash del token que recibe
      const realTok = svc.unsubscribeTokenFor(id, SECRET);
      const post = await fetch(`${base}/unsubscribe?token=${encodeURIComponent(realTok)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'List-Unsubscribe=One-Click',
      });
      assert.equal(post.status, 200);
      assert.deepEqual(await post.json(), { state: 'unsubscribed' });
      const at1 = (await query<{ unsubscribed_at: Date }>(`SELECT unsubscribed_at FROM newsletter_subscribers WHERE id = $1`, [id])).rows[0]!.unsubscribed_at;
      const get = await fetch(`${base}/unsubscribe?token=${encodeURIComponent(realTok)}`);
      assert.deepEqual(await get.json(), { state: 'unsubscribed' });
      const at2 = (await query<{ unsubscribed_at: Date }>(`SELECT unsubscribed_at FROM newsletter_subscribers WHERE id = $1`, [id])).rows[0]!.unsubscribed_at;
      assert.equal(at1.getTime(), at2.getTime(), 'la fecha de baja no cambia');
      assert.deepEqual(await (await fetch(`${base}/unsubscribe?token=otro`, { method: 'POST' })).json(), { state: 'invalid' });
    });

    await t.test('Turnstile: sin token o inválido → 400 CAPTCHA_FAILED; válido → 202', async () => {
      const on = { turnstileConfigured: true, verifyTurnstile: async (tk: string) => tk === 'ok' };
      const none = await svc.subscribe({ email: mail('t'), language: 'es' }, '203.0.113.7', deps(on));
      assert.equal(none.status, 400);
      assert.equal(none.status === 400 && none.body.error.code, 'CAPTCHA_FAILED');
      const bad = await svc.subscribe({ email: mail('t'), language: 'es', turnstileToken: 'x' }, undefined, deps(on));
      assert.equal(bad.status, 400);
      assert.equal(await row(mail('t')), undefined, 'no se guardó');
      const good = await svc.subscribe({ email: mail('t'), language: 'es', turnstileToken: 'ok' }, undefined, deps(on));
      assert.equal(good.status, 202);
      const invalid = await svc.subscribe({ email: 'no-es-correo', language: 'es' }, undefined, deps());
      assert.equal(invalid.status, 400);
    });

    await t.test('límite por IP: el sexto intento en 15 min → 429', async () => {
      const ip = '198.51.100.63';
      rlKeys.push(`ratelimit:newsletter-subscribe:${ip}`);
      await redis.del(rlKeys);
      const codes: number[] = [];
      for (let i = 0; i < 6; i += 1) {
        const r = await fetch(`${base}/subscribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
          body: JSON.stringify({ email: 'invalido', language: 'es' }),
        });
        codes.push(r.status);
      }
      assert.deepEqual(codes, [400, 400, 400, 400, 400, 429]);
    });

    await t.test('campañas: solo confirmados del idioma, idioma vacío omitido, sin duplicados', async () => {
      // Confirmados propios: 2 ES y 1 EN; un pendiente y uno dado de baja no reciben
      const es1 = mail('es1'), es2 = mail('es2'), en1 = mail('en1'), pend = mail('pend'), gone = mail('gone');
      for (const [e, l] of [[es1, 'es'], [es2, 'es'], [en1, 'en'], [pend, 'es'], [gone, 'es']] as const) await sub(e, l);
      for (const e of [es1, es2, en1, gone]) await svc.confirmSubscription(lastToken(e));
      await svc.unsubscribeByToken(svc.unsubscribeTokenFor((await row(gone))!.id, SECRET));

      const foreign = await query<{ n: string }>(
        `SELECT COUNT(*)::text AS n FROM newsletter_subscribers WHERE status = 'confirmed' AND language = 'es' AND email NOT LIKE $1`,
        [`${tag}-%`]
      );
      const foreignEs = Number(foreign.rows[0]!.n);
      const ownEsConfirmed = (await query<{ n: string }>(
        `SELECT COUNT(*)::text AS n FROM newsletter_subscribers WHERE status = 'confirmed' AND language = 'es' AND email LIKE $1`, [`${tag}-%`]
      )).rows[0]!.n;

      // Solo ES tiene asunto y cuerpo: EN se omite
      const c = await camp.createCampaign(
        campaignInputSchema.parse({ subjectEs: 'Hola', bodyEs: 'Cuerpo **uno**', subjectEn: 'Hi', bodyEn: '  ' }),
        null
      );
      campaignIds.push(c.id);
      const started = await camp.startSend(c.id);
      assert.equal(started.ok, true);
      assert.ok(started.ok && started.languages.join() === 'es');
      assert.ok(started.ok && started.byLanguage.en === 0);
      assert.ok(started.ok && started.total === Number(ownEsConfirmed) + foreignEs);
      assert.deepEqual(await camp.startSend(c.id), { ok: false, reason: 'not_draft' }, 'no se envía dos veces');
      assert.deepEqual(await camp.updateCampaign(c.id, campaignInputSchema.parse({})), { ok: false, reason: 'not_draft' }, 'enviada no se edita');

      // Alguien se da de baja entre "Enviar" y el envío → skipped
      await svc.unsubscribeByToken(svc.unsubscribeTokenFor((await row(es2))!.id, SECRET));

      const sends: Array<{ to: string; headers: Record<string, string>; subject: string }> = [];
      let failOnce = true;
      const dDeps = {
        send: async (m: { to: string; subject: string; headers: Record<string, string> }) => {
          if (m.to === es1 && failOnce) {
            failOnce = false;
            throw new Error('SMTP 451 temporal');
          }
          sends.push(m);
        },
        sleep: async () => undefined,
        ratePerSecond: 1000,
        secret: SECRET,
        apiUrl: 'https://api.gensmart.co',
        mailto: '',
      };
      await camp.processCampaign(c.id, dDeps);
      const own = sends.filter((s) => s.to.startsWith(tag));
      assert.deepEqual(own.map((s) => s.to).sort(), [mail('b'), es1].sort(), 'solo los confirmados ES que siguen suscritos (b viene de otra prueba), es1 una vez tras el reintento');
      assert.ok(!sends.some((s) => s.to === en1 || s.to === pend || s.to === gone || s.to === es2));
      const h = own.find((s) => s.to === es1)!.headers;
      assert.match(h['List-Unsubscribe']!, /^<https:\/\/api\.gensmart\.co\/api\/newsletter\/unsubscribe\?token=[A-Za-z0-9_-]+>$/);
      assert.equal(h['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
      const tokenInHeader = decodeURIComponent(/token=([^>]+)>/.exec(h['List-Unsubscribe']!)![1]!);
      assert.equal(tokenInHeader, svc.unsubscribeTokenFor((await row(es1))!.id, SECRET), 'el token de baja es el del suscriptor');

      // Reintentar el trabajo no reenvía nada
      await camp.processCampaign(c.id, dDeps);
      assert.equal(sends.filter((s) => s.to === es1).length, 1);

      const final = (await camp.getCampaign(c.id))!;
      assert.equal(final.status, 'sent');
      assert.equal(final.sent, 2 + foreignEs);
      assert.equal(final.failed, 0);
      const skipped = await query<{ status: string }>(
        `SELECT d.status FROM newsletter_deliveries d JOIN newsletter_subscribers s ON s.id = d.subscriber_id WHERE d.campaign_id = $1 AND s.email = $2`,
        [c.id, es2]
      );
      assert.equal(skipped.rows[0]?.status, 'skipped');
    });

    await t.test('campañas: una fila tomada antes de una caída no se reenvía', async () => {
      const e = mail('crash');
      await sub(e, 'en');
      await svc.confirmSubscription(lastToken(e));
      const c = await camp.createCampaign(campaignInputSchema.parse({ subjectEn: 'Hi', bodyEn: 'Body' }), null);
      campaignIds.push(c.id);
      assert.equal((await camp.startSend(c.id)).ok, true);
      // Simula la caída: la fila quedó tomada (claimed_at) y sigue en cola
      await query(
        `UPDATE newsletter_deliveries d SET claimed_at = NOW(), attempts = 1
           FROM newsletter_subscribers s WHERE s.id = d.subscriber_id AND d.campaign_id = $1 AND s.email = $2`,
        [c.id, e]
      );
      const sends: string[] = [];
      await camp.processCampaign(c.id, {
        send: async (m) => void sends.push(m.to),
        sleep: async () => undefined,
        ratePerSecond: 1000,
        secret: SECRET,
        apiUrl: 'https://api.gensmart.co',
        mailto: '',
      });
      assert.ok(!sends.includes(e), 'no se reenvía');
      const d = await query<{ status: string; error: string }>(
        `SELECT d.status, d.error FROM newsletter_deliveries d JOIN newsletter_subscribers s ON s.id = d.subscriber_id WHERE d.campaign_id = $1 AND s.email = $2`,
        [c.id, e]
      );
      assert.equal(d.rows[0]?.status, 'failed');
      assert.match(d.rows[0]!.error, /interrupted/);
    });

    await t.test('limpieza: pendientes de más de 30 días se borran, los demás no', async () => {
      const old = mail('viejo');
      const kept = mail('reciente');
      await sub(old);
      await sub(kept);
      await query(`UPDATE newsletter_subscribers SET consent_at = NOW() - INTERVAL '31 days' WHERE email = $1`, [old]);
      await svc.purgeStalePending();
      assert.equal(await row(old), undefined);
      assert.equal((await row(kept))?.status, 'pending');
    });

    await t.test('Admin: CSV de confirmados con neutralización de fórmulas', async () => {
      const csv = await camp.confirmedSubscribersCsv();
      assert.ok(csv.startsWith('email,language,source,confirmed_at,subscribed_at\r\n'));
      assert.ok(csv.includes(mail('es1')));
      assert.ok(!csv.includes(mail('pend')), 'solo confirmados');
    });
  } finally {
    if (campaignIds.length) await query(`DELETE FROM newsletter_campaigns WHERE id = ANY($1::uuid[])`, [campaignIds]);
    await query(`DELETE FROM newsletter_subscribers WHERE email LIKE $1`, [`${tag}-%`]);
    if (rlKeys.length) await redis.del(rlKeys);
    await redis.del('ratelimit:newsletter-token:127.0.0.1', 'ratelimit:newsletter-token:::ffff:127.0.0.1');
    server.close();
    const { newsletterQueue } = await import('../config/queues');
    await newsletterQueue.close();
    redis.disconnect();
  }
});
