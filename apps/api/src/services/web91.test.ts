/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-91: etiqueta HUMAN_AGENT en Messenger e Instagram.
 * - Siempre: el cuerpo de los envíos (sin opción idéntico al de antes; con `tag`, MESSAGE_TAG + HUMAN_AGENT,
 *   también en textos partidos), la clasificación del error de la etiqueta y que ninguna ruta automática
 *   pasa `tag` (revisión del código fuente).
 * - Con WEB91_DB_TEST=1 (Postgres real): POST /conversations/:id/message en Messenger, Instagram, WhatsApp y
 *   Telegram según la ventana y el interruptor META_HUMAN_AGENT_ENABLED.
 * Nunca se llama a Meta ni a Telegram: `fetch` hacia esos dominios está reemplazado.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const dbEnabled = process.env['WEB91_DB_TEST'] === '1';

interface Call {
  url: string;
  body: Record<string, unknown> | undefined;
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

/** Reemplaza `fetch` hacia graph.facebook.com y api.telegram.org; devuelve las llamadas y cómo restaurar. */
function mockExternalFetch(reply: (url: string) => Response = () => json({ message_id: 'm1', recipient_id: 'r1' })) {
  const realFetch = globalThis.fetch;
  const calls: Call[] = [];
  const state = { reply };
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://graph.facebook.com/') || url.startsWith('https://api.telegram.org/')) {
      calls.push({ url, body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined });
      return state.reply(url);
    }
    return realFetch(input, init);
  }) as typeof fetch;
  return { calls, state, restore: () => (globalThis.fetch = realFetch) };
}

const LONG = Array.from({ length: 600 }, (_, i) => `palabra${i}`).join(' '); // > 2000 caracteres y > 1000 bytes

test('Messenger: sin opción el cuerpo es el de siempre; con tag lleva MESSAGE_TAG en todas las partes', async () => {
  const { sendTextMessage, messengerSendBody, splitMessengerText } = await import('./messenger.service');
  assert.deepEqual(messengerSendBody('psid', { text: 'hola' }), { messaging_type: 'RESPONSE', recipient: { id: 'psid' }, message: { text: 'hola' } });
  assert.equal(
    JSON.stringify(messengerSendBody('psid', { text: 'hola' })),
    JSON.stringify({ messaging_type: 'RESPONSE', recipient: { id: 'psid' }, message: { text: 'hola' } }),
    'mismo orden de claves que antes de web-91'
  );
  const m = mockExternalFetch();
  try {
    await sendTextMessage('tok', 'psid', 'hola');
    assert.deepEqual(m.calls[0]!.body, { messaging_type: 'RESPONSE', recipient: { id: 'psid' }, message: { text: 'hola' } });
    m.calls.length = 0;
    await sendTextMessage('tok', 'psid', 'hola', { tag: 'HUMAN_AGENT' });
    assert.deepEqual(m.calls[0]!.body, { messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT', recipient: { id: 'psid' }, message: { text: 'hola' } });
    m.calls.length = 0;
    const parts = splitMessengerText(LONG);
    assert.ok(parts.length > 1);
    await sendTextMessage('tok', 'psid', LONG, { tag: 'HUMAN_AGENT' });
    assert.equal(m.calls.length, parts.length);
    for (const c of m.calls) {
      assert.equal(c.body!['messaging_type'], 'MESSAGE_TAG');
      assert.equal(c.body!['tag'], 'HUMAN_AGENT');
    }
    m.calls.length = 0;
    await sendTextMessage('tok', 'psid', LONG);
    for (const c of m.calls) {
      assert.equal(c.body!['messaging_type'], 'RESPONSE');
      assert.ok(!('tag' in c.body!));
    }
  } finally {
    m.restore();
  }
});

test('Instagram: sin opción el cuerpo es el de siempre; con tag lleva MESSAGE_TAG en todas las partes', async () => {
  const { sendTextMessage, instagramSendBody, splitInstagramText, sendButtonMessage } = await import('./instagram.service');
  assert.equal(
    JSON.stringify(instagramSendBody('igsid', { text: 'hola' })),
    JSON.stringify({ messaging_type: 'RESPONSE', recipient: { id: 'igsid' }, message: { text: 'hola' } })
  );
  const m = mockExternalFetch();
  try {
    await sendTextMessage('tok', 'ig1', 'igsid', 'hola');
    assert.equal(m.calls[0]!.url, 'https://graph.facebook.com/v22.0/ig1/messages');
    assert.deepEqual(m.calls[0]!.body, { messaging_type: 'RESPONSE', recipient: { id: 'igsid' }, message: { text: 'hola' } });
    m.calls.length = 0;
    const parts = splitInstagramText(LONG);
    assert.ok(parts.length > 1);
    await sendTextMessage('tok', 'ig1', 'igsid', LONG, { tag: 'HUMAN_AGENT' });
    assert.equal(m.calls.length, parts.length);
    for (const c of m.calls) assert.deepEqual([c.body!['messaging_type'], c.body!['tag']], ['MESSAGE_TAG', 'HUMAN_AGENT']);
    m.calls.length = 0;
    await sendButtonMessage('tok', 'ig1', 'igsid', 'Mira', 'Abrir', 'https://example.com');
    assert.equal(m.calls[0]!.body!['messaging_type'], 'RESPONSE', 'los botones nunca llevan etiqueta');
  } finally {
    m.restore();
  }
});

test('deliveryErrorFrom: el rechazo de la etiqueta tiene su propio tipo', async () => {
  const { deliveryErrorFrom, isHumanAgentTagError } = await import('./whatsapp-delivery.service');
  const metaErr = new Error('Messenger send text error: {"error":{"message":"(#10) This message is sent outside of allowed window.","type":"OAuthException","code":10,"error_subcode":2018278}}');
  const tagged = deliveryErrorFrom(metaErr, 'facebook', { humanAgentTag: true });
  assert.equal(tagged.kind, 'human_agent');
  assert.equal(tagged.code, 10);
  assert.equal(deliveryErrorFrom(metaErr, 'facebook').kind, 'other', 'sin etiqueta sigue como antes');
  assert.equal(deliveryErrorFrom(new Error('Instagram send text error: {"error":{"code":200,"message":"Permissions error"}}'), 'instagram', { humanAgentTag: true }).kind, 'human_agent');
  assert.equal(deliveryErrorFrom(new Error('fetch failed'), 'instagram', { humanAgentTag: true }).kind, 'other', 'un fallo de red no es de la etiqueta');
  assert.ok(!isHumanAgentTagError(null));
});

test('ninguna ruta automática envía la etiqueta: solo /:id/message (takeover) pasa `tag`', () => {
  const root = path.resolve(__dirname, '..');
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') && !entry.name.endsWith('.d.ts')) files.push(full);
    }
  };
  walk(root);
  const users = files
    .filter((f) => /\btag\??\s*:\s*'HUMAN_AGENT'/.test(fs.readFileSync(f, 'utf8')))
    .map((f) => path.relative(root, f))
    .sort();
  assert.deepEqual(users, ['routes/conversations.ts', 'services/instagram.service.ts', 'services/messenger.service.ts']);

  // Los envíos automáticos llaman a los servicios sin opciones (sin un cuarto/quinto argumento con tag)
  for (const rel of [
    'workers/message.worker.ts',
    'services/human-handoff.service.ts',
    'services/link-button.service.ts',
    'services/send-media.service.ts',
    'workers/mcp-webhook.worker.ts',
  ]) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.doesNotMatch(src, /\btag\s*:/, `${rel} no pasa tag`);
    assert.doesNotMatch(src, /MESSAGE_TAG/, rel);
  }

  // En la ruta, la etiqueta solo sale de humanAgentTag, que solo se calcula en /:id/message
  const route = fs.readFileSync(path.join(root, 'routes/conversations.ts'), 'utf8');
  assert.equal((route.match(/tag: 'HUMAN_AGENT'/g) ?? []).length, 2, 'Messenger e Instagram');
  const start = route.indexOf("'/:id/message'");
  const end = route.indexOf("'/:id/template'");
  for (const m of route.matchAll(/tag: 'HUMAN_AGENT'/g)) assert.ok(m.index! > start && m.index! < end, 'solo dentro de /:id/message');
});

test('POST /conversations/:id/message según la ventana y el interruptor', { skip: !dbEnabled }, async () => {
  delete process.env['WHATSAPP_FAKE_SEND'];
  const m = mockExternalFetch();
  const { startInboxFixture, errorCode } = await import('./inbox-test-fixture');
  const { encrypt } = await import('../config/encryption');
  const fx = await startInboxFixture('iweb91');
  const previous = process.env['META_HUMAN_AGENT_ENABLED'];
  try {
    const org = await fx.makeOrg('pro');
    const owner = await fx.makeUser(org, 'Camila', 'owner');
    const agent = await fx.makeAgent(org, 'Ventas Meta');
    await fx.query(
      `UPDATE agents SET
         facebook_config = jsonb_build_object('connected', true, 'page_id', 'page1', 'page_access_token_encrypted', $2::text),
         instagram_config = jsonb_build_object('connected', true, 'instagram_id', 'ig1', 'page_access_token_encrypted', $2::text),
         telegram_config = jsonb_build_object('connected', true, 'bot_id', 'bot1', 'bot_token_encrypted', $3::text),
         whatsapp_config = jsonb_build_object('connected', true, 'phone_number_id', 'pn1', 'access_token_encrypted', $2::text)
       WHERE id = $1`,
      [agent, encrypt('token-de-prueba'), encrypt('123:abc')]
    );

    /** Conversación tomada por owner en `channel`, con el último mensaje del cliente hace `hoursAgo` (null = sin mensaje). */
    const conversation = async (channel: string, hoursAgo: number | null): Promise<string> => {
      const id = await fx.makeConversation(org, agent, { takenBy: owner.id, status: 'human_takeover' });
      await fx.query(`UPDATE conversations SET channel = $2 WHERE id = $1`, [id, channel]);
      await fx.query(
        `UPDATE contacts SET facebook_psid = 'psid-' || $1::text, instagram_psid = 'igsid-' || $1::text,
           telegram_chat_id = left(replace($1::text, '-', ''), 30), phone = '573001112233'
         WHERE id = (SELECT contact_id FROM conversations WHERE id = $1)`,
        [id]
      );
      if (hoursAgo === null) await fx.query(`DELETE FROM messages WHERE conversation_id = $1`, [id]);
      else await fx.query(`UPDATE messages SET created_at = NOW() - make_interval(hours => $2) WHERE conversation_id = $1`, [id, hoursAgo]);
      return id;
    };
    const count = async (id: string) =>
      Number((await fx.query<{ n: string }>('SELECT COUNT(*) AS n FROM messages WHERE conversation_id = $1', [id])).rows[0]!.n);
    const send = (id: string, content = 'Hola, te escribo por tu pedido') =>
      fx.call(owner.token, 'POST', `/conversations/${id}/message`, { content });

    for (const channel of ['facebook', 'instagram'] as const) {
      // ── Interruptor apagado ──
      delete process.env['META_HUMAN_AGENT_ENABLED'];
      m.calls.length = 0;
      const fresh = await conversation(channel, 2);
      const detail = await fx.call(owner.token, 'GET', `/conversations/${fresh}`);
      assert.equal((detail.json['conversation'] as Record<string, unknown>)['metaHumanAgentEnabled'], false, 'la Bandeja sabe que está apagado');
      const ok = await send(fresh);
      assert.equal(ok.status, 201, `${channel} < 24 h`);
      assert.equal(m.calls.length, 1);
      assert.equal(m.calls[0]!.body!['messaging_type'], 'RESPONSE');
      assert.ok(!('tag' in m.calls[0]!.body!));
      assert.ok(!('metaTag' in ((ok.json['message'] as Record<string, unknown>)['metadata'] as Record<string, unknown>)));

      m.calls.length = 0;
      const mid = await conversation(channel, 30);
      const before = await count(mid);
      const blocked = await send(mid);
      assert.equal(blocked.status, 409, `${channel} 30 h apagado`);
      assert.equal(errorCode(blocked), 'META_WINDOW_CLOSED');
      const details = (blocked.json['error'] as { details?: { window?: string; closedAt?: string } }).details;
      assert.equal(details?.window, 'human_agent');
      assert.ok(details?.closedAt, 'dice cuándo se cerró (24 h)');
      assert.equal(await count(mid), before, 'no guarda nada');
      assert.equal(m.calls.length, 0, 'no llama a Meta');

      // ── Interruptor encendido ──
      process.env['META_HUMAN_AGENT_ENABLED'] = 'true';
      const detailOn = await fx.call(owner.token, 'GET', `/conversations/${mid}`);
      assert.equal((detailOn.json['conversation'] as Record<string, unknown>)['metaHumanAgentEnabled'], true);
      m.calls.length = 0;
      const tagged = await send(mid);
      assert.equal(tagged.status, 201, `${channel} 30 h encendido`);
      assert.equal(m.calls.length, 1);
      assert.equal(m.calls[0]!.body!['messaging_type'], 'MESSAGE_TAG');
      assert.equal(m.calls[0]!.body!['tag'], 'HUMAN_AGENT');
      const saved = await fx.query<{ metadata: Record<string, unknown> }>(
        `SELECT metadata FROM messages WHERE conversation_id = $1 AND role = 'human' ORDER BY created_at DESC LIMIT 1`,
        [mid]
      );
      assert.equal(saved.rows[0]!.metadata['metaTag'], 'HUMAN_AGENT', 'metadata para la Bandeja y auditoría');

      m.calls.length = 0;
      const stillStandard = await send(await conversation(channel, 1));
      assert.equal(stillStandard.status, 201);
      assert.equal(m.calls[0]!.body!['messaging_type'], 'RESPONSE', '< 24 h nunca lleva etiqueta');

      for (const hours of [7 * 24, 10 * 24]) {
        const old = await conversation(channel, hours);
        const r = await send(old);
        assert.equal(r.status, 409, `${channel} ${hours} h`);
        assert.equal(errorCode(r), 'META_WINDOW_CLOSED');
      }
      const never = await send(await conversation(channel, null));
      assert.equal(errorCode(never), 'META_WINDOW_CLOSED', 'sin mensaje del cliente');

      // ── Meta rechaza la etiqueta: queda fallido con tipo human_agent ──
      m.state.reply = () => json({ error: { message: '(#10) This message is sent outside of allowed window.', code: 10, error_subcode: 2018278 } }, 400);
      const rejected = await send(await conversation(channel, 48));
      assert.equal(rejected.status, 201);
      const msg = rejected.json['message'] as { deliveryStatus: string; deliveryError: { kind: string } };
      assert.equal(msg.deliveryStatus, 'failed');
      assert.equal(msg.deliveryError.kind, 'human_agent');
      m.state.reply = () => json({ message_id: 'm1', recipient_id: 'r1' });
    }

    // ── WhatsApp y Telegram sin cambios ──
    process.env['META_HUMAN_AGENT_ENABLED'] = 'true';
    const wa = await send(await conversation('whatsapp', 30));
    assert.equal(errorCode(wa), 'WHATSAPP_WINDOW_CLOSED', 'WhatsApp sigue con su ventana de 24 h');
    m.calls.length = 0;
    m.state.reply = () => json({ ok: true, result: { message_id: 1 } });
    const tg = await send(await conversation('telegram', 30 * 24));
    assert.equal(tg.status, 201, 'Telegram no tiene ventana');
    assert.ok(m.calls.every((c) => !c.body || !('tag' in c.body)));
    const tgDetail = await fx.call(owner.token, 'GET', `/conversations/${await conversation('telegram', 1)}`);
    assert.ok(!('metaHumanAgentEnabled' in (tgDetail.json['conversation'] as Record<string, unknown>)));
  } finally {
    if (previous === undefined) delete process.env['META_HUMAN_AGENT_ENABLED'];
    else process.env['META_HUMAN_AGENT_ENABLED'] = previous;
    m.restore();
    await fx.cleanup();
  }
});

test('el script de desarrollo solo acepta una base local', async () => {
  const { isLocalDatabase } = await import('../scripts/dev-meta-window-age');
  assert.ok(isLocalDatabase('postgresql://u:p@localhost:5432/gensmart'));
  assert.ok(isLocalDatabase('postgresql://u:p@127.0.0.1:5432/gensmart'));
  assert.ok(!isLocalDatabase('postgresql://u:p@db.produccion.example.com:5432/gensmart'));
  assert.ok(!isLocalDatabase(undefined));
  assert.ok(!isLocalDatabase('no es url'));
});
