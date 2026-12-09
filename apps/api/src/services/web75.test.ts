/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-75: el cliente puede apagar el aviso de IA del widget web.
 * - Siempre: las funciones puras están en widget-config.test.ts.
 * - Con WEB75_DB_TEST=1: PUT /api/agents/:id guarda `show_ai_notice`; el servidor pone (y no acepta del
 *   cliente) `ai_notice_hidden_by/at`; GET /api/widget/:id/config entrega `show_ai_notice` sin esos dos.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';

const dbEnabled = process.env['WEB75_DB_TEST'] === '1';

test('web-75 con la base: guardar y config pública', { skip: !dbEnabled }, async () => {
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const { redis } = await import('../config/redis');
  const { widgetConfigCacheKey } = await import('./widget-config');
  const widgetRouter = (await import('../routes/widget')).default;
  const { errorHandler } = await import('../middleware/errorHandler');
  const express = (await import('express')).default;

  const fx = await startInboxFixture('iweb75');
  const app = express();
  app.use('/api/widget', widgetRouter);
  app.use(errorHandler);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/widget`;
  const keys: string[] = [];
  const stored = async (id: string) =>
    (await fx.query<{ web_config: Record<string, unknown> }>('SELECT web_config FROM agents WHERE id = $1', [id])).rows[0]!.web_config;
  const config = async (id: string) => (await (await fetch(`${base}/${id}/config`)).json()) as Record<string, unknown>;

  try {
    const org = await fx.makeOrg('pro');
    const admin = await fx.makeUser(org, 'Admin', 'admin');
    const agent = await fx.makeAgent(org, 'Widget');
    await fx.query(`UPDATE agents SET status = 'active', channels = '["web"]'::jsonb WHERE id = $1`, [agent]);
    keys.push(widgetConfigCacheKey(agent));

    // Agente existente sin la clave: el aviso sale
    assert.equal((await config(agent))['show_ai_notice'], true);

    // Apagar: el servidor guarda quién y cuándo; lo que mande el cliente se ignora
    const before = Date.now();
    const off = await fx.call(admin.token, 'PUT', `/agents/${agent}`, {
      webConfig: { show_ai_notice: false, ai_notice_hidden_by: '00000000-0000-4000-8000-000000000000', ai_notice_hidden_at: '2000-01-01T00:00:00.000Z' },
    });
    assert.equal(off.status, 200);
    let wc = await stored(agent);
    assert.equal(wc['show_ai_notice'], false);
    assert.equal(wc['ai_notice_hidden_by'], admin.id);
    assert.ok(Date.parse(String(wc['ai_notice_hidden_at'])) >= before - 1000, 'fecha del servidor');
    const cfg = await config(agent);
    assert.equal(cfg['show_ai_notice'], false);
    assert.equal('ai_notice_hidden_by' in cfg, false);
    assert.equal('ai_notice_hidden_at' in cfg, false);

    // Guardar otra cosa con el aviso apagado: se conservan
    const hiddenAt = wc['ai_notice_hidden_at'];
    await fx.call(admin.token, 'PUT', `/agents/${agent}`, { webConfig: { show_ai_notice: false, primary_color: '#000000' } });
    wc = await stored(agent);
    assert.equal(wc['ai_notice_hidden_by'], admin.id);
    assert.equal(wc['ai_notice_hidden_at'], hiddenAt);

    // Encender: se borran
    await fx.call(admin.token, 'PUT', `/agents/${agent}`, { webConfig: { show_ai_notice: true, ai_notice_hidden_by: admin.id } });
    wc = await stored(agent);
    assert.equal(wc['show_ai_notice'], true);
    assert.equal('ai_notice_hidden_by' in wc, false);
    assert.equal('ai_notice_hidden_at' in wc, false);
    assert.equal((await config(agent))['show_ai_notice'], true);
  } finally {
    if (keys.length) await redis.del(...keys);
    server.close();
    await fx.cleanup();
  }
});
