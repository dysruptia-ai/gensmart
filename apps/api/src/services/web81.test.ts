/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-81: endurecimiento a partir del pentest (corrida A, 12 dic. 2026).
 * - Siempre: HSTS de 365 días con subdominios; X-XSS-Protection en 0; CORS sin cabeceras (ni
 *   Allow-Credentials) para orígenes no permitidos; no-store; límite del proxy de imágenes.
 * - Con WEB81_DB_TEST=1 (Postgres + Redis): no-store en /api/auth/* y en la config del widget; logout 204
 *   sin cuerpo; 404 en /messages con una sesión inexistente o de otro agente; límite de 10 sesiones por IP
 *   con la IP real detrás de Nginx (`trust proxy` = 1, X-Forwarded-For).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import { securityHeaders, credentialedCors, noStore, HSTS_MAX_AGE_SECONDS } from '../middleware/security';
import { parseTrustProxyHops } from '../utils/trust-proxy';

const dbEnabled = process.env['WEB81_DB_TEST'] === '1';
const ALLOWED = ['https://www.gensmart.co', 'https://gensmart.co'];

async function serve(app: express.Express): Promise<{ base: string; server: Server }> {
  const server = app.listen(0);
  await new Promise<void>((r) => server.once('listening', () => r()));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}

function headersApp(): express.Express {
  const app = express();
  app.use(securityHeaders());
  app.use(credentialedCors(ALLOWED));
  app.get('/api/health', noStore, (_req, res) => res.json({ status: 'ok' }));
  app.get('/api/x', (_req, res) => res.json({ ok: true }));
  return app;
}

test('HSTS de 365 días con includeSubDomains (sin preload) y X-XSS-Protection en 0', async () => {
  const { base, server } = await serve(headersApp());
  try {
    const res = await fetch(`${base}/api/x`);
    assert.equal(res.headers.get('strict-transport-security'), `max-age=${HSTS_MAX_AGE_SECONDS}; includeSubDomains`);
    assert.equal(HSTS_MAX_AGE_SECONDS, 365 * 24 * 60 * 60);
    assert.equal(res.headers.get('x-xss-protection'), '0');
  } finally {
    server.close();
  }
});

test('/api/health responde con Cache-Control: no-store', async () => {
  const { base, server } = await serve(headersApp());
  try {
    const res = await fetch(`${base}/api/health`);
    assert.equal(res.headers.get('cache-control'), 'no-store');
  } finally {
    server.close();
  }
});

test('CORS: origen permitido recibe Allow-Origin y Allow-Credentials; uno no permitido, ninguna', async () => {
  const { base, server } = await serve(headersApp());
  try {
    const ok = await fetch(`${base}/api/x`, { headers: { Origin: 'https://www.gensmart.co' } });
    assert.equal(ok.headers.get('access-control-allow-origin'), 'https://www.gensmart.co');
    assert.equal(ok.headers.get('access-control-allow-credentials'), 'true');
    assert.match(ok.headers.get('vary') ?? '', /Origin/);

    const evil = await fetch(`${base}/api/x`, { headers: { Origin: 'https://evil.example' } });
    assert.equal(evil.headers.get('access-control-allow-origin'), null);
    assert.equal(evil.headers.get('access-control-allow-credentials'), null);
    assert.match(evil.headers.get('vary') ?? '', /Origin/);

    const pre = await fetch(`${base}/api/x`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' },
    });
    assert.equal(pre.headers.get('access-control-allow-origin'), null);
    assert.equal(pre.headers.get('access-control-allow-credentials'), null);

    const none = await fetch(`${base}/api/x`);
    assert.equal(none.headers.get('access-control-allow-credentials'), null);
  } finally {
    server.close();
  }
});

test('proxy de imágenes: límite por IP generoso; solo https', async () => {
  const { MEDIA_PROXY_RATE_LIMIT } = await import('../routes/media');
  assert.deepEqual(MEDIA_PROXY_RATE_LIMIT, { windowSeconds: 60, maxRequests: 1200 });
  const { assertSafeUrl } = await import('./safe-url');
  await assert.rejects(assertSafeUrl('http://example.com/a.jpg'), { code: 'NOT_HTTPS' });
});

test('web-81 con la base: auth, widget y límite de sesiones detrás de Nginx', { skip: !dbEnabled }, async () => {
  const cookieParser = (await import('cookie-parser')).default;
  const authRouter = (await import('../routes/auth')).default;
  const widgetRouter = (await import('../routes/widget')).default;
  const { errorHandler } = await import('../middleware/errorHandler');
  const { redis } = await import('../config/redis');
  const { env } = await import('../config/env');
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const { widgetConfigCacheKey } = await import('./widget-config');

  const fx = await startInboxFixture('iweb81');
  const app = express();
  app.set('trust proxy', parseTrustProxyHops(undefined, true)); // producción: 1 salto (Nginx)
  app.use(cookieParser());
  app.use(express.json());
  app.use('/api/auth', noStore, authRouter);
  app.use('/api/widget', widgetRouter);
  app.use(errorHandler);
  const { base, server } = await serve(app);

  const realIp = `203.0.113.${Math.floor(Math.random() * 200) + 1}`;
  const otherIp = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;
  const keys = [`rl:widget:session:${realIp}`, `rl:widget:session:${otherIp}`];

  try {
    // logout sin credenciales: 204 sin cuerpo y no-store
    const out = await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { Origin: env.FRONTEND_URL } });
    assert.equal(out.status, 204);
    assert.equal(await out.text(), '');
    assert.equal(out.headers.get('cache-control'), 'no-store');

    // otra ruta de auth (error de validación) también no-store
    const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(login.headers.get('cache-control'), 'no-store');

    // config del widget: no-store
    const org = await fx.makeOrg('pro');
    const agent = await fx.makeAgent(org, 'Widget 81');
    const other = await fx.makeAgent(org, 'Otro 81');
    await fx.query(`UPDATE agents SET status = 'active', channels = '["web"]'::jsonb WHERE id = ANY($1)`, [[agent, other]]);
    keys.push(widgetConfigCacheKey(agent));
    const cfg = await fetch(`${base}/api/widget/${agent}/config`);
    assert.equal(cfg.status, 200);
    assert.equal(cfg.headers.get('cache-control'), 'no-store');

    // sesión real de `agent`
    const s = await fetch(`${base}/api/widget/${agent}/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.9.9.9, ${otherIp}` },
      body: '{}',
    });
    assert.equal(s.status, 200, await s.clone().text());
    const { sessionId } = (await s.json()) as { sessionId: string };

    // /messages: sesión inexistente → 404; la de otro agente → 404 (no revela que existe); la propia → 200
    const msgs = (a: string, sid: string) => fetch(`${base}/api/widget/${a}/messages?sessionId=${sid}&after=${encodeURIComponent(new Date().toISOString())}`);
    assert.equal((await msgs(agent, randomUUID())).status, 404);
    assert.equal((await msgs(other, sessionId)).status, 404);
    const own = await fetch(`${base}/api/widget/${agent}/messages?sessionId=${sessionId}&after=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`, {
      signal: AbortSignal.timeout(1000),
    }).catch((err: unknown) => err);
    // la propia entra al long-poll (no responde 404 de inmediato)
    assert.ok(own instanceof Error && own.name === 'TimeoutError', 'la sesión propia espera mensajes');

    // límite: 10 sesiones por IP real por hora. La IP real es la que agrega Nginx (último valor de
    // X-Forwarded-For); cambiar lo que pone el cliente a la izquierda no sirve para saltarse el límite.
    const create = (xff: string) =>
      fetch(`${base}/api/widget/${randomUUID()}/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xff },
        body: '{}',
      });
    for (let i = 0; i < 10; i++) {
      assert.equal((await create(`192.0.2.${i}, ${realIp}`)).status, 404, `intento ${i + 1}: agente inexistente, dentro del límite`);
    }
    assert.equal((await create(`192.0.2.77, ${realIp}`)).status, 429, 'el 11.º de la misma IP real se rechaza');
    assert.equal((await create(`${realIp}, ${otherIp}`)).status, 404, 'otra IP real sigue pudiendo');
  } finally {
    await redis.del(...keys);
    server.close();
    await fx.cleanup();
  }
});
