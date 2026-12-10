/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-50: permisos por rol en la API de agentes.
 * - Siempre: AGENT_ADMIN_ROLES.
 * - web-50b (con la base): volver a una versión publica vN+1 con `restored_from_version`, y el chat de
 *   prueba usa el modelo y los datos del formulario sin guardarlos (el modelo está simulado).
 * - Con AGENT_ROLES_DB_TEST=1: un miembro recibe 403 al editar, publicar, borrar, subir conocimiento y
 *   conectar un canal; 200 al leer y al reiniciar el chat de prueba. Un admin pasa. Nunca llama al modelo,
 *   a Meta ni a Telegram: las llamadas de admin que tocarían un servicio externo van con un cuerpo inválido.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_ADMIN_ROLES, isRoleAllowed } from './access-rules';

test('AGENT_ADMIN_ROLES: owner y admin, no member', () => {
  assert.ok(isRoleAllowed('owner', AGENT_ADMIN_ROLES));
  assert.ok(isRoleAllowed('admin', AGENT_ADMIN_ROLES));
  assert.ok(!isRoleAllowed('member', AGENT_ADMIN_ROLES));
  assert.ok(!isRoleAllowed(undefined, AGENT_ADMIN_ROLES));
});

const dbEnabled = process.env['AGENT_ROLES_DB_TEST'] === '1';

test('permisos por rol en /api/agents y los canales', { skip: !dbEnabled }, async () => {
  const { startInboxFixture, errorCode } = await import('./inbox-test-fixture');
  const fx = await startInboxFixture('iagroles');
  try {
    const org = await fx.makeOrg('pro');
    const admin = await fx.makeUser(org, 'Admin', 'admin');
    const member = await fx.makeUser(org, 'Miembro', 'member');
    const agent = await fx.makeAgent(org, 'Ventas');
    const other = await fx.makeAgent(org, 'Para borrar');
    const zero = '00000000-0000-4000-8000-000000000000';

    // ── Miembro: 403 en lo que cambia el agente ──
    const forbidden: Array<[string, string, unknown?]> = [
      ['PUT', `/agents/${agent}`, { name: 'Otro nombre' }],
      ['POST', `/agents/${agent}/publish`, {}],
      ['DELETE', `/agents/${other}`],
      ['POST', `/agents/${agent}/knowledge`, {}],
      ['POST', `/agents/${agent}/knowledge/web`, { url: 'https://example.com' }],
      ['DELETE', `/agents/${agent}/knowledge/${zero}`],
      ['POST', `/agents/${agent}/rollback/${zero}`, {}],
      ['POST', `/agents/${agent}/duplicate`, {}],
      ['POST', '/agents', { name: 'Nuevo' }],
      ['POST', '/agents/generate-prompt', { description: 'x' }],
      ['PATCH', `/agents/${agent}/config-values`, { values: {} }],
      ['POST', `/agents/${agent}/tools`, { type: 'custom_function', name: 'x' }],
      ['POST', '/telegram/connect', { agentId: agent, botToken: '1:abc' }],
      ['POST', '/telegram/disconnect', { agentId: agent }],
      // web-51: lo que usan las pestañas Herramientas y Canales
      ['PUT', `/agents/${agent}/tools/${zero}`, { isEnabled: false }],
      ['DELETE', `/agents/${agent}/tools/${zero}`],
      ['POST', `/agents/${agent}/tools/${zero}/test`, { params: {} }],
      ['POST', '/whatsapp/connect', { agentId: agent, phoneNumberId: '1', wabaId: '2' }],
      ['DELETE', `/whatsapp/disconnect/${agent}`],
      ['POST', '/whatsapp/templates/suggested', { agentId: agent }],
      // web-76: el resto de lo que la tabla de roles le niega al miembro (agentes, conocimiento,
      // herramientas, canales, plantillas y Entrenamiento)
      ['POST', `/agents/from-template/${zero}`, {}],
      ['PUT', `/agents/${agent}/pricing`, {}],
      ['PUT', `/agents/${agent}/config-overrides`, {}],
      ['POST', `/agents/${agent}/avatar`, {}],
      ['GET', `/agents/${agent}/delete-impact`],
      ['PATCH', `/agents/${agent}/inbox-pause`, { paused: true }],
      ['POST', `/agents/${agent}/knowledge/${zero}/reprocess`, {}],
      ['GET', `/agents/${agent}/knowledge/${zero}/text`],
      ['POST', `/agents/${agent}/tools/mcp/test-connection`, {}],
      ['POST', `/agents/${agent}/tools/mcp/tiendanube/connect-session`, {}],
      ['POST', `/agents/${agent}/tools/mcp/x/oauth/start`, {}],
      ['POST', `/agents/${agent}/tools/mcp/x/oauth/complete`, {}],
      ['POST', `/agents/${agent}/tools/${zero}/regenerate-webhook-secret`, {}],
      ['POST', `/agents/${agent}/tools/${zero}/test-email-notification`, {}],
      ['POST', '/whatsapp/embedded-signup', { agentId: agent }],
      ['POST', '/whatsapp/embedded-signup-complete', { agentId: agent }],
      ['POST', '/whatsapp/templates', {}],
      ['PATCH', `/whatsapp/templates/${zero}`, {}],
      ['DELETE', `/whatsapp/templates/${zero}`],
      ['POST', '/messenger/embedded-signup-complete', { agentId: agent }],
      ['DELETE', `/messenger/disconnect/${agent}`],
      ['POST', '/instagram/embedded-signup-complete', { agentId: agent }],
      ['DELETE', `/instagram/disconnect/${agent}`],
      ['POST', '/email/connect', { agentId: agent }],
      ['POST', '/email/disconnect', { agentId: agent }],
      ['PATCH', `/training/causes/${zero}`, {}],
      ['POST', `/training/causes/${zero}/publish`, {}],
      ['POST', `/training/causes/${zero}/unpublish`, {}],
      ['POST', `/training/causes/${zero}/dismiss`, {}],
      ['POST', `/training/causes/${zero}/restore`, {}],
    ];
    for (const [method, p, body] of forbidden) {
      const r = await fx.call(member.token, method, p, body);
      assert.equal(r.status, 403, `${method} ${p}`);
      assert.equal(errorCode(r), 'FORBIDDEN', `${method} ${p}`);
    }
    const still = await fx.query<{ name: string }>('SELECT name FROM agents WHERE id = $1', [agent]);
    assert.equal(still.rows[0]!.name, 'Ventas', 'el miembro no cambió nada');

    // ── Miembro: lee y usa el chat de prueba ──
    assert.equal((await fx.call(member.token, 'GET', `/agents/${agent}`)).status, 200);
    assert.equal((await fx.call(member.token, 'GET', '/agents')).status, 200);
    assert.equal((await fx.call(member.token, 'GET', `/agents/${agent}/versions`)).status, 200);
    assert.equal((await fx.call(member.token, 'GET', `/agents/${agent}/knowledge`)).status, 200);
    assert.equal((await fx.call(member.token, 'GET', `/agents/${agent}/tools`)).status, 200);
    assert.equal((await fx.call(member.token, 'GET', `/whatsapp/status/${agent}`)).status, 200, 'el miembro ve el estado del canal');
    assert.equal((await fx.call(member.token, 'POST', `/agents/${agent}/preview/reset`, {})).status, 200);
    // sin mensaje: la validación responde antes de llamar al modelo; lo que importa es que no es 403
    const preview = await fx.call(member.token, 'POST', `/agents/${agent}/preview`, {});
    assert.notEqual(preview.status, 403);

    // ── Admin: pasa ──
    // web-51b: guardar borra la caché de la configuración del widget de ese agente
    const { redis } = await import('../config/redis');
    const { widgetConfigCacheKey } = await import('./widget-config');
    await redis.set(widgetConfigCacheKey(agent), '{"stale":true}', 'EX', 300);
    await redis.set(widgetConfigCacheKey(other), '{"stale":true}', 'EX', 300);
    const put = await fx.call(admin.token, 'PUT', `/agents/${agent}`, { name: 'Ventas 2', webConfig: { show_powered_by: false } });
    assert.equal(put.status, 200);
    assert.equal(await redis.get(widgetConfigCacheKey(agent)), null, 'la caché del widget se borra al guardar');
    assert.equal(await redis.get(widgetConfigCacheKey(other)), '{"stale":true}', 'la de otro agente no se toca');
    await redis.del(widgetConfigCacheKey(other));
    const pub = await fx.call(admin.token, 'POST', `/agents/${agent}/publish`, {});
    assert.equal(pub.status, 200);
    assert.equal(pub.json['version'], 1);
    assert.equal((await fx.call(admin.token, 'DELETE', `/agents/${other}`)).status, 200);
    assert.notEqual((await fx.call(admin.token, 'DELETE', `/agents/${agent}/knowledge/${zero}`)).status, 403);
    // cuerpo inválido: no llega a Telegram, pero ya pasó el control de rol
    const tg = await fx.call(admin.token, 'POST', '/telegram/connect', { agentId: 'no-uuid' });
    assert.notEqual(tg.status, 403);

    // ── web-50b: volver a una versión publica una nueva; el chat de prueba usa el formulario ──
    // (mismo fixture: cada fixture cierra el pool de la base al terminar)
    const { previewDeps } = await import('../routes/agents');
    const realChat = previewDeps.chat;
    try {
    const org2 = await fx.makeOrg('starter');
    const admin2 = await fx.makeUser(org2, 'Admin', 'admin');
    const member2 = await fx.makeUser(org2, 'Miembro', 'member');
    const agent2 = await fx.makeAgent(org2, 'Ventas');

    // ── rollback = publicar de nuevo ──
    await fx.call(admin2.token, 'PUT', `/agents/${agent2}`, { systemPrompt: 'Primera' });
    assert.equal((await fx.call(admin2.token, 'POST', `/agents/${agent2}/publish`, {})).json['version'], 1);
    await fx.call(admin2.token, 'PUT', `/agents/${agent2}`, { systemPrompt: 'Segunda' });
    assert.equal((await fx.call(admin2.token, 'POST', `/agents/${agent2}/publish`, {})).json['version'], 2);
    const versions = (await fx.call(admin2.token, 'GET', `/agents/${agent2}/versions`)).json['versions'] as Array<{ id: string; version: number }>;
    const v1 = versions.find((v) => v.version === 1)!;
    assert.equal((await fx.call(member2.token, 'POST', `/agents/${agent2}/rollback/${v1.id}`, {})).status, 403);
    const rb = await fx.call(admin2.token, 'POST', `/agents/${agent2}/rollback/${v1.id}`, {});
    assert.equal(rb.status, 200);
    assert.equal(rb.json['version'], 3);
    assert.equal(rb.json['restoredFromVersion'], 1);
    const row = await fx.query<{ system_prompt: string; status: string }>('SELECT system_prompt, status FROM agents WHERE id = $1', [agent2]);
    assert.equal(row.rows[0]!.system_prompt, 'Primera');
    assert.equal(row.rows[0]!.status, 'active');
    const v3 = await fx.query<{ restored_from_version: number; system_prompt: string; published_by: string }>(
      'SELECT restored_from_version, system_prompt, published_by FROM agent_versions WHERE agent_id = $1 AND version = 3',
      [agent2]
    );
    assert.deepEqual(v3.rows[0], { restored_from_version: 1, system_prompt: 'Primera', published_by: admin2.id });

    // ── chat de prueba con los valores del formulario ──
    const calls: Array<{ model: string; temperature?: number; system?: string }> = [];
    previewDeps.chat = async (p) => {
      calls.push({ model: p.model, temperature: p.temperature, system: p.system });
      return { content: 'Hola', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }, finishReason: 'stop' };
    };
    const ok = await fx.call(member2.token, 'POST', `/agents/${agent2}/preview`, {
      message: 'hola',
      systemPrompt: 'Borrador',
      llmProvider: 'anthropic',
      llmModel: 'claude-haiku-4-5-20251001',
      temperature: 0.2,
      variables: [{ name: 'barrio', type: 'string', required: true, description: 'Barrio de entrega' }],
    });
    assert.equal(ok.status, 200);
    assert.equal(calls[0]!.model, 'claude-haiku-4-5-20251001');
    assert.equal(calls[0]!.temperature, 0.2);
    assert.match(calls[0]!.system ?? '', /barrio/);
    assert.equal((ok.json['metadata'] as { model?: string }).model, 'claude-haiku-4-5-20251001');
    // fuera del plan Starter: 400, sin llamar al modelo
    const n = calls.length;
    const bad = await fx.call(member2.token, 'POST', `/agents/${agent2}/preview`, { message: 'hola', llmModel: 'gpt-4o' });
    assert.equal(bad.status, 400);
    assert.equal(errorCode(bad), 'MODEL_NOT_ALLOWED');
    assert.equal((await fx.call(member2.token, 'POST', `/agents/${agent2}/preview`, { message: 'hola', temperature: 5 })).status, 400);
    assert.equal(calls.length, n);
    // no guarda nada
    const after = await fx.query<{ llm_model: string; variables: unknown[]; temperature: string }>(
      'SELECT llm_model, variables, temperature FROM agents WHERE id = $1',
      [agent2]
    );
    assert.equal(after.rows[0]!.llm_model, 'gpt-4o-mini');
    assert.deepEqual(after.rows[0]!.variables, []);
    // y guardar un modelo fuera del plan tampoco se puede
    const put = await fx.call(admin2.token, 'PUT', `/agents/${agent2}`, { llmModel: 'gpt-4o' });
    assert.equal(put.status, 400);
    await fx.call(admin2.token, 'POST', `/agents/${agent2}/preview/reset`, {});
    await fx.call(member2.token, 'POST', `/agents/${agent2}/preview/reset`, {});
    } finally {
      previewDeps.chat = realChat;
    }
  } finally {
    await fx.cleanup();
  }
});
