/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-48c: plantillas de WhatsApp en Ajustes de la Bandeja.
 * - Siempre: templateNameFromTitle, uniqueTemplateName, las sugeridas y el payload de edición.
 * - Con WA_TEMPLATES_DB_TEST=1: POST con título, PATCH de una rechazada, /numbers, /suggested y
 *   rejection_info desde el webhook. Nunca se llama a Meta: `fetch` hacia graph.facebook.com está reemplazado.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  WHATSAPP_SUGGESTED_TEMPLATES,
  isSuggestedTemplateName,
  suggestedLanguage,
  templateNameFromTitle,
  templateRejectionCode,
  uniqueTemplateName,
  validateTemplateDraft,
} from '@gensmart/shared';
import { buildEditPayload } from './whatsapp-templates.service';

test('templateNameFromTitle: tildes, ñ, signos, repetidos y largo', () => {
  assert.equal(templateNameFromTitle('Seguimiento de cotización'), 'seguimiento_de_cotizacion');
  assert.equal(templateNameFromTitle('Promo fin de año'), 'promo_fin_de_ano');
  assert.equal(templateNameFromTitle('  ¡Pedido   listo!! (recoger) '), 'pedido_listo_recoger');
  assert.equal(templateNameFromTitle('Ü-Ñ--É'), 'u_n_e');
  assert.equal(templateNameFromTitle('¿?¡!'), '');
  const long = templateNameFromTitle(`${'palabra '.repeat(20)}`);
  assert.ok(long.length <= 64);
  assert.ok(!long.endsWith('_'));
  assert.match(long, /^[a-z0-9_]+$/);
});

test('uniqueTemplateName agrega _2, _3… sin pasar de 64', () => {
  assert.equal(uniqueTemplateName('cita', new Set()), 'cita');
  assert.equal(uniqueTemplateName('cita', new Set(['cita'])), 'cita_2');
  assert.equal(uniqueTemplateName('cita', new Set(['cita', 'cita_2'])), 'cita_3');
  const base = 'a'.repeat(64);
  const next = uniqueTemplateName(base, new Set([base]));
  assert.equal(next.length, 64);
  assert.ok(next.endsWith('_2'));
});

test('las sugeridas pasan validateTemplateDraft', () => {
  assert.equal(WHATSAPP_SUGGESTED_TEMPLATES.length, 4);
  for (const s of WHATSAPP_SUGGESTED_TEMPLATES) {
    for (const lang of ['es', 'en'] as const) {
      const v = s[lang];
      const r = validateTemplateDraft({ name: v.name, language: lang, category: s.category, body: v.body, footer: null, examples: v.examples, buttons: v.buttons });
      assert.deepEqual(r, { ok: true }, `${s.key}/${lang}`);
      assert.ok(v.title.length <= 80);
    }
  }
  assert.equal(suggestedLanguage(null), 'es');
  assert.equal(suggestedLanguage('en'), 'en');
  assert.equal(suggestedLanguage('en-US'), 'en');
  assert.equal(suggestedLanguage('pt'), 'es');
});

test('web-72: isSuggestedTemplateName reconoce el name, el del título y el sufijo _N (todas, ES y EN)', () => {
  const expected: Record<string, [string, string]> = {
    'follow_up/es': ['retomar_conversacion', 'retomar_la_conversacion'],
    'follow_up/en': ['follow_up_conversation', 'follow_up_on_the_conversation'],
    'quote/es': ['seguimiento_cotizacion', 'seguimiento_de_cotizacion'],
    'quote/en': ['quote_follow_up', 'quote_follow_up'],
    'appointment/es': ['recordatorio_cita', 'recordatorio_de_cita'],
    'appointment/en': ['appointment_reminder', 'appointment_reminder'],
    // web-104
    'appointment_confirm/es': ['recordatorio_cita_confirmacion', 'recordatorio_de_cita_con_confirmacion'],
    'appointment_confirm/en': ['appointment_reminder_confirmation', 'appointment_reminder_with_confirmation'],
  };
  for (const s of WHATSAPP_SUGGESTED_TEMPLATES) {
    for (const lang of ['es', 'en'] as const) {
      const v = s[lang];
      const [name, fromTitle] = expected[`${s.key}/${lang}`]!;
      assert.equal(v.name, name);
      assert.equal(templateNameFromTitle(v.title), fromTitle);
      for (const n of [name, fromTitle, `${name}_2`, `${fromTitle}_2`, `${fromTitle}_13`]) assert.ok(isSuggestedTemplateName(n, v), n);
      for (const n of [`${name}_`, `${name}_x`, `${name}x`, `x_${name}`, 'pedido_listo']) assert.ok(!isSuggestedTemplateName(n, v), n);
    }
  }
  // Una sugerida no cuenta como otra
  const [followUp, quote] = WHATSAPP_SUGGESTED_TEMPLATES;
  assert.ok(!isSuggestedTemplateName('seguimiento_de_cotizacion', followUp!.es));
  assert.ok(!isSuggestedTemplateName('retomar_la_conversacion', quote!.es));
});

test('templateRejectionCode lee el código aunque venga con texto libre', () => {
  assert.equal(templateRejectionCode('TAG_CONTENT_MISMATCH'), 'TAG_CONTENT_MISMATCH');
  assert.equal(templateRejectionCode('INVALID_FORMAT — La variable está al final'), 'INVALID_FORMAT');
  assert.equal(templateRejectionCode('algo raro'), null);
  assert.equal(templateRejectionCode(null), null);
});

test('payload de edición: categoría y componentes, sin nombre ni idioma', () => {
  const p = buildEditPayload({ category: 'UTILITY', body: 'Hola {{nombre}}, gracias.', footer: 'GenSmart', examples: { nombre: 'Laura' } });
  assert.deepEqual(p, {
    category: 'UTILITY',
    parameter_format: 'named',
    components: [
      { type: 'BODY', text: 'Hola {{nombre}}, gracias.', example: { body_text_named_params: [{ param_name: 'nombre', example: 'Laura' }] } },
      { type: 'FOOTER', text: 'GenSmart' },
    ],
  });
  assert.equal('name' in p, false);
  assert.equal('language' in p, false);
});

const dbEnabled = process.env['WA_TEMPLATES_DB_TEST'] === '1';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

interface MetaCall {
  url: string;
  method: string;
  body: unknown;
}

test('ajustes de plantillas con la base', { skip: !dbEnabled }, async () => {
  delete process.env['WHATSAPP_FAKE_SEND'];
  const realFetch = globalThis.fetch;
  const metaCalls: MetaCall[] = [];
  let meta: (url: string, method: string, body: unknown) => Response = () => json({ error: { message: 'no handler' } }, 500);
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
  const { dispatchWhatsAppWebhook } = await import('../routes/whatsapp');
  const fx = await startInboxFixture('iwatpc');
  try {
    const org = await fx.makeOrg('pro');
    await fx.query(`UPDATE organizations SET settings = COALESCE(settings, '{}'::jsonb) || '{"language": "es"}'::jsonb WHERE id = $1`, [org]);
    const owner = await fx.makeUser(org, 'Camila', 'owner');
    const ana = await fx.makeUser(org, 'Ana', 'member');
    const suffix = Math.random().toString(36).slice(2, 10);
    const waba = `waba-c-${suffix}`;
    const connect = async (agent: string, wabaId: string, pn: string, phone: string | null) =>
      fx.query(
        `UPDATE agents SET channels = '["whatsapp"]'::jsonb,
           whatsapp_config = jsonb_build_object('connected', true, 'phone_number_id', $2::text, 'waba_id', $3::text,
             'access_token_encrypted', $4::text) || CASE WHEN $5::text IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('display_phone', $5::text) END
         WHERE id = $1`,
        [agent, pn, wabaId, encrypt('token-de-prueba'), phone]
      );
    const ventas = await fx.makeAgent(org, 'Agente de ventas');
    const soporte = await fx.makeAgent(org, 'Soporte');
    const otro = await fx.makeAgent(org, 'Otro número');
    await fx.makeAgent(org, 'Sin WhatsApp');
    await connect(ventas, waba, `pn-a-${suffix}`, '+57 300 555 0199');
    await connect(soporte, waba, `pn-b-${suffix}`, '+57 300 555 0200');
    await connect(otro, `waba-d-${suffix}`, `pn-c-${suffix}`, null);
    const otherOrg = await fx.makeOrg('pro');
    const foreign = await fx.makeAgent(otherOrg, 'Ajeno');
    await connect(foreign, waba, `pn-x-${suffix}`, '+1 555');
    // las listas no sincronizan con Meta en este test
    await fx.query(
      `INSERT INTO whatsapp_templates (organization_id, waba_id, meta_template_id, name, language, category, status, source, last_synced_at)
       VALUES ($1, $2, 'seed', 'semilla', 'en', 'UTILITY', 'APPROVED', 'meta', NOW()),
              ($1, $3, 'seed-d', 'semilla', 'en', 'UTILITY', 'APPROVED', 'meta', NOW())`,
      [org, waba, `waba-d-${suffix}`]
    );

    // ── /numbers: sharesWabaWith, display_phone pedido a Meta una vez y otra organización fuera ──
    meta = (url) => (url.includes(`/pn-c-${suffix}?fields=display_phone_number`) ? json({ display_phone_number: '+57 311 000 0000', verified_name: 'X' }) : json({}, 404));
    await redis.del(`wa:display-phone:${otro}`);
    const nums = await fx.call(ana.token, 'GET', '/whatsapp/templates/numbers');
    assert.equal(nums.status, 200);
    const numbers = nums.json['numbers'] as Array<{ agentId: string; agentName: string; displayPhone: string | null; sharesWabaWith: string[] }>;
    assert.deepEqual(numbers.map((n) => n.agentName), ['Agente de ventas', 'Otro número', 'Soporte']);
    assert.ok(!numbers.some((n) => n.agentId === foreign), 'otra organización no aparece');
    const byName = new Map(numbers.map((n) => [n.agentName, n]));
    assert.deepEqual(byName.get('Agente de ventas')!.sharesWabaWith, ['Soporte']);
    assert.deepEqual(byName.get('Otro número')!.sharesWabaWith, []);
    assert.equal(byName.get('Otro número')!.displayPhone, '+57 311 000 0000');
    const cached = await fx.query<{ p: string }>(`SELECT whatsapp_config->>'display_phone' AS p FROM agents WHERE id = $1`, [otro]);
    assert.equal(cached.rows[0]!.p, '+57 311 000 0000', 'queda guardado');

    // ── web-51: /whatsapp/status devuelve lo guardado sin preguntar a Meta; el nombre verificado también se guarda ──
    const verified = await fx.query<{ n: string }>(`SELECT whatsapp_config->>'verified_name' AS n FROM agents WHERE id = $1`, [otro]);
    assert.equal(verified.rows[0]!.n, 'X', 'el nombre verificado queda guardado con el número');
    metaCalls.length = 0;
    const st = await fx.call(ana.token, 'GET', `/whatsapp/status/${otro}`);
    assert.equal(st.status, 200);
    assert.equal(st.json['displayPhone'], '+57 311 000 0000');
    assert.equal(st.json['verifiedName'], 'X');
    assert.equal(metaCalls.length, 0, 'con lo guardado no se llama a Meta');
    const { phoneIdentityConfig } = await import('./whatsapp-templates.service');
    assert.deepEqual(phoneIdentityConfig('+57 300', 'Floristería Ana'), { display_phone: '+57 300', verified_name: 'Floristería Ana' });
    assert.deepEqual(phoneIdentityConfig(null, null), {}, 'lo que no se conoce no se guarda');

    // ── POST con título: el nombre sale del título y se numera si ya existe ──
    let seq = 0;
    metaCalls.length = 0;
    meta = (_url, method) => (method === 'POST' ? json({ id: `mt-${++seq}-${suffix}`, status: 'PENDING', category: 'UTILITY' }) : json({}));
    const draft = {
      agentId: ventas,
      name: '',
      title: 'Pedido listo para recoger',
      language: 'es',
      category: 'UTILITY',
      body: 'Hola {{nombre}}, tu pedido está listo. ¡Gracias!',
      examples: { nombre: 'Laura' },
    };
    const c1 = await fx.call(owner.token, 'POST', '/whatsapp/templates', draft);
    assert.equal(c1.status, 201);
    const t1 = c1.json['template'] as { id: string; name: string; title: string; createdByName: string };
    assert.equal(t1.name, 'pedido_listo_para_recoger');
    assert.equal(t1.title, 'Pedido listo para recoger');
    assert.equal(t1.createdByName, 'Camila');
    assert.equal((metaCalls[0]!.body as { name: string }).name, 'pedido_listo_para_recoger');
    const c2 = await fx.call(owner.token, 'POST', '/whatsapp/templates', draft);
    assert.equal((c2.json['template'] as { name: string }).name, 'pedido_listo_para_recoger_2');
    assert.equal((await fx.call(owner.token, 'POST', '/whatsapp/templates', { ...draft, title: 'x'.repeat(81) })).status, 400);

    // ── PATCH: solo rechazadas, payload a Meta y vuelve a PENDING ──
    const notEditable = await fx.call(owner.token, 'PATCH', `/whatsapp/templates/${t1.id}`, { category: 'UTILITY', body: 'Hola {{nombre}}, listo. Gracias.', examples: { nombre: 'Laura' } });
    assert.equal(notEditable.status, 409);
    assert.equal(errorCode(notEditable), 'TEMPLATE_NOT_EDITABLE');
    // rechazo por el webhook, con rejection_info
    await dispatchWhatsAppWebhook({
      entry: [
        {
          id: waba,
          changes: [
            {
              field: 'message_template_status_update',
              value: {
                event: 'REJECTED',
                message_template_id: `mt-1-${suffix}`,
                reason: 'TAG_CONTENT_MISMATCH',
                rejection_info: { reason: 'The content does not match the category', recommendation: 'Remove the promotion' },
              },
            },
          ],
        },
      ],
    });
    const listed = await fx.call(owner.token, 'GET', `/whatsapp/templates?agentId=${ventas}`);
    const rejected = (listed.json['templates'] as Array<{ id: string; status: string; rejectionInfo: unknown; rejectedReason: string }>).find((x) => x.id === t1.id)!;
    assert.equal(rejected.status, 'REJECTED');
    assert.deepEqual(rejected.rejectionInfo, { reason: 'The content does not match the category', recommendation: 'Remove the promotion' });
    assert.match(rejected.rejectedReason, /^TAG_CONTENT_MISMATCH/);
    const note = await fx.query<{ title: string; data: { agentId: string; templateId: string } }>(
      `SELECT title, data FROM notifications WHERE organization_id = $1 AND type = 'template_status'`,
      [org]
    );
    assert.match(note.rows[0]!.title, /Pedido listo para recoger/, 'la notificación usa el título');
    assert.equal(note.rows[0]!.data.agentId, ventas);
    assert.equal(note.rows[0]!.data.templateId, t1.id);

    assert.equal((await fx.call(ana.token, 'PATCH', `/whatsapp/templates/${t1.id}`, {})).status, 403);
    const invalid = await fx.call(owner.token, 'PATCH', `/whatsapp/templates/${t1.id}`, { category: 'UTILITY', body: '{{nombre}} hola', examples: { nombre: 'L' } });
    assert.equal(errorCode(invalid), 'TEMPLATE_INVALID');
    metaCalls.length = 0;
    meta = (_url, method) => (method === 'POST' ? json({ success: true }) : json({}));
    const edit = { title: 'Pedido listo', category: 'UTILITY', body: 'Hola {{nombre}}, tu pedido ya está listo. Gracias.', footer: 'Tienda', examples: { nombre: 'Laura' } };
    const patched = await fx.call(owner.token, 'PATCH', `/whatsapp/templates/${t1.id}`, edit);
    assert.equal(patched.status, 200);
    assert.equal(metaCalls.length, 1);
    assert.equal(metaCalls[0]!.url, `https://graph.facebook.com/v22.0/mt-1-${suffix}`);
    assert.equal(metaCalls[0]!.method, 'POST');
    assert.deepEqual(metaCalls[0]!.body, buildEditPayload(edit));
    const after = await fx.query<{ status: string; rejected_reason: string | null; rejection_info: unknown; title: string; name: string; body_text: string }>(
      'SELECT status, rejected_reason, rejection_info, title, name, body_text FROM whatsapp_templates WHERE id = $1',
      [t1.id]
    );
    assert.deepEqual(after.rows[0], {
      status: 'PENDING',
      rejected_reason: null,
      rejection_info: null,
      title: 'Pedido listo',
      name: 'pedido_listo_para_recoger',
      body_text: edit.body,
    });

    // ── /suggested: crea las que faltan, exists, sigue si una falla y respeta el límite ──
    const lst = await fx.call(owner.token, 'GET', `/whatsapp/templates?agentId=${ventas}`);
    const sug = lst.json['suggested'] as Array<{ key: string; name: string; exists: boolean; language: string }>;
    assert.deepEqual(sug.map((s) => [s.key, s.name, s.exists, s.language]), [
      ['follow_up', 'retomar_conversacion', false, 'es'],
      ['quote', 'seguimiento_cotizacion', false, 'es'],
      ['appointment', 'recordatorio_cita', false, 'es'],
      ['appointment_confirm', 'recordatorio_cita_confirmacion', false, 'es'],
    ]);
    assert.equal((await fx.call(ana.token, 'POST', '/whatsapp/templates/suggested', { agentId: ventas })).status, 403);
    metaCalls.length = 0;
    meta = (_url, method, body) => {
      if (method !== 'POST') return json({});
      if ((body as { name: string }).name === 'seguimiento_cotizacion') return json({ error: { code: 100, message: 'Invalid', error_user_msg: 'Ya existe' } }, 400);
      return json({ id: `mt-s-${++seq}-${suffix}`, status: 'PENDING', category: 'UTILITY' });
    };
    const s1 = await fx.call(owner.token, 'POST', '/whatsapp/templates/suggested', { agentId: ventas });
    assert.equal(s1.status, 201);
    assert.deepEqual((s1.json['created'] as Array<{ name: string; title: string }>).map((x) => [x.name, x.title]), [
      ['retomar_conversacion', 'Retomar la conversación'],
      ['recordatorio_cita', 'Recordatorio de cita'],
    ]);
    assert.deepEqual(s1.json['skipped'], [{ key: 'quote', reason: 'error', code: 'META_REJECTED' }]);
    const again = await fx.call(owner.token, 'POST', '/whatsapp/templates/suggested', { agentId: ventas, keys: ['follow_up'] });
    assert.deepEqual(again.json, { created: [], skipped: [{ key: 'follow_up', reason: 'exists' }] });
    const lst2 = await fx.call(owner.token, 'GET', `/whatsapp/templates?agentId=${ventas}`);
    assert.deepEqual((lst2.json['suggested'] as Array<{ exists: boolean }>).map((s) => s.exists), [true, false, true, false]);

    // web-72: una creada antes con el nombre del título ("Usar esta" viejo) también es "Ya la tienes"
    const byTitle = await fx.call(owner.token, 'POST', '/whatsapp/templates', {
      agentId: ventas, name: '', title: 'Seguimiento de cotización', language: 'es', category: 'UTILITY',
      body: WHATSAPP_SUGGESTED_TEMPLATES[1]!.es.body, examples: WHATSAPP_SUGGESTED_TEMPLATES[1]!.es.examples,
    });
    assert.equal((byTitle.json['template'] as { name: string }).name, 'seguimiento_de_cotizacion');
    const lst3 = await fx.call(owner.token, 'GET', `/whatsapp/templates?agentId=${ventas}`);
    assert.deepEqual((lst3.json['suggested'] as Array<{ exists: boolean }>).map((s) => s.exists), [true, true, true, false]);
    const again2 = await fx.call(owner.token, 'POST', '/whatsapp/templates/suggested', { agentId: ventas, keys: ['quote'] });
    assert.deepEqual(again2.json, { created: [], skipped: [{ key: 'quote', reason: 'exists' }] });
    // "Usar esta" nuevo: manda el name de la sugerida; si ya se usó (aunque esté borrada) sale con _2
    await fx.query(`UPDATE whatsapp_templates SET status = 'DELETED' WHERE organization_id = $1 AND name = 'recordatorio_cita' AND waba_id IN (SELECT waba_id FROM whatsapp_templates WHERE name = 'retomar_conversacion' AND organization_id = $1)`, [org]);
    const reuse = await fx.call(owner.token, 'POST', '/whatsapp/templates', {
      agentId: ventas, name: 'recordatorio_cita', title: 'Recordatorio de cita', language: 'es', category: 'UTILITY',
      body: WHATSAPP_SUGGESTED_TEMPLATES[2]!.es.body, examples: WHATSAPP_SUGGESTED_TEMPLATES[2]!.es.examples,
    });
    assert.equal((reuse.json['template'] as { name: string }).name, 'recordatorio_cita_2');

    // el límite de 20 por hora: con 19 usadas sale una y la otra queda con TEMPLATE_CREATE_LIMIT
    const hourKey = `wa:tpl:create:${org}:${Math.floor(Date.now() / 3_600_000)}`;
    await redis.set(hourKey, '19', 'EX', 3600);
    const s2 = await fx.call(owner.token, 'POST', '/whatsapp/templates/suggested', { agentId: otro });
    assert.equal((s2.json['created'] as unknown[]).length, 1);
    assert.deepEqual(s2.json['skipped'], [
      { key: 'quote', reason: 'error', code: 'TEMPLATE_CREATE_LIMIT' },
      { key: 'appointment', reason: 'error', code: 'TEMPLATE_CREATE_LIMIT' },
    ]);
    await redis.del(hourKey);
  } finally {
    globalThis.fetch = realFetch;
    await fx.query(`DELETE FROM whatsapp_templates WHERE organization_id IN (SELECT id FROM organizations WHERE slug LIKE 'iwatpc-%')`).catch(() => undefined);
    await fx.cleanup();
    redis.disconnect();
  }
});
