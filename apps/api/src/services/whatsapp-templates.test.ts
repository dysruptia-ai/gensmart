/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-48: plantillas de WhatsApp y estado de entrega.
 * - Siempre: validateTemplateDraft, whatsappErrorKind, channelAuthErrorCode con WhatsAppSendError, el modo
 *   falso, los payloads de envío y de creación, y la compatibilidad de las plantillas.
 * - Con WA_TEMPLATES_DB_TEST=1: sincronización, crear, enviar, la ventana de /:id/message y los webhooks.
 * Nunca se llama a Meta: `fetch` hacia graph.facebook.com está reemplazado.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractTemplateBody,
  fillTemplate,
  isWhatsAppWindowOpen,
  templateSupport,
  validateTemplateDraft,
  whatsappErrorKind,
  type TemplateDraft,
} from '@gensmart/shared';
import { WhatsAppSendError, buildTemplatePayload, isWhatsAppFakeSend, sendTextMessage } from './whatsapp.service';
import { channelAuthErrorCode } from './channel-health.service';
import { buildCreatePayload } from './whatsapp-templates.service';

const valid: TemplateDraft = {
  name: 'seguimiento_cotizacion',
  language: 'es',
  category: 'UTILITY',
  body: 'Hola {{nombre}}, soy {{agente}}. ¿Pudiste revisar la cotización?',
  footer: 'GenSmart',
  examples: { nombre: 'Ana', agente: 'Camila' },
};

const codes = (draft: Partial<TemplateDraft>): string[] => {
  const r = validateTemplateDraft({ ...valid, ...draft });
  return r.ok ? [] : r.errors.map((e) => e.code);
};

test('validateTemplateDraft: un cuerpo válido y cada código de error', () => {
  assert.deepEqual(validateTemplateDraft(valid), { ok: true });
  assert.deepEqual(codes({ body: 'Gracias por tu compra.', examples: {} }), []);
  assert.ok(codes({ name: 'Seguimiento Cotización' }).includes('name_format'));
  assert.ok(codes({ name: '' }).includes('name_format'));
  assert.ok(codes({ category: 'AUTHENTICATION' }).includes('category'));
  assert.ok(codes({ language: 'xx_YY' }).includes('language'));
  assert.ok(codes({ body: '   ' }).includes('body_length'));
  assert.ok(codes({ body: `Hola ${'a'.repeat(1020)}`, examples: {} }).includes('body_length'));
  assert.ok(codes({ body: 'Hola\t{{nombre}}, gracias.' }).includes('body_whitespace'));
  assert.ok(codes({ body: 'Hola      {{nombre}}, gracias.' }).includes('body_whitespace'));
  assert.ok(codes({ body: 'Hola {{Nombre}}, gracias.', examples: { Nombre: 'Ana' } }).includes('param_name'));
  assert.ok(codes({ body: 'Hola {{1}}, gracias.', examples: { '1': 'Ana' } }).includes('param_name'));
  assert.ok(codes({ body: 'Hola {{nombre completo}}, gracias.' }).includes('param_name'));
  assert.ok(codes({ body: 'Hola {{nombre}} y {{nombre}}, gracias.' }).includes('duplicate_param'));
  assert.ok(codes({ body: '{{nombre}}, tu pedido llegó.' }).includes('dangling_param'));
  assert.ok(codes({ body: 'Tu pedido llegó, {{nombre}}' }).includes('dangling_param'));
  assert.ok(codes({ body: 'Hola {{nombre}} {{agente}} aquí.' }).includes('adjacent_params'));
  assert.ok(codes({ body: 'Hola {{nombre}}, {{agente}} aquí.' }).includes('adjacent_params'));
  assert.ok(codes({ examples: { nombre: 'Ana', agente: '  ' } }).includes('missing_example'));
  assert.ok(codes({ examples: { nombre: 'Ana' } }).includes('missing_example'));
  assert.ok(codes({ footer: 'x'.repeat(61) }).includes('footer_length'));
  assert.ok(codes({ footer: 'Hola {{nombre}}' }).includes('footer_param'));
});

test('whatsappErrorKind: cada código conocido y el resto', () => {
  assert.equal(whatsappErrorKind(131047), 'window');
  assert.equal(whatsappErrorKind(131026), 'undeliverable');
  assert.equal(whatsappErrorKind(131042), 'payment');
  assert.equal(whatsappErrorKind(131049), 'marketing_limit');
  assert.equal(whatsappErrorKind(131050), 'marketing_limit');
  assert.equal(whatsappErrorKind(131066), 'marketing_limit', 'el código que reemplaza al 131049');
  for (const c of [131051, 131052, 131053]) assert.equal(whatsappErrorKind(c), 'unsupported');
  assert.equal(whatsappErrorKind(190), 'disconnected');
  for (const c of [130429, 131016, 131000, 1, 2]) assert.equal(whatsappErrorKind(c), 'temporary');
  assert.equal(whatsappErrorKind(132000), 'other');
  assert.equal(whatsappErrorKind(null), 'other');
});

test('channelAuthErrorCode lee el código de WhatsAppSendError', () => {
  const e190 = new WhatsAppSendError('WhatsApp API error', 401, { error: { code: 190, type: 'OAuthException', message: 'Session has expired' } });
  assert.equal(e190.code, 190);
  assert.equal(channelAuthErrorCode('whatsapp', e190), '190');
  const window = new WhatsAppSendError('WhatsApp API error', 400, { error: { code: 131047, message: 'Re-engagement message' } });
  assert.equal(channelAuthErrorCode('whatsapp', window), null);
  // El texto conserva el JSON de Meta (respaldo para lo que todavía lanza Error)
  assert.match(e190.message, /"code":190/);
});

test('modo falso: wamid falso en desarrollo, ignorado con NODE_ENV=production', async () => {
  const prevFake = process.env['WHATSAPP_FAKE_SEND'];
  const prevEnv = process.env['NODE_ENV'];
  const realFetch = globalThis.fetch;
  let called = 0;
  globalThis.fetch = (async () => {
    called++;
    return new Response(JSON.stringify({ messages: [{ id: 'wamid.REAL' }] }), { status: 200 });
  }) as typeof fetch;
  try {
    process.env['WHATSAPP_FAKE_SEND'] = 'true';
    process.env['NODE_ENV'] = 'development';
    assert.equal(isWhatsAppFakeSend(), true);
    const fake = await sendTextMessage('pn', 'tok', '573001112233', 'hola');
    assert.match(fake.messageId ?? '', /^wamid\.FAKE\.[0-9a-f-]{36}$/);
    assert.equal(called, 0);

    process.env['NODE_ENV'] = 'production';
    assert.equal(isWhatsAppFakeSend(), false);
    const real = await sendTextMessage('pn', 'tok', '573001112233', 'hola');
    assert.equal(real.messageId, 'wamid.REAL');
    assert.equal(called, 1);
  } finally {
    globalThis.fetch = realFetch;
    if (prevFake === undefined) delete process.env['WHATSAPP_FAKE_SEND'];
    else process.env['WHATSAPP_FAKE_SEND'] = prevFake;
    if (prevEnv === undefined) delete process.env['NODE_ENV'];
    else process.env['NODE_ENV'] = prevEnv;
  }
});

test('payload de envío: NAMED con parameter_name, POSITIONAL en orden', () => {
  assert.deepEqual(
    buildTemplatePayload('573001112233', {
      name: 'seguimiento_cotizacion',
      language: 'es',
      parameterFormat: 'NAMED',
      params: [
        { name: 'nombre', value: 'Ana' },
        { name: 'agente', value: 'Camila' },
      ],
    }),
    {
      messaging_product: 'whatsapp',
      to: '+573001112233',
      type: 'template',
      template: {
        name: 'seguimiento_cotizacion',
        language: { code: 'es' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', parameter_name: 'nombre', text: 'Ana' },
              { type: 'text', parameter_name: 'agente', text: 'Camila' },
            ],
          },
        ],
      },
    }
  );
  const positional = buildTemplatePayload('+15550001111', {
    name: 'order_update',
    language: 'en_US',
    parameterFormat: 'POSITIONAL',
    params: [
      { name: '1', value: 'Ana' },
      { name: '2', value: '#123' },
    ],
  });
  assert.deepEqual((positional['template'] as { components: unknown }).components, [
    { type: 'body', parameters: [{ type: 'text', text: 'Ana' }, { type: 'text', text: '#123' }] },
  ]);
});

test('payload de creación con variables con nombre', () => {
  assert.deepEqual(buildCreatePayload(valid), {
    name: 'seguimiento_cotizacion',
    language: 'es',
    category: 'UTILITY',
    parameter_format: 'named',
    components: [
      {
        type: 'BODY',
        text: valid.body,
        example: {
          body_text_named_params: [
            { param_name: 'nombre', example: 'Ana' },
            { param_name: 'agente', example: 'Camila' },
          ],
        },
      },
      { type: 'FOOTER', text: 'GenSmart' },
    ],
  });
});

test('compatibilidad: solo el cuerpo lleva variables', () => {
  const body = { type: 'BODY', text: 'Hola {{1}}' };
  assert.deepEqual(templateSupport([body]), { supported: true, unsupportedReason: null });
  assert.equal(templateSupport([{ type: 'HEADER', format: 'TEXT', text: 'Hola' }, body, { type: 'FOOTER', text: 'x' }]).supported, true);
  assert.equal(
    templateSupport([body, { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY' }, { type: 'URL', url: 'https://a.co' }, { type: 'PHONE_NUMBER' }] }]).supported,
    true
  );
  assert.equal(templateSupport([{ type: 'HEADER', format: 'IMAGE' }, body]).unsupportedReason, 'media_header');
  assert.equal(templateSupport([{ type: 'HEADER', format: 'TEXT', text: 'Hola {{1}}' }, body]).unsupportedReason, 'header_param');
  assert.equal(templateSupport([body, { type: 'BUTTONS', buttons: [{ type: 'URL', url: 'https://a.co/{{1}}' }] }]).unsupportedReason, 'button_param');
  assert.equal(templateSupport([body, { type: 'CAROUSEL', cards: [] }]).unsupportedReason, 'carousel');
  assert.equal(templateSupport([body, { type: 'BUTTONS', buttons: [{ type: 'FLOW' }] }]).unsupportedReason, 'other');

  const named = extractTemplateBody(
    [{ type: 'BODY', text: 'Hola {{nombre}}, {{fecha}}.', example: { body_text_named_params: [{ param_name: 'nombre', example: 'Ana' }] } }],
    'NAMED'
  );
  assert.deepEqual(named.params, [
    { name: 'nombre', example: 'Ana' },
    { name: 'fecha', example: '' },
  ]);
  const pos = extractTemplateBody([{ type: 'BODY', text: 'Hi {{1}}, order {{2}}', example: { body_text: [['Ana', '#1']] } }], 'POSITIONAL');
  assert.deepEqual(pos.params, [
    { name: '1', example: 'Ana' },
    { name: '2', example: '#1' },
  ]);
  assert.equal(fillTemplate('Hola {{nombre}}, {{fecha}}', { nombre: 'Ana' }), 'Hola Ana, {{fecha}}');
});

test('ventana de 24 h en el límite exacto', () => {
  const at = Date.UTC(2026, 10, 1, 12, 0, 0);
  assert.equal(isWhatsAppWindowOpen(new Date(at).toISOString(), at + 24 * 3600_000 - 1), true);
  assert.equal(isWhatsAppWindowOpen(new Date(at).toISOString(), at + 24 * 3600_000), false);
  assert.equal(isWhatsAppWindowOpen(null, at), false);
});

// ── Con la base ──────────────────────────────────────────────────────────────

const dbEnabled = process.env['WA_TEMPLATES_DB_TEST'] === '1';

interface MetaCall {
  url: string;
  method: string;
  body: unknown;
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

test('plantillas y entregas con la base', { skip: !dbEnabled }, async () => {
  delete process.env['WHATSAPP_FAKE_SEND'];
  const realFetch = globalThis.fetch;
  const metaCalls: MetaCall[] = [];
  let meta: (url: string, method: string, body: unknown) => Response | Promise<Response> = () => json({ error: { message: 'no handler' } }, 500);
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://graph.facebook.com/')) {
      const method = init?.method ?? 'GET';
      const body = init?.body ? (JSON.parse(String(init.body)) as unknown) : undefined;
      metaCalls.push({ url, method, body });
      return meta(url, method, body);
    }
    return realFetch(input, init);
  }) as typeof fetch;

  const { startInboxFixture, errorCode } = await import('./inbox-test-fixture');
  const { encrypt } = await import('../config/encryption');
  const { redis } = await import('../config/redis');
  const { syncTemplates } = await import('./whatsapp-templates.service');
  const { recordSendOutcome } = await import('./whatsapp-delivery.service');
  const { dispatchWhatsAppWebhook } = await import('../routes/whatsapp');
  const fx = await startInboxFixture('iwatpl');
  const spy = await fx.spyEmits();
  try {
    const org = await fx.makeOrg('pro');
    const owner = await fx.makeUser(org, 'Camila', 'owner');
    const ana = await fx.makeUser(org, 'Ana', 'member');
    const agent = await fx.makeAgent(org, 'Ventas WA');
    const suffix = Math.random().toString(36).slice(2, 10);
    const waba = `waba-${suffix}`;
    const pn = `pn-${suffix}`;
    await fx.query(
      `UPDATE agents SET channels = '["whatsapp"]'::jsonb,
         whatsapp_config = jsonb_build_object('connected', true, 'phone_number_id', $2::text, 'waba_id', $3::text, 'access_token_encrypted', $4::text)
       WHERE id = $1`,
      [agent, pn, waba, encrypt('token-de-prueba')]
    );
    const otherOrg = await fx.makeOrg('pro');
    const otherAgent = await fx.makeAgent(otherOrg, 'Otra');
    await fx.query(
      `UPDATE agents SET whatsapp_config = jsonb_build_object('connected', true, 'phone_number_id', $2::text, 'waba_id', $3::text) WHERE id = $1`,
      [otherAgent, `pn-other-${suffix}`, `waba-other-${suffix}`]
    );

    /** Conversación de WhatsApp tomada por `taker`, con el último mensaje del cliente hace `hoursAgo`. */
    const waConversation = async (taker: string | null, hoursAgo: number): Promise<string> => {
      const id = await fx.makeConversation(org, agent, { takenBy: taker ?? undefined, status: taker ? 'human_takeover' : 'active' });
      await fx.query(`UPDATE conversations SET channel = 'whatsapp' WHERE id = $1`, [id]);
      await fx.query(`UPDATE contacts SET phone = '573001112233' WHERE id = (SELECT contact_id FROM conversations WHERE id = $1)`, [id]);
      await fx.query(`UPDATE messages SET created_at = NOW() - make_interval(hours => $2) WHERE conversation_id = $1`, [id, hoursAgo]);
      return id;
    };

    // ── sincronizar: paginación, upsert, DELETED y compatibilidad ──
    await fx.query(
      `INSERT INTO whatsapp_templates (organization_id, waba_id, meta_template_id, name, language, status, source)
       VALUES ($1, $2, 'gone-1', 'vieja', 'es', 'APPROVED', 'meta')`,
      [org, waba]
    );
    const page1 = [
      {
        id: 'mt-seg',
        name: 'seguimiento_cotizacion',
        language: 'es',
        status: 'APPROVED',
        category: 'UTILITY',
        parameter_format: 'NAMED',
        components: [
          {
            type: 'BODY',
            text: 'Hola {{nombre}}, soy {{agente}}.',
            example: { body_text_named_params: [{ param_name: 'nombre', example: 'Ana' }, { param_name: 'agente', example: 'Camila' }] },
          },
        ],
      },
      {
        id: 'mt-img',
        name: 'promo_imagen',
        language: 'es',
        status: 'APPROVED',
        category: 'MARKETING',
        parameter_format: 'POSITIONAL',
        components: [{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'Oferta para {{1}}', example: { body_text: [['Ana']] } }],
      },
    ];
    const page2 = [
      {
        id: 'mt-pos',
        name: 'order_update',
        language: 'en_US',
        status: 'APPROVED',
        category: 'UTILITY',
        parameter_format: 'POSITIONAL',
        components: [{ type: 'BODY', text: 'Hi {{1}}, your order {{2}} shipped.', example: { body_text: [['Ana', '#12']] } }],
      },
      { id: 'mt-pend', name: 'pendiente', language: 'es', status: 'PENDING', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hola' }] },
    ];
    meta = (url) => {
      if (url.includes('/message_templates') && url.includes('after=p2')) return json({ data: page2 });
      if (url.includes('/message_templates')) return json({ data: page1, paging: { next: `https://graph.facebook.com/v22.0/${waba}/message_templates?after=p2` } });
      return json({ error: { message: 'unexpected' } }, 500);
    };
    await redis.del(`wa:tpl:refresh:${waba}`);
    const listed = await fx.call(owner.token, 'GET', `/whatsapp/templates?agentId=${agent}&refresh=1`);
    assert.equal(listed.status, 200);
    assert.equal(listed.json['stale'], false);
    assert.ok(metaCalls.some((c) => c.url.includes(`/${waba}/message_templates?fields=`) && c.url.includes('limit=100')));
    assert.ok(metaCalls.some((c) => c.url.includes('after=p2')), 'sigue paging.next');
    const templates = listed.json['templates'] as Array<{ id: string; name: string; status: string; supported: boolean; unsupportedReason: string | null; params: unknown }>;
    const byName = new Map(templates.map((t) => [t.name, t]));
    assert.equal(byName.has('vieja'), false, 'la que ya no está queda DELETED');
    assert.equal(byName.get('seguimiento_cotizacion')?.supported, true);
    assert.deepEqual(byName.get('seguimiento_cotizacion')?.params, [
      { name: 'nombre', example: 'Ana' },
      { name: 'agente', example: 'Camila' },
    ]);
    assert.equal(byName.get('promo_imagen')?.unsupportedReason, 'media_header');
    assert.equal(byName.get('pendiente')?.status, 'PENDING');
    const gone = await fx.query<{ status: string }>(`SELECT status FROM whatsapp_templates WHERE waba_id = $1 AND name = 'vieja'`, [waba]);
    assert.equal(gone.rows[0]!.status, 'DELETED');
    // upsert: una segunda sincronización no duplica y aplica el cambio de estado
    page2[1]!.status = 'APPROVED';
    await syncTemplates(org, agent);
    const count = await fx.query<{ n: string; st: string }>(
      `SELECT COUNT(*) AS n, MAX(status) FILTER (WHERE name = 'pendiente') AS st FROM whatsapp_templates WHERE waba_id = $1`,
      [waba]
    );
    assert.equal(count.rows[0]!.n, '5');
    assert.equal(count.rows[0]!.st, 'APPROVED');
    const ids = new Map(
      (await fx.query<{ id: string; name: string }>(`SELECT id, name FROM whatsapp_templates WHERE waba_id = $1`, [waba])).rows.map((r) => [r.name, r.id])
    );

    // permiso: el token sin whatsapp_business_management
    meta = () => json({ error: { code: 200, message: 'Permissions error' } }, 403);
    await redis.del(`wa:tpl:refresh:${waba}`);
    const denied = await fx.call(owner.token, 'GET', `/whatsapp/templates?agentId=${agent}&refresh=1`);
    assert.equal(denied.status, 403);
    assert.equal(errorCode(denied), 'TEMPLATES_PERMISSION');
    // el agente de otra organización no sirve
    assert.equal((await fx.call(owner.token, 'GET', `/whatsapp/templates?agentId=${otherAgent}`)).status, 404);

    // ── crear: payload exacto, roles, error de Meta ──
    metaCalls.length = 0;
    meta = (_url, method) => (method === 'POST' ? json({ id: 'mt-new', status: 'PENDING', category: 'UTILITY' }) : json({}));
    const draft = { agentId: agent, ...valid, name: `nueva_${suffix}` };
    assert.equal((await fx.call(ana.token, 'POST', '/whatsapp/templates', draft)).status, 403);
    const bad = await fx.call(owner.token, 'POST', '/whatsapp/templates', { ...draft, body: '{{nombre}} hola' });
    assert.equal(bad.status, 400);
    assert.equal(errorCode(bad), 'TEMPLATE_INVALID');
    assert.equal(metaCalls.length, 0, 'lo inválido no llega a Meta');
    const created = await fx.call(owner.token, 'POST', '/whatsapp/templates', draft);
    assert.equal(created.status, 201);
    assert.equal(metaCalls[0]!.url, `https://graph.facebook.com/v22.0/${waba}/message_templates`);
    assert.deepEqual(metaCalls[0]!.body, buildCreatePayload({ ...valid, name: `nueva_${suffix}` }));
    const createdRow = await fx.query<{ status: string; source: string; created_by: string; meta_template_id: string }>(
      `SELECT status, source, created_by, meta_template_id FROM whatsapp_templates WHERE waba_id = $1 AND name = $2`,
      [waba, `nueva_${suffix}`]
    );
    assert.deepEqual(createdRow.rows[0], { status: 'PENDING', source: 'gensmart', created_by: owner.id, meta_template_id: 'mt-new' });
    meta = () => json({ error: { code: 100, message: 'Invalid parameter', error_user_msg: 'El nombre ya existe en este idioma' } }, 400);
    const rejected = await fx.call(owner.token, 'POST', '/whatsapp/templates', { ...draft, name: `otra_${suffix}` });
    assert.equal(rejected.status, 422);
    assert.equal((rejected.json['error'] as { message: string }).message, 'El nombre ya existe en este idioma');

    // ── /:id/message con la ventana cerrada: 409 y no guarda ──
    const closedConv = await waConversation(owner.id, 48);
    const before = await fx.query<{ n: string }>('SELECT COUNT(*) AS n FROM messages WHERE conversation_id = $1', [closedConv]);
    const blocked = await fx.call(owner.token, 'POST', `/conversations/${closedConv}/message`, { content: 'hola' });
    assert.equal(blocked.status, 409);
    assert.equal(errorCode(blocked), 'WHATSAPP_WINDOW_CLOSED');
    const after = await fx.query<{ n: string }>('SELECT COUNT(*) AS n FROM messages WHERE conversation_id = $1', [closedConv]);
    assert.equal(after.rows[0]!.n, before.rows[0]!.n);

    // ── enviar una plantilla ──
    let wamidSeq = 0;
    metaCalls.length = 0;
    meta = (url, method) =>
      url.endsWith(`/${pn}/messages`) && method === 'POST' ? json({ messages: [{ id: `wamid.T${++wamidSeq}.${suffix}` }] }) : json({ error: { message: 'x' } }, 500);
    const segId = ids.get('seguimiento_cotizacion')!;
    const send = (token: string, conv: string, templateId: string, params: Record<string, string>) =>
      fx.call(token, 'POST', `/conversations/${conv}/template`, { templateId, params });

    const activeConv = await waConversation(null, 48);
    assert.equal(errorCode(await send(owner.token, activeConv, segId, { nombre: 'Ana', agente: 'Camila' })), 'NOT_IN_TAKEOVER');
    const anaConv = await waConversation(ana.id, 48);
    assert.equal((await send(owner.token, anaConv, segId, { nombre: 'Ana', agente: 'Camila' })).status, 403);
    const webConv = await fx.makeConversation(org, agent, { takenBy: owner.id, status: 'human_takeover' });
    assert.equal(errorCode(await send(owner.token, webConv, segId, { nombre: 'Ana', agente: 'Camila' })), 'NOT_WHATSAPP');
    await fx.query(`UPDATE whatsapp_templates SET status = 'PAUSED' WHERE name = 'pendiente' AND waba_id = $1`, [waba]);
    const paused = await send(owner.token, closedConv, ids.get('pendiente')!, {});
    assert.equal(paused.status, 409);
    assert.equal(errorCode(paused), 'TEMPLATE_NOT_APPROVED');
    assert.equal(errorCode(await send(owner.token, closedConv, ids.get('promo_imagen')!, { '1': 'Ana' })), 'TEMPLATE_UNSUPPORTED');
    const empty = await send(owner.token, closedConv, segId, { nombre: 'Ana', agente: ' ' });
    assert.equal(errorCode(empty), 'TEMPLATE_PARAMS');
    assert.equal((empty.json['error'] as { details: { reason: string } }).details.reason, 'param_empty');
    const newline = await send(owner.token, closedConv, segId, { nombre: 'Ana\nMaría', agente: 'Camila' });
    assert.equal((newline.json['error'] as { details: { reason: string } }).details.reason, 'param_newline');
    const extra = await send(owner.token, closedConv, segId, { nombre: 'Ana', agente: 'Camila', fecha: 'hoy' });
    assert.equal((extra.json['error'] as { details: { reason: string } }).details.reason, 'param_unknown');
    assert.equal(metaCalls.length, 0, 'nada llegó a Meta todavía');

    spy.reset();
    const ok = await send(owner.token, closedConv, segId, { nombre: 'Ana', agente: 'Camila' });
    assert.equal(ok.status, 201);
    const sentMsg = ok.json['message'] as { id: string; content: string; deliveryStatus: string; metadata: { template: { name: string } } };
    assert.equal(sentMsg.content, 'Hola Ana, soy Camila.');
    assert.equal(sentMsg.deliveryStatus, 'sent');
    assert.equal(sentMsg.metadata.template.name, 'seguimiento_cotizacion');
    assert.deepEqual(metaCalls[0]!.body, {
      messaging_product: 'whatsapp',
      to: '+573001112233',
      type: 'template',
      template: {
        name: 'seguimiento_cotizacion',
        language: { code: 'es' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', parameter_name: 'nombre', text: 'Ana' },
              { type: 'text', parameter_name: 'agente', text: 'Camila' },
            ],
          },
        ],
      },
    });
    const savedRow = await fx.query<{ external_id: string; delivery_status: string }>(
      'SELECT external_id, delivery_status FROM messages WHERE id = $1',
      [sentMsg.id]
    );
    assert.deepEqual(savedRow.rows[0], { external_id: `wamid.T1.${suffix}`, delivery_status: 'sent' });
    assert.ok(spy.emits.some((e) => e.event === 'message:new' && e.rooms.includes(`conv:${closedConv}`)));

    const posConv = await waConversation(owner.id, 30);
    metaCalls.length = 0;
    assert.equal((await send(owner.token, posConv, ids.get('order_update')!, { '1': 'Ana', '2': '#12' })).status, 201);
    assert.deepEqual((metaCalls[0]!.body as { template: { components: unknown } }).template.components, [
      { type: 'body', parameters: [{ type: 'text', text: 'Ana' }, { type: 'text', text: '#12' }] },
    ]);

    // límite: 3 en 24 h mientras el cliente no responde
    assert.equal((await send(owner.token, closedConv, segId, { nombre: 'Ana', agente: 'Camila' })).status, 201);
    assert.equal((await send(owner.token, closedConv, segId, { nombre: 'Ana', agente: 'Camila' })).status, 201);
    const limited = await send(owner.token, closedConv, segId, { nombre: 'Ana', agente: 'Camila' });
    assert.equal(limited.status, 429);
    assert.equal(errorCode(limited), 'TEMPLATE_LIMIT');

    // ── webhook de estados ──
    const firstWamid = `wamid.T1.${suffix}`;
    const statusHook = (phone: string, statuses: unknown[]) =>
      dispatchWhatsAppWebhook({ entry: [{ id: waba, changes: [{ field: 'messages', value: { metadata: { phone_number_id: phone }, statuses } }] }] });
    const statusOf = async (id: string) =>
      (await fx.query<{ delivery_status: string; delivery_error: { kind: string; code: number } | null }>(
        'SELECT delivery_status, delivery_error FROM messages WHERE id = $1',
        [id]
      )).rows[0]!;

    spy.reset();
    await statusHook(`pn-other-${suffix}`, [{ id: firstWamid, status: 'delivered' }]);
    assert.equal((await statusOf(sentMsg.id)).delivery_status, 'sent', 'otra organización: se ignora');
    await statusHook(pn, [{ id: firstWamid, status: 'delivered' }]);
    assert.equal((await statusOf(sentMsg.id)).delivery_status, 'delivered');
    assert.equal(spy.emits.filter((e) => e.event === 'message:status').length, 1);
    await statusHook(pn, [{ id: firstWamid, status: 'sent' }]);
    await statusHook(pn, [{ id: firstWamid, status: 'failed', errors: [{ code: 131047, title: 'Re-engagement message' }] }]);
    assert.equal((await statusOf(sentMsg.id)).delivery_status, 'delivered', 'no retrocede y failed no pisa delivered');
    await statusHook(pn, [{ id: firstWamid, status: 'read' }]);
    assert.equal((await statusOf(sentMsg.id)).delivery_status, 'read');
    assert.equal(spy.emits.filter((e) => e.event === 'message:status').length, 1, 'solo el primer delivered/read emite');

    // failed de un mensaje de una persona: notificación solo para quien lo envió
    const humanMsg = (
      await fx.query<{ id: string }>(
        `INSERT INTO messages (conversation_id, role, content, metadata) VALUES ($1, 'human', 'hola', $2) RETURNING id`,
        [posConv, JSON.stringify({ sentBy: { id: owner.id, name: 'Camila' } })]
      )
    ).rows[0]!.id;
    await recordSendOutcome(humanMsg, { ok: true, externalId: `wamid.H.${suffix}` });
    spy.reset();
    await statusHook(pn, [{ id: `wamid.H.${suffix}`, status: 'failed', errors: [{ code: 131047, title: 'Re-engagement message' }] }]);
    const failed = await statusOf(humanMsg);
    assert.equal(failed.delivery_status, 'failed');
    assert.equal(failed.delivery_error?.kind, 'window');
    assert.equal(failed.delivery_error?.code, 131047);
    const statusEmit = spy.emits.find((e) => e.event === 'message:status');
    assert.ok(statusEmit);
    assert.ok(statusEmit.rooms.includes(`org:${org}`) && statusEmit.rooms.includes(`conv:${posConv}`));
    const undelivered = await fx.query<{ user_id: string; data: { kind: string } }>(
      `SELECT user_id, data FROM notifications WHERE organization_id = $1 AND type = 'message_undelivered'`,
      [org]
    );
    assert.deepEqual(undelivered.rows.map((r) => r.user_id), [owner.id]);
    assert.equal(undelivered.rows[0]!.data.kind, 'window');

    // del agente: sin notificación
    const agentMsg = (
      await fx.query<{ id: string }>(`INSERT INTO messages (conversation_id, role, content) VALUES ($1, 'assistant', 'hola') RETURNING id`, [posConv])
    ).rows[0]!.id;
    await recordSendOutcome(agentMsg, { ok: true, externalId: `wamid.A.${suffix}` });
    await statusHook(pn, [{ id: `wamid.A.${suffix}`, status: 'failed', errors: [{ code: 131026 }] }]);
    assert.equal((await statusOf(agentMsg)).delivery_error?.kind, 'undeliverable');
    const afterAgent = await fx.query<{ n: string }>(`SELECT COUNT(*) AS n FROM notifications WHERE organization_id = $1 AND type = 'message_undelivered'`, [org]);
    assert.equal(afterAgent.rows[0]!.n, '1');

    // el estado llega antes que el external_id: espera en Redis y se aplica al guardarlo
    const early = `wamid.EARLY.${suffix}`;
    await statusHook(pn, [{ id: early, status: 'delivered' }]);
    assert.ok(await redis.get(`wa:status:${early}`));
    const lateMsg = (
      await fx.query<{ id: string }>(`INSERT INTO messages (conversation_id, role, content) VALUES ($1, 'assistant', 'tarde') RETURNING id`, [posConv])
    ).rows[0]!.id;
    const state = await recordSendOutcome(lateMsg, { ok: true, externalId: early });
    assert.equal(state.deliveryStatus, 'delivered');
    assert.equal((await statusOf(lateMsg)).delivery_status, 'delivered');
    assert.equal(await redis.get(`wa:status:${early}`), null);

    // ── webhook de plantillas ──
    const newId = (await fx.query<{ id: string }>(`SELECT id FROM whatsapp_templates WHERE meta_template_id = 'mt-new'`)).rows[0]!.id;
    const templateHook = (value: Record<string, unknown>, wabaId = waba) =>
      dispatchWhatsAppWebhook({ entry: [{ id: wabaId, changes: [{ field: 'message_template_status_update', value }] }] });
    await templateHook({ event: 'APPROVED', message_template_id: 'mt-new', message_template_name: `nueva_${suffix}`, reason: 'NONE' }, `waba-other-${suffix}`);
    assert.equal((await fx.query<{ status: string }>('SELECT status FROM whatsapp_templates WHERE id = $1', [newId])).rows[0]!.status, 'PENDING', 'otro WABA: no cambia');
    await templateHook({ event: 'APPROVED', message_template_id: 'mt-new', message_template_name: `nueva_${suffix}`, reason: 'NONE' });
    assert.equal((await fx.query<{ status: string }>('SELECT status FROM whatsapp_templates WHERE id = $1', [newId])).rows[0]!.status, 'APPROVED');
    await templateHook({
      event: 'REJECTED',
      message_template_id: 'mt-new',
      reason: 'INVALID_FORMAT',
      rejection_info: { reason: 'La variable está al final del texto', recommendation: 'Agrega texto después' },
      message_template_category: 'MARKETING',
    });
    const rej = await fx.query<{ status: string; rejected_reason: string; category: string }>(
      'SELECT status, rejected_reason, category FROM whatsapp_templates WHERE id = $1',
      [newId]
    );
    assert.equal(rej.rows[0]!.status, 'REJECTED');
    assert.equal(rej.rows[0]!.category, 'MARKETING');
    assert.match(rej.rows[0]!.rejected_reason, /INVALID_FORMAT/);
    assert.match(rej.rows[0]!.rejected_reason, /al final del texto/);
    const tplNotes = await fx.query<{ user_id: string; title: string }>(
      `SELECT user_id, title FROM notifications WHERE organization_id = $1 AND type = 'template_status' ORDER BY created_at`,
      [org]
    );
    assert.equal(tplNotes.rows.length, 2);
    assert.ok(tplNotes.rows.every((r) => r.user_id === owner.id));
    assert.match(tplNotes.rows[0]!.title, /aprobó/);
    assert.match(tplNotes.rows[1]!.title, /rechazó.*al final del texto/);

    // desconocida (creada en Meta directamente): se sincroniza ese WABA, una vez cada 30 s
    await redis.del(`wa:tpl:sync:${waba}`);
    metaCalls.length = 0;
    meta = (url) => (url.includes('/message_templates') ? json({ data: [] }) : json({}));
    await templateHook({ event: 'APPROVED', message_template_id: 'mt-desconocida' });
    await templateHook({ event: 'APPROVED', message_template_id: 'mt-desconocida-2' });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(metaCalls.filter((c) => c.url.includes(`/${waba}/message_templates`)).length, 1);
  } finally {
    globalThis.fetch = realFetch;
    await fx.query(`DELETE FROM whatsapp_templates WHERE organization_id IN (SELECT id FROM organizations WHERE slug LIKE 'iwatpl-%')`).catch(() => undefined);
    await fx.cleanup();
    redis.disconnect();
  }
});
