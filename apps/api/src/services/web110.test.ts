/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-110: no escribirle a quien ya compró (link de compra enviado y pedidos pagados de Tiendanube).
 * - Sin variables: detección del link, "ya compré", teléfonos, prompt, reglas y aviso de tiendanube-mcp.
 * - WEB110_DB_TEST=1: programar, ejecutar, simular, Tiendanube y resultados con la base local.
 * - WEB110_REAL_AI=1: redacta con la IA real el mensaje único (unas pocas llamadas).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasPurchaseLinkField, purchaseUrlIn, saysAlreadyBought } from './purchase-link.service';
import { phoneCountryOfTimezone, samePhone } from './phone-match';
import { buildDecisionPrompt, defaultRunDeps, hardRuleReason, parseDecision, retryPromptAddition, setFollowupQueueForTests, setProactiveGlobalForTests, type RunDeps } from './proactive-followup.service';
import * as svc from './proactive-followup.service';
import { goalReachedFor } from './proactive-goal.service';
import { markCustomerSchema } from '../routes/internal-tiendanube';

const dbEnabled = process.env['WEB110_DB_TEST'] === '1';
const realAi = process.env['WEB110_REAL_AI'] === '1';

test('link de compra en un mensaje: carrito, checkout y pago', () => {
  const yes: Array<[string, string]> = [
    ['Paga aquí: https://baulito.co/checkout/v3/start/123/abc?from_store=1', 'baulito.co/checkout'],
    ['https://www.tienda.com/cart', 'tienda.com/cart'],
    ['tienda.com/carrito/', 'tienda.com/carrito'],
    ['https://tienda.mitiendanube.com/comprar/', 'tienda.mitiendanube.com/comprar'],
    ['https://tienda.com/es/checkout/', 'tienda.com/checkout'],
    ['https://tienda.com/finalizar-compra/order-pay/88/?pay_for_order=true&key=wc_1', 'tienda.com/finalizar-compra'],
    ['(https://tienda.com/?add-to-cart=55)', 'tienda.com'],
    ['https://tienda.com/pago/8812', 'tienda.com/pago'],
    ['https://checkout.wompi.co/l/abc', 'checkout.wompi.co'],
    ['https://wompi.co/l/abc', 'wompi.co'],
    ['https://mpago.la/2abc', 'mpago.la'],
    ['https://buy.stripe.com/test_1', 'buy.stripe.com'],
    ['https://loja.com.br/carrinho', 'loja.com.br/carrinho'],
  ];
  for (const [text, detail] of yes) assert.equal(purchaseUrlIn(text), detail, text);
  const no = [
    'Mira el catálogo: https://baulito.co/productos/', 'https://baulito.co/search/?q=1096', 'https://baulito.co/sedes/',
    'https://tienda.com/carritos-de-bebe', 'https://tienda.com/medios-de-pago', 'https://tienda.com/pagos-y-envios', 'https://tienda.com/pago',
    'https://tienda.com/comprar/zapatos', 'https://tienda.com/blog/checkout', 'https://tienda.com/categoria/ropa/cart', 'https://wompi.co/',
    'ventas@checkout.com', 'Te paso el link de pago en un momento', '',
  ];
  for (const text of no) assert.equal(purchaseUrlIn(text), null, text);
});

test('link de compra en el resultado de una herramienta', () => {
  for (const r of [
    '{"id":1,"checkout_url":"https://t.co/x"}', '{\\"payment_url\\":\\"https://pago.example/1\\"}', '{"abandoned_checkout_url": "https://t.co/x"}',
    '{"invoiceUrl":"https://s.com/i"}', 'payment_link: https://x.co/1', '{"link_pago":"https://x.co/1"}',
  ]) assert.equal(hasPurchaseLinkField(r), true, r);
  for (const r of ['{"permalink":"https://t.co/p"}', '{"checkout_url":null}', '{"image_url":"https://t.co/x.jpg"}', '{"checkout_url":""}']) assert.equal(hasPurchaseLinkField(r), false, r);
});

test('"ya compré": afirmaciones claras, sin negaciones, preguntas ni problemas', () => {
  for (const yes of [
    'Ya compré', 'ya pagué, gracias', 'Sí, ya hice el pedido', 'Ya lo compré!', 'ya la pagué', 'Hola. Ya realicé el pago', 'acabo de pagar', 'Recién compré',
    'Ya está pagado', 'Pago realizado', 'ya pagué, cuándo llega?', 'Ya pagué. ¿Cuándo llega?', 'YA COMPRE', 'I already paid', 'Just placed my order', "I've already bought it", 'Já paguei',
  ]) assert.equal(saysAlreadyBought(yes), true, yes);
  for (const no of [
    'Aún no he pagado', 'No compré', 'Todavía no hice el pedido', '¿Ya pagué?', 'cuando ya pagué me salió error', 'Si ya pagué, qué hago', 'ya intenté pagar y me sale error',
    'Ya compré una vez con ustedes', 'Ya compré el año pasado', 'quiero comprar', 'ya casi compro', 'Ya voy a pagar', 'ya quiero hacer el pedido', "I haven't already paid", 'When I already paid', 'ya no lo pedí', 'Sí', 'gracias',
  ]) assert.equal(saysAlreadyBought(no), false, no);
});

test('teléfonos: mismos dígitos con y sin indicativo, según el país de la organización', () => {
  const CO = phoneCountryOfTimezone('America/Bogota');
  const MX = phoneCountryOfTimezone('America/Mexico_City');
  const AR = phoneCountryOfTimezone('America/Argentina/Buenos_Aires');
  assert.deepEqual([CO?.code, MX?.code, AR?.code, phoneCountryOfTimezone('UTC'), phoneCountryOfTimezone(null)], ['57', '52', '54', null, null]);
  const wa = (value: string) => ({ value, international: true });
  for (const p of ['+57 305 123 4567', '573051234567', '305 123 4567', '(305) 123-4567', '0057 3051234567']) assert.equal(samePhone({ value: p }, wa('573051234567'), CO), true, p);
  assert.equal(samePhone({ value: '+1 305 123 4567' }, { value: '3051234567' }, CO), false, 'Estados Unidos no es Colombia');
  assert.equal(samePhone({ value: '+1 305 123 4567' }, wa('573051234567'), CO), false);
  assert.equal(samePhone({ value: '3051234568' }, wa('573051234567'), CO), false);
  assert.equal(samePhone({ value: '+52 55 1234 5678' }, wa('5215512345678'), MX), true, 'el 1 de México');
  assert.equal(samePhone({ value: '11 2345 6789' }, wa('5491123456789'), AR), true, 'el 9 de Argentina');
  assert.equal(samePhone({ value: '3051234567' }, wa('573051234567'), null), true, 'sin país: el del contacto');
  assert.equal(samePhone({ value: '4567' }, { value: '4567' }, CO), false, 'muy corto');
});

const INPUT = {
  agentPrompt: 'Eres Camila, asesora de Tienda Aurora. Vendes ropa y recomiendas prendas.', objective: 'sales', attempt: 1, channel: 'whatsapp', windowOpen: true,
  localTime: 'Tuesday 15:00',
  history: [
    { role: 'user', content: 'Quiero la chaqueta puffer talla M' },
    { role: 'assistant', content: 'Listo, tu pedido lleva la chaqueta puffer talla M por $180.000. Termina el envío y el pago aquí: https://aurora.co/checkout/1' },
  ],
} as unknown as Parameters<typeof buildDecisionPrompt>[0];

test('prompt: solo cambia con el link de compra enviado', () => {
  const normal = buildDecisionPrompt(INPUT).system;
  const link = buildDecisionPrompt({ ...INPUT, purchaseLink: true }).system;
  assert.doesNotMatch(normal, /already_purchased|Purchase link already sent/);
  assert.equal(buildDecisionPrompt({ ...INPUT, purchaseLink: false }).system, normal);
  assert.match(link, /Do not offer, recommend, describe or list products/);
  assert.match(link, /already_purchased/);
  assert.match(normal, /Focus for this message/);
  assert.doesNotMatch(link, /Focus for this message/);
  assert.match(retryPromptAddition('m', 'r', 1, true), /no products and no links/);
  const raw = { should_send: false, stage: 'closed', reason: 'r', message: '', customer_said_when: null, opted_out: false };
  assert.equal(parseDecision(JSON.stringify({ ...raw, already_purchased: true }))?.already_purchased, true);
  assert.ok(parseDecision(JSON.stringify(raw)), 'el campo es opcional');
});

test('regla dura: el link ya usado va después del objetivo cumplido', () => {
  const ok = {
    conv_status: 'active', snoozed_until: null, human_active_until: null, handoff_active: false, inbox_paused_at: null, opted_out_at: null,
    last_role: 'assistant', agent_status: 'active', planAllows: true, enabled: true, channel: 'whatsapp', attempt: 2, purchaseLinkUsed: true,
  } as Parameters<typeof hardRuleReason>[0];
  assert.equal(hardRuleReason(ok, new Date()), 'purchase_link_limit');
  assert.equal(hardRuleReason({ ...ok, goalReached: true }, new Date()), 'goal_reached');
  assert.equal(hardRuleReason({ ...ok, purchaseLinkUsed: false }, new Date()), null);
});

test('aviso de tiendanube-mcp: el de hoy sigue valiendo y lo nuevo es opcional', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(markCustomerSchema.parse({ storeId: '1', email: 'a@b.co' }))), { storeId: '1', email: 'a@b.co' });
  const full = markCustomerSchema.parse({ storeId: '1', phone: '+57 1', orderId: 998, total: '180000.00', currency: 'cop', paidAt: '2026-12-28T10:00:00-05:00' });
  assert.deepEqual([full.orderId, full.total, full.currency, full.paidAt?.toISOString()], ['998', 180000, 'COP', '2026-12-28T15:00:00.000Z']);
  const odd = markCustomerSchema.parse({ storeId: '1', email: 'no es correo', phone: '3001112233', total: 'x', currency: 'pesos', paidAt: 'ayer' });
  assert.deepEqual([odd.email, odd.total, odd.currency, odd.paidAt], [undefined, undefined, undefined, undefined], 'un campo raro no tumba el pedido');
  assert.equal(markCustomerSchema.safeParse({ storeId: '1', email: null, phone: '' }).success, false);
  const noDate = markCustomerSchema.parse({ storeId: '1', email: 'a@b.co', paidAt: null, total: null });
  assert.deepEqual([noDate.paidAt, noDate.total], [undefined, undefined], 'null no es 1970 ni 0');
});

test('IA real: el mensaje único es de servicio y no ofrece productos', { skip: !realAi }, async () => {
  const said = async (history: Array<{ role: string; content: string }>) => {
    const r = await defaultRunDeps.decide(buildDecisionPrompt({ ...INPUT, purchaseLink: true, history: history as typeof INPUT.history }));
    const d = parseDecision(r.content);
    console.log(JSON.stringify(d));
    return d;
  };
  const [first, later, bought] = await Promise.all([
    Promise.all([1, 2, 3, 4].map(() => said(INPUT.history))),
    said([...INPUT.history, { role: 'user', content: 'Vale, ahora lo miro' }, { role: 'assistant', content: 'Perfecto, aquí estoy para lo que necesites.' }]),
    said([...INPUT.history, { role: 'user', content: 'listo, quedó hecha la transferencia' }, { role: 'assistant', content: '¡Gracias! ¿Algo más?' }]),
  ]);
  assert.ok(first.every((d) => d?.should_send));
  // Si el cliente dijo que lo mira luego, la IA puede decidir esperar
  for (const d of [...first, later]) {
    assert.doesNotMatch(d?.message ?? '', /https?:|\$|descuento|tambi[eé]n tenemos/i);
    assert.ok(!d?.already_purchased);
  }
  // La redacción es libre: de vez en cuando la IA omite el reconocimiento
  assert.ok(first.filter((d) => /\bsi ya|quiz|tal vez/i.test(d?.message ?? '')).length >= 3, 'reconoce que pudo haber comprado');
  assert.equal(bought?.already_purchased, true);
  assert.equal(bought?.should_send, false);
});

test('web-110 con la base', { skip: !dbEnabled }, async (t) => {
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const { markTiendanubeCustomer } = await import('./tiendanube-provisioning.service');
  const { encryptHeaders } = await import('./mcp-headers.service');
  const { attributionRows, totalsOf } = await import('./proactive-attribution.service');
  const fx = await startInboxFixture('iweb110');
  const q = fx.query;
  const tag = Math.random().toString(36).slice(2, 8);
  setProactiveGlobalForTests(true);
  setFollowupQueueForTests({ add: async () => undefined, remove: async () => undefined });
  // Distintos entre sí: el control de mensajes repetidos los compara
  const TEXTS = ['¿Pudiste completar tu compra?', 'Hola, quedo pendiente por si necesitas una mano con el envío.', 'Si ya terminaste el pedido, gracias por confiar en nosotros.', '¿Hubo algún problema con el pago o la talla?'];
  let aiCalls = 0;
  let prompt = '';
  let extra: Record<string, unknown> = {};
  const sent: string[] = [];
  const deps: RunDeps = {
    now: () => new Date(),
    decide: async (p) => {
      aiCalls += 1;
      prompt = p.system;
      const content = JSON.stringify({ should_send: true, stage: 'closing', reason: 'r', message: TEXTS[aiCalls % TEXTS.length], customer_said_when: null, opted_out: false, ...extra });
      return { content, usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, costUsd: 0.0002 }, finishReason: 'stop' } as unknown as Awaited<ReturnType<RunDeps['decide']>>;
    },
    send: async (_c, _i, _a, text) => {
      sent.push(text);
      return null;
    },
  };
  try {
    const org = await fx.makeOrg('enterprise');
    await q(`UPDATE organizations SET settings = COALESCE(settings, '{}'::jsonb) || '{"timezone":"America/Bogota"}'::jsonb WHERE id = $1`, [org]);
    const owner = await fx.makeUser(org, 'Duena', 'owner');
    const agent = await fx.makeAgent(org, 'Camila');
    const config = { enabled: true, objective: 'sales', preset: 'sales', quiet_hours: { start: '00:00', end: '00:00' }, use_tools: false };
    await q(`UPDATE agents SET status = 'active', proactive_config = $2::jsonb WHERE id = $1`, [agent, JSON.stringify(config)]);
    const say = (c: string, role: string, text: string, minutesAgo: number, metadata: Record<string, unknown> = {}) =>
      q(`INSERT INTO messages (conversation_id, role, content, metadata, created_at) VALUES ($1, $2, $3, $4, NOW() - make_interval(secs => $5))`, [c, role, text, JSON.stringify(metadata), minutesAgo * 60]);
    const conv = async (contactId?: string) => {
      const id = await fx.makeConversation(org, agent, contactId ? { contactId } : {});
      return { id, contact: (await q<{ contact_id: string }>('SELECT contact_id FROM conversations WHERE id = $1', [id])).rows[0]!.contact_id };
    };
    const replied = (c: string) => svc.onAgentReplied({ conversationId: c, agentId: agent, organizationId: org, channel: 'web', plan: 'enterprise', partnerDemoOf: null });
    const rows = async (c: string) =>
      (await q<{ id: string; attempt: number; status: string; reason: string | null; goal_kind: string | null; llm_cost_usd: string | null }>(
        'SELECT id, attempt, status, reason, goal_kind, llm_cost_usd FROM agent_followups WHERE conversation_id = $1 ORDER BY created_at, attempt', [c]
      )).rows;
    const states = async (c: string) => (await rows(c)).map((r) => [r.status, r.reason, r.goal_kind]);
    const run = async (c: string) => {
      const row = (await rows(c)).find((r) => r.status === 'scheduled')!;
      await q(`UPDATE agent_followups SET scheduled_for = NOW() - interval '1 minute' WHERE id = $1`, [row.id]);
      return svc.runFollowup(row.id, deps);
    };
    const LINK = 'Termina tu compra aquí: https://aurora.co/checkout/1';
    const trace = { toolTrace: [{ calls: [{ id: 'x', name: 'mcp_create_draft_order', arguments: {}, result: '{"id":9,"checkout_url":"https://aurora.co/x/1"}' }] }] };

    await t.test('link por URL: un solo intento más, en modo prudente; luego nada', async () => {
      const c = await conv();
      await say(c.id, 'assistant', LINK, 9);
      await replied(c.id);
      const sim = await svc.simulateFollowup(org, c.id, deps);
      assert.deepEqual([sim.purchaseLink?.source, sim.purchaseLink?.detail, sim.purchaseLink?.used], ['url', 'aurora.co/checkout', false]);
      assert.match(prompt, /Purchase link already sent/);
      assert.equal(await run(c.id), 'sent');
      assert.match(prompt, /Purchase link already sent/);
      assert.deepEqual(await states(c.id), [['sent', 'r', null]], 'no se programa el intento 2');
      const after = await svc.simulateFollowup(org, c.id, deps);
      assert.equal(after.rule, 'purchase_link_limit');
      const meta = (await q<{ p: { purchaseLink?: boolean } }>(`SELECT metadata->'proactive' AS p FROM messages WHERE conversation_id = $1 AND metadata ? 'proactive'`, [c.id])).rows;
      assert.deepEqual(meta.map((m) => m.p.purchaseLink), [true]);
    });

    await t.test('link por herramienta y por botón', async () => {
      const c = await conv();
      await say(c.id, 'assistant', 'Tu pedido quedó listo', 9, trace);
      const sim = await svc.simulateFollowup(org, c.id, deps);
      assert.deepEqual([sim.purchaseLink?.source, sim.purchaseLink?.detail], ['tool', 'create_draft_order']);
      const b = await conv();
      await say(b.id, 'assistant', 'Paga con el botón', 9, { link_button: { url: 'https://aurora.co/checkout/2', text: 'Pagar' } });
      assert.equal((await svc.simulateFollowup(org, b.id, deps)).purchaseLink?.source, 'url');
      const u = await conv();
      await say(u.id, 'user', LINK, 9.5);
      await say(u.id, 'assistant', 'Te cuento', 9);
      assert.equal((await svc.simulateFollowup(org, u.id, deps)).purchaseLink, null, 'un link que manda el cliente no cuenta');
    });

    await t.test('link enviado después del intento 1: queda uno, no dos', async () => {
      const c = await conv();
      await say(c.id, 'assistant', 'Te cuento', 9);
      await replied(c.id);
      assert.equal(await run(c.id), 'sent');
      assert.deepEqual((await states(c.id)).map((s) => s[0]), ['sent', 'scheduled'], 'sin link, el ciclo sigue normal');
      assert.doesNotMatch(prompt, /Purchase link already sent/);
      await q(`UPDATE agent_followups SET sent_at = NOW() - interval '5 minutes' WHERE conversation_id = $1 AND status = 'sent'`, [c.id]);
      await q(`UPDATE messages SET created_at = NOW() - interval '5 minutes' WHERE conversation_id = $1 AND metadata ? 'proactive'`, [c.id]);
      await say(c.id, 'human', LINK, 2);
      assert.equal(await run(c.id), 'sent');
      assert.match(prompt, /Purchase link already sent/);
      assert.deepEqual((await states(c.id)).map((s) => s[0]), ['sent', 'sent']);
    });

    await t.test('"ya compré" detiene el seguimiento, sin IA, y se ve en la Bandeja y las métricas', async () => {
      const before = (await svc.proactiveMetrics(org, agent)).goalReached;
      const c = await conv();
      await say(c.id, 'assistant', LINK, 9);
      await replied(c.id);
      await svc.cancelConversationFollowups(c.id, 'customer_message');
      await say(c.id, 'user', 'Ya pagué, gracias', 5);
      await say(c.id, 'assistant', '¡Gracias por tu compra!', 4);
      aiCalls = 0;
      await replied(c.id);
      await replied(c.id);
      assert.deepEqual(await states(c.id), [['cancelled', 'customer_message', null], ['cancelled', 'goal_reached', 'self_reported_purchase']], 'un solo registro');
      const sim = await svc.simulateFollowup(org, c.id, deps);
      assert.deepEqual([sim.rule, sim.goal?.kind, aiCalls], ['goal_reached', 'self_reported_purchase', 0]);
      const detail = (await fx.call(owner.token, 'GET', `/conversations/${c.id}`)).json['conversation'] as Record<string, unknown>;
      assert.equal(detail['proactiveGoal'], 'self_reported_purchase');
      assert.equal((await svc.proactiveMetrics(org, agent)).goalReached, before + 1);

      const noLink = await conv();
      await say(noLink.id, 'user', 'Ya compré', 9.5);
      await say(noLink.id, 'assistant', 'Te cuento', 9);
      assert.equal(await goalReachedFor(noLink.id), null, 'sin link de compra antes, no se asume');
    });

    await t.test('lo entiende la IA en la misma llamada: no envía y no vuelve a escribir', async () => {
      const c = await conv();
      await say(c.id, 'assistant', LINK, 9.5);
      await say(c.id, 'user', 'listo, quedó la transferencia', 9.2);
      await say(c.id, 'assistant', '¿Algo más?', 9);
      await replied(c.id);
      extra = { should_send: false, message: '', already_purchased: true };
      aiCalls = 0;
      sent.length = 0;
      assert.equal(await run(c.id), 'skipped');
      extra = {};
      assert.deepEqual([aiCalls, sent.length], [1, 0]);
      assert.deepEqual(await states(c.id), [['skipped', 'goal_reached', 'self_reported_purchase']]);
      assert.equal(Number((await rows(c.id))[0]!.llm_cost_usd), 0.0002);
      await replied(c.id);
      assert.equal((await rows(c.id)).filter((r) => r.status === 'scheduled').length, 0);
    });

    // ── Tiendanube ──
    const connect = async (agentId: string, storeId: string, enabled = true) =>
      q(`INSERT INTO agent_tools (agent_id, type, name, description, is_enabled, config) VALUES ($1, 'mcp', 'Tiendanube', 'x', $2, $3)`, [
        agentId, enabled, JSON.stringify({ server_url: 'https://mcp.example/mcp', providerId: 'tiendanube', headers: encryptHeaders([{ key: 'X-Store-ID', value: storeId }]) }),
      ]);
    const store = `s1-${tag}`;
    const set = (contact: string, phone: string | null, email: string | null) => q('UPDATE contacts SET phone = $2, email = $3 WHERE id = $1', [contact, phone, email]);
    const orders = async (s = store) => (await q<{ id: string; total: string | null; conversation_id: string | null }>('SELECT id, total, conversation_id FROM store_orders WHERE store_id = $1 ORDER BY created_at', [s])).rows;
    const stage = async (contact: string) => (await q<{ funnel_stage: string }>('SELECT funnel_stage FROM contacts WHERE id = $1', [contact])).rows[0]!.funnel_stage;

    await t.test('organización: por la conexión del agente, por el cobro, y sin adivinar si está en dos', async () => {
      await assert.rejects(markTiendanubeCustomer({ storeId: store, email: 'x@y.co' }), /No organization found/);
      await connect(agent, store);
      assert.equal((await markTiendanubeCustomer({ storeId: store, email: 'nadie@y.co' })).organizationId, org);
      const billed = await fx.makeOrg('pro');
      await q(`UPDATE organizations SET billing_source = 'tiendanube', external_subscription_id = $2 WHERE id = $1`, [billed, `s2-${tag}`]);
      assert.equal((await markTiendanubeCustomer({ storeId: `s2-${tag}`, email: 'nadie@y.co' })).organizationId, billed);
      const c = await conv();
      await set(c.contact, null, 'dos@y.co');
      const agent2 = await fx.makeAgent(billed, 'Otro');
      await connect(agent2, `s3-${tag}`);
      await connect(agent, `s3-${tag}`);
      const r = await markTiendanubeCustomer({ storeId: `s3-${tag}`, email: 'dos@y.co', orderId: '1' });
      assert.deepEqual([r.organizationId, r.reason, (await orders(`s3-${tag}`)).length, await stage(c.contact)], [null, 'store_in_multiple_organizations', 0, 'lead']);
      await q(`UPDATE agent_tools SET is_enabled = false WHERE agent_id = $1`, [agent2]);
      assert.equal((await markTiendanubeCustomer({ storeId: `s3-${tag}`, email: 'nadie@y.co' })).organizationId, org, 'una conexión apagada no compite');
      assert.equal((await orders()).length, 0, 'sin contacto no se guarda');
    });

    await t.test('pedido pagado: varios contactos, formatos, repetido, detiene y cancela', async () => {
      const wa = await conv();
      await set(wa.contact, '573051234567', null);
      const mail = await conv();
      await set(mail.contact, null, 'Laura@Correo.com');
      const us = await conv();
      await set(us.contact, '+1 305 123 4567', null);
      for (const c of [wa, mail, us]) {
        await say(c.id, 'assistant', 'Te cuento', 9);
        await replied(c.id);
      }
      const notice = { storeId: store, phone: '305 123 4567', email: 'LAURA@correo.com', orderId: '77', paidAt: new Date(Date.now() - 60_000) };
      const r = await markTiendanubeCustomer(notice);
      assert.deepEqual([r.contactIds.length, r.updated, r.orderRecorded], [2, true, true]);
      assert.deepEqual(new Set(r.contactIds), new Set([wa.contact, mail.contact]));
      for (const c of [wa, mail]) {
        assert.deepEqual(await states(c.id), [['cancelled', 'goal_reached', 'order']]);
        assert.equal((await goalReachedFor(c.id))?.kind, 'order');
        assert.equal(await stage(c.contact), 'customer');
      }
      assert.deepEqual([(await states(us.id))[0]![0], await stage(us.contact)], ['scheduled', 'lead'], 'otro país, otra persona');
      const again = await markTiendanubeCustomer({ ...notice, total: 180000, currency: 'COP' });
      assert.equal(again.orderRecorded, false);
      assert.deepEqual((await orders()).map((o) => o.total), ['180000.00'], 'no se duplica y completa el total');
      await replied(wa.id);
      assert.equal((await states(wa.id)).length, 1, 'no se vuelve a programar');
      const other = await conv(wa.contact);
      assert.equal((await goalReachedFor(other.id))?.kind, 'order', 'todas las conversaciones de esa persona');
      // El remitente de WhatsApp vale aunque el teléfono del contacto haya cambiado
      const moved = await conv();
      await set(moved.contact, '6011234567', null);
      await q(`UPDATE conversations SET channel_metadata = '{"wa_from":"573117654321"}'::jsonb WHERE id = $1`, [moved.id]);
      assert.deepEqual((await markTiendanubeCustomer({ storeId: store, phone: '3117654321', orderId: '78' })).contactIds, [moved.contact]);
    });

    await t.test('aviso sin id de pedido: una vez por día; un pedido de hace 8 días no detiene', async () => {
      const c = await conv();
      await set(c.contact, null, 'hoy@y.co');
      const n = (await orders()).length;
      assert.equal((await markTiendanubeCustomer({ storeId: store, email: 'hoy@y.co' })).orderRecorded, true);
      assert.equal((await markTiendanubeCustomer({ storeId: store, email: 'HOY@y.co' })).orderRecorded, false);
      assert.equal((await orders()).length, n + 1);
      const old = await conv();
      await set(old.contact, null, 'viejo@y.co');
      await say(old.id, 'assistant', 'Te cuento', 9);
      await replied(old.id);
      await markTiendanubeCustomer({ storeId: store, email: 'viejo@y.co', orderId: '60', paidAt: new Date(Date.now() - 8 * 86_400_000) });
      assert.equal(await goalReachedFor(old.id), null);
      assert.deepEqual(await states(old.id), [['scheduled', null, null]]);
    });

    await t.test('el pedido confirmado manda sobre "ya compré"', async () => {
      const c = await conv();
      await set(c.contact, null, 'ambos@y.co');
      await say(c.id, 'assistant', LINK, 9);
      await say(c.id, 'user', 'ya compré', 8);
      assert.equal((await goalReachedFor(c.id))?.kind, 'self_reported_purchase');
      await markTiendanubeCustomer({ storeId: store, email: 'ambos@y.co', orderId: '61' });
      assert.equal((await goalReachedFor(c.id))?.kind, 'order');
    });

    await t.test('resultados: cuenta una vez, en la conversación del seguimiento, y suma la venta', async () => {
      const from = new Date(Date.now() - 30 * 86_400_000);
      const totals = async () => totalsOf(await attributionRows(org, from, agent));
      const before = await totals();
      const c = await conv();
      await set(c.contact, null, 'res@y.co');
      await say(c.id, 'assistant', 'Te cuento', 9);
      await replied(c.id);
      await run(c.id);
      await q(`UPDATE agent_followups SET sent_at = NOW() - interval '1 hour' WHERE conversation_id = $1 AND status = 'sent'`, [c.id]);
      await say(c.id, 'user', 'me interesa', 0.5);
      const newer = await conv(c.contact);
      await q('UPDATE conversations SET last_message_at = NOW() WHERE id = $1', [newer.id]);
      await markTiendanubeCustomer({ storeId: store, email: 'res@y.co', orderId: '90', total: 50000, currency: 'COP' });
      assert.equal((await orders()).at(-1)!.conversation_id, c.id);
      const after = await totals();
      console.log('totales', JSON.stringify(after));
      assert.equal(after.orders, before.orders + 1);
      assert.deepEqual(after.sales, [{ currency: 'COP', total: 50000 }]);
      const d = await conv();
      await set(d.contact, null, 'sin@y.co');
      await say(d.id, 'assistant', 'Te cuento', 9);
      await replied(d.id);
      await run(d.id);
      await q(`UPDATE agent_followups SET sent_at = NOW() - interval '1 hour' WHERE conversation_id = $1 AND status = 'sent'`, [d.id]);
      await say(d.id, 'user', 'me interesa', 0.5);
      await markTiendanubeCustomer({ storeId: store, email: 'sin@y.co' });
      const noTotal = await totals();
      assert.equal(noTotal.orders, after.orders + 1);
      assert.deepEqual(noTotal.sales, after.sales, 'sin total cuenta el pedido, no la venta');
    });
  } finally {
    setProactiveGlobalForTests(null);
    setFollowupQueueForTests(null);
    await fx.cleanup();
  }
});
