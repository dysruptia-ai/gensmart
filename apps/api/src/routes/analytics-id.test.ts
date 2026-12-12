/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-73b: GET/DELETE /organization/analytics-id. Express real con dependencias en memoria (sin base de
 * datos); la sesión la simula un middleware que pone `req.user` como lo haría requireAuth + orgContext.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createAnalyticsIdRouter } from './analytics-id';
import { clearGaClientId, hasGaClientId } from '../services/ga4-purchase.service';

const store = new Map<string, string | null>([
  ['org-a', '123456789.1700000000'],
  ['org-b', null],
]);
let failNext = false;
let server: Server;
let base = '';

before(async () => {
  const app = express();
  app.use((req: Request, res: Response, next: NextFunction) => {
    const org = req.header('x-test-org');
    if (!org) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED' } });
      return;
    }
    (req as unknown as { user: { orgId: string } }).user = { orgId: org };
    next();
  });
  app.use(
    '/api/organization/analytics-id',
    createAnalyticsIdRouter({
      has: async (orgId) => {
        if (failNext) throw new Error('db down');
        return (store.get(orgId) ?? null) !== null;
      },
      clear: async (orgId) => {
        if (failNext) throw new Error('db down');
        if (store.has(orgId)) store.set(orgId, null);
      },
    })
  );
  app.use((_err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    res.status(500).json({ error: { code: 'INTERNAL' } });
  });
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/organization/analytics-id`;
});

after(() => server.close());

const call = (method: string, org?: string) => fetch(base, { method, headers: org ? { 'x-test-org': org } : {} });

test('GET dice si hay client_id, sin devolver el valor', async () => {
  const res = await call('GET', 'org-a');
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.deepEqual(JSON.parse(text), { hasGaClientId: true });
  assert.ok(!text.includes('123456789'), 'el valor nunca sale de la API');
  assert.deepEqual(await (await call('GET', 'org-b')).json(), { hasGaClientId: false });
});

test('DELETE borra el client_id y es idempotente; solo toca la organización de la sesión', async () => {
  store.set('org-c', '42.17');
  assert.equal((await call('DELETE', 'org-a')).status, 204);
  assert.equal(store.get('org-a'), null);
  assert.equal(store.get('org-c'), '42.17', 'otra organización no cambia');
  assert.equal((await call('DELETE', 'org-a')).status, 204, 'segunda vez: igual 204');
  assert.deepEqual(await (await call('GET', 'org-a')).json(), { hasGaClientId: false });
});

test('sin sesión: 401; error de base: 500 sin detalles', async () => {
  assert.equal((await call('GET')).status, 401);
  assert.equal((await call('DELETE')).status, 401);
  failNext = true;
  try {
    assert.equal((await call('DELETE', 'org-a')).status, 500);
  } finally {
    failNext = false;
  }
});

test('servicios: GET pide solo un booleano; DELETE pone NULL por organización', async () => {
  const seen: Array<{ text: string; params: unknown[] }> = [];
  const q = (async <T>(text: string, params: unknown[] = []) => {
    seen.push({ text, params });
    return { rows: (text.startsWith('SELECT') ? [{ has: true }] : []) as unknown as T[], rowCount: 0 };
  }) as Parameters<typeof hasGaClientId>[1];
  assert.equal(await hasGaClientId('org-x', q), true);
  await clearGaClientId('org-x', q);
  assert.match(seen[0]!.text, /SELECT ga_client_id IS NOT NULL AS has/);
  assert.match(seen[1]!.text, /SET ga_client_id = NULL WHERE id = \$1/);
  assert.deepEqual(seen.map((s) => s.params), [['org-x'], ['org-x']]);
});

test('montaje: /analytics-id va con requireAuth + orgContext + Dueño/Admin (web-81b) y antes del control de suspensión', () => {
  const src = readFileSync(join(__dirname, 'organization.ts'), 'utf8');
  const mount = src.indexOf("router.use('/analytics-id', requireAuth, orgContext, requireRole('owner', 'admin'), createAnalyticsIdRouter());");
  const gate = src.indexOf('router.use(requireAuth, orgContext, requireActiveSubscription());');
  assert.ok(mount > 0 && gate > 0 && mount < gate);
});
