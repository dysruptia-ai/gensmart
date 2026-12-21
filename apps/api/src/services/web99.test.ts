/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-99: seguimiento proactivo, parte 2 (B4 + B5 + ajustes de web-98).
 * - Siempre: interruptor global (ajuste), ciclos, tope mensual, variables de la plantilla, opt-out por botón,
 *   parser de la decisión con plantilla, sugerir objetivo y revisión del código (refactor, simulador, rutas).
 * - Con WEB99_DB_TEST=1: base local. Cola, IA y Meta simuladas: nunca llama a un modelo ni a Meta.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { extractTemplateBody, isOptOutButtonText, type MetaTemplateComponent } from '@gensmart/shared';
import {
  PROACTIVE_MONTHLY_CAP,
  buildDecisionPrompt,
  cyclePositionFrom,
  fillProactiveTemplateValues,
  followupJobId,
  hardRuleReason,
  isAutoTemplateVariable,
  parseDecision,
  type RunDeps,
} from './proactive-followup.service';
import { inferCategory } from './platform-settings.service';
import { parseObjectiveSuggestion } from './proactive-objective.service';

const src = (p: string): string => readFileSync(join(__dirname, '..', p), 'utf8');
const root = (p: string): string => readFileSync(join(__dirname, '..', '..', '..', '..', p), 'utf8');

// ── Interruptor global ──
test('interruptor global: ajuste de plataforma, sin la variable de entorno', () => {
  assert.equal(inferCategory('proactive_followups_enabled'), 'features');
  const svc = src('services/proactive-followup.service.ts');
  assert.match(svc, /getSettingValue\(PROACTIVE_GLOBAL_SETTING_KEY\)/);
  assert.equal(/process\.env\['PROACTIVE_FOLLOWUPS_ENABLED'\]/.test(svc), false);
  assert.equal(/PROACTIVE_FOLLOWUPS_ENABLED/.test(src('config/env.ts')), false);
  assert.equal(/PROACTIVE_FOLLOWUPS_ENABLED/.test(root('.env.example')), false);
  // programar, worker (evaluación) y barrido leen el ajuste
  assert.match(svc, /export async function onAgentReplied[\s\S]{0,400}await isProactiveFollowupsEnabled\(\)/);
  assert.match(svc, /export async function evaluateFollowup[\s\S]{0,3000}await isProactiveFollowupsEnabled\(\)/);
  assert.match(svc, /export async function sweepDueFollowups[\s\S]{0,300}await isProactiveFollowupsEnabled\(\)/);
  // guardar el ajuste invalida su caché
  assert.match(src('services/platform-settings.service.ts'), /export async function setSettingValue[\s\S]*?redis\.del\(`\$\{CACHE_PREFIX\}\$\{key\}`\)/);
  const mig = src('db/migrations/115_proactive-cycles-global-switch.sql');
  assert.match(mig, /'proactive_followups_enabled', 'false'/);
  assert.match(mig, /ON agent_followups \(conversation_id, cycle, attempt\) WHERE status <> 'cancelled'/);
});

test('reglas duras nuevas: global_off y monthly_cap', () => {
  const now = new Date('2026-12-21T15:00:00Z');
  const ok = {
    conv_status: 'active', snoozed_until: null, human_active_until: null, handoff_active: false, inbox_paused_at: null,
    opted_out_at: null, last_role: 'assistant', agent_status: 'active', planAllows: true, enabled: true, channel: 'whatsapp', attempt: 1,
  };
  assert.equal(hardRuleReason(ok, now), null);
  assert.equal(hardRuleReason({ ...ok, globalEnabled: false }, now), 'global_off');
  assert.equal(hardRuleReason({ ...ok, globalEnabled: false, planAllows: false }, now), 'plan');
  assert.equal(hardRuleReason({ ...ok, sentLast30d: PROACTIVE_MONTHLY_CAP - 1 }, now), null);
  assert.equal(hardRuleReason({ ...ok, sentLast30d: PROACTIVE_MONTHLY_CAP }, now), 'monthly_cap');
  assert.equal(PROACTIVE_MONTHLY_CAP, 6);
});

// ── Ciclos ──
test('ciclos: 3 intentos por ciclo de silencio; el cliente escribe → ciclo nuevo', () => {
  const t = (iso: string) => new Date(iso);
  assert.deepEqual(cyclePositionFrom(null, t('2026-12-01T10:00:00Z')), { cycle: 1, attempt: 1, previousAttemptAt: null });
  const last = { cycle: 1, attempt: 2, at: t('2026-12-02T10:00:00Z') };
  // sin mensaje del cliente después: sigue el ciclo
  assert.deepEqual(cyclePositionFrom(last, t('2026-12-01T10:00:00Z')), { cycle: 1, attempt: 3, previousAttemptAt: last.at });
  // ya hubo 3: no queda nada (attempt 4 > máximo)
  assert.equal(cyclePositionFrom({ ...last, attempt: 3 }, t('2026-12-01T10:00:00Z')).attempt, 4);
  // el cliente escribió después del último intento: ciclo nuevo desde el 1
  assert.deepEqual(cyclePositionFrom({ ...last, attempt: 3 }, t('2026-12-20T10:00:00Z')), { cycle: 2, attempt: 1, previousAttemptAt: null });
  // jobId: el ciclo 1 conserva el formato de web-98; los demás llevan el ciclo
  assert.equal(followupJobId('c1', 2), 'agent-followup-c1-2');
  assert.equal(followupJobId('c1', 2, 3), 'agent-followup-c1-c3-2');
  assert.equal(followupJobId('c1', 2, 3).includes(':'), false);
});

// ── Plantilla del intento 3 ──
test('variables de la plantilla: nombre, agente y empresa automáticos; las demás de la IA, validadas', () => {
  const ctx = { contactName: 'Laura Gómez', agentName: 'Camila', orgName: 'Tienda Aurora', language: 'es' };
  assert.deepEqual(fillProactiveTemplateValues(['nombre', 'agente', 'empresa'], ctx, null), {
    ok: true,
    values: { nombre: 'Laura', agente: 'Camila', empresa: 'Tienda Aurora' },
  });
  // sin nombre (o un teléfono como nombre): "cliente" / "there"
  assert.equal((fillProactiveTemplateValues(['nombre'], { ...ctx, contactName: null }, null) as { values: Record<string, string> }).values['nombre'], 'cliente');
  assert.equal((fillProactiveTemplateValues(['nombre'], { ...ctx, contactName: '+57 300 111 2233' }, null) as { values: Record<string, string> }).values['nombre'], 'cliente');
  assert.equal(
    (fillProactiveTemplateValues(['first_name'], { ...ctx, contactName: '', language: 'en' }, null) as { values: Record<string, string> }).values['first_name'],
    'there'
  );
  // sin nombre de organización: el del agente
  assert.equal((fillProactiveTemplateValues(['company'], { ...ctx, orgName: null }, null) as { values: Record<string, string> }).values['company'], 'Camila');
  // variables propias: de template_vars, validadas con templateParamValueError
  assert.deepEqual(fillProactiveTemplateValues(['nombre', 'fecha'], ctx, { fecha: 'jueves 10:00' }), {
    ok: true,
    values: { nombre: 'Laura', fecha: 'jueves 10:00' },
  });
  assert.deepEqual(fillProactiveTemplateValues(['fecha'], ctx, {}), { ok: false, param: 'fecha', reason: 'param_empty' });
  assert.equal(isAutoTemplateVariable('agent_name'), true);
  assert.equal(isAutoTemplateVariable('fecha'), false);
});

test('decisión con plantilla: el mensaje puede ir vacío y vienen template_vars; el prompt las pide', () => {
  const raw = JSON.stringify({ should_send: true, stage: 'booking', reason: 'pending', message: '', customer_said_when: null, opted_out: false, template_vars: { fecha: 'lunes' } });
  assert.equal(parseDecision(raw), null, 'texto libre sin mensaje: inválido (como en web-98)');
  assert.deepEqual(parseDecision(raw, { template: true })?.template_vars, { fecha: 'lunes' });
  const p = buildDecisionPrompt({
    agentPrompt: 'x', objective: 'scheduling', attempt: 3, channel: 'whatsapp', windowOpen: false, localTime: 'now', history: [],
    template: { body: 'Hola {{nombre}}, tu cita del {{fecha}}', aiVariables: ['fecha'] },
  });
  assert.match(p.system, /template_vars/);
  assert.match(p.system, /fecha/);
  assert.match(p.user, /Template body:/);
});

test('opt-out por botón: solo un "no" claro', () => {
  for (const yes of ['No', 'No, gracias', 'No gracias', 'No me interesa', 'Ya no me interesa', 'STOP', 'Stop!', 'No quiero recibir más mensajes', 'Darme de baja', 'No thanks', 'Not interested', 'No more messages']) {
    assert.equal(isOptOutButtonText(yes), true, yes);
  }
  for (const no of ['Sí, me interesa', 'Quiero más información', 'Notificarme', 'No sé', 'Ahora no puedo', 'Confirmar', '', null]) {
    assert.equal(isOptOutButtonText(no), false, String(no));
  }
  const wa = src('routes/whatsapp.ts');
  const hook = wa.indexOf('handleProactiveButtonReply({');
  const skip = wa.indexOf("Skipping unsupported message type");
  assert.ok(hook > 0 && hook < skip, 'el gancho va antes de omitir los tipos no soportados (el flujo normal no cambia)');
});

test('sugerir objetivo: JSON validado', () => {
  assert.deepEqual(parseObjectiveSuggestion('{"objective":"scheduling","why":"Agenda citas de la clínica."}'), {
    objective: 'scheduling',
    why: 'Agenda citas de la clínica.',
  });
  assert.equal(parseObjectiveSuggestion('{"objective":"x","why":"y"}'), null);
  assert.equal(parseObjectiveSuggestion('nada'), null);
});

test('código: refactor de plantillas, simulador con el mismo servicio, rutas', () => {
  const tpl = src('services/whatsapp-templates.service.ts');
  assert.match(tpl, /export async function deliverTemplate\(/);
  assert.match(tpl, /export async function sendTemplateToConversation[\s\S]*?actor: \{ type: 'user', userId \}/);
  const svc = src('services/proactive-followup.service.ts');
  // el worker y el simulador usan evaluateFollowup; la evaluación no escribe
  assert.match(svc, /export async function runFollowup[\s\S]*?await evaluateFollowup\(/);
  assert.match(svc, /export async function simulateFollowup[\s\S]*?await evaluateFollowup\([^)]*simulate: true/);
  const evalStart = svc.indexOf('export async function evaluateFollowup');
  const evalCode = svc.slice(evalStart, svc.indexOf('export async function runFollowup'));
  assert.equal(/INSERT INTO|UPDATE agent_followups|UPDATE contacts|deps\.send|deliverTemplate\(/.test(evalCode), false, 'la evaluación no escribe ni envía');
  // el intento 3 ya no queda en template_pending_web99
  assert.equal(/template_pending_web99/.test(svc), false);
  const agents = src('routes/agents.ts');
  for (const r of ["'/:id/proactive/suggest-objective'", "'/:id/proactive/simulate'", "'/:id/proactive/conversations'", "'/:id/proactive/metrics'"]) {
    assert.ok(agents.includes(r), r);
  }
  assert.ok(src('routes/conversations.ts').includes("'/:id/proactive/cancel'"));
  assert.ok(src('routes/contacts.ts').includes("'/:id/proactive-opt-out'"));
});

// ── Con la base ──
const dbEnabled = process.env['WEB99_DB_TEST'] === '1';

test('web-99 con la base', { skip: !dbEnabled }, async (t) => {
  // Meta simulada: todo lo que vaya a graph.facebook.com (sin el modo falso de WhatsApp, para ver el payload)
  const prevFake = process.env['WHATSAPP_FAKE_SEND'];
  delete process.env['WHATSAPP_FAKE_SEND'];
  const realFetch = globalThis.fetch;
  const metaCalls: Array<{ url: string; body: unknown }> = [];
  let wamidSeq = 0;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://graph.facebook.com/')) {
      metaCalls.push({ url, body: init?.body ? (JSON.parse(String(init.body)) as unknown) : undefined });
      wamidSeq += 1;
      return new Response(JSON.stringify({ messages: [{ id: `wamid.W99.${wamidSeq}` }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return realFetch(input, init);
  }) as typeof fetch;

  const { startInboxFixture, errorCode } = await import('./inbox-test-fixture');
  const svc = await import('./proactive-followup.service');
  const settings = await import('./platform-settings.service');
  const objective = await import('./proactive-objective.service');
  const { deliverTemplate } = await import('./whatsapp-templates.service');
  const { encrypt } = await import('../config/encryption');
  const { redis } = await import('../config/redis');
  const { dispatchWhatsAppWebhook } = await import('../routes/whatsapp');
  const fx = await startInboxFixture('iweb99');
  const q = fx.query;

  const jobs = new Map<string, string>();
  svc.setFollowupQueueForTests({
    add: async (jobId, followupId) => {
      jobs.set(jobId, followupId);
    },
    remove: async (jobId) => {
      jobs.delete(jobId);
    },
  });

  let decision = '';
  let decideCalls = 0;
  let paymentMissing: boolean | null = null;
  const sent: string[] = [];
  const deps: RunDeps = {
    now: () => new Date(),
    decide: async () => {
      decideCalls += 1;
      return { content: decision, usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120, costUsd: 0.0002 }, finishReason: 'stop' } as unknown as Awaited<
        ReturnType<RunDeps['decide']>
      >;
    },
    send: async (_conv, _id, _agent, text) => {
      sent.push(text);
      return null;
    },
    paymentMissing: async () => paymentMissing,
  };
  const realDecide = svc.defaultRunDeps.decide;
  svc.defaultRunDeps.decide = deps.decide;

  const prevGlobal = await q<{ value: string }>(`SELECT value FROM platform_settings WHERE key = 'proactive_followups_enabled'`);
  const month = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
  const redisKeys: string[] = [];
  const templateOrgs: string[] = [];
  const sendDecision = (extra: Record<string, unknown> = {}) =>
    JSON.stringify({ should_send: true, stage: 'x', reason: 'y', message: 'Hola, ¿seguimos?', customer_said_when: null, opted_out: false, ...extra });

  try {
    const proOrg = await fx.makeOrg('pro');
    const starterOrg = await fx.makeOrg('starter');
    templateOrgs.push(proOrg);
    await q(`UPDATE organizations SET name = 'Tienda Aurora' WHERE id = $1`, [proOrg]);
    redisKeys.push(`usage:${proOrg}:${month}:messages`, `usage:${proOrg}:${month}:whatsapp_messages`);
    const owner = await fx.makeUser(proOrg, 'Duena', 'owner');
    const member = await fx.makeUser(proOrg, 'Asesor', 'member');
    const starterOwner = await fx.makeUser(starterOrg, 'Otra', 'owner');
    const agent = await fx.makeAgent(proOrg, 'Camila');
    const starterAgent = await fx.makeAgent(starterOrg);
    const suffix = Math.random().toString(36).slice(2, 10);
    const waba = `waba-w99-${suffix}`;
    const pn = `pn-w99-${suffix}`;
    await q(
      `UPDATE agents SET status = 'active', system_prompt = 'Agenda citas para la clínica.',
         whatsapp_config = jsonb_build_object('connected', true, 'phone_number_id', $2::text, 'waba_id', $3::text, 'access_token_encrypted', $4::text)
       WHERE id = $1`,
      [agent, pn, waba, encrypt('token-de-prueba')]
    );
    await q(`UPDATE agents SET status = 'active' WHERE id = $1`, [starterAgent]);

    /** Una plantilla aprobada (con botón "No, gracias" de respuesta rápida). */
    const makeTemplate = async (name: string, body: string, status = 'APPROVED'): Promise<string> => {
      const components: MetaTemplateComponent[] = [
        { type: 'BODY', text: body },
        { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Sí, sigamos' }, { type: 'QUICK_REPLY', text: 'No, gracias' }] },
      ];
      const { bodyText, params } = extractTemplateBody(components, 'NAMED');
      const r = await q<{ id: string }>(
        `INSERT INTO whatsapp_templates (organization_id, waba_id, meta_template_id, name, language, category, status, parameter_format, components, body_text, params, source)
         VALUES ($1, $2, $3, $4, 'es', 'UTILITY', $5, 'NAMED', $6::jsonb, $7, $8::jsonb, 'gensmart') RETURNING id`,
        [proOrg, waba, `mt-${name}-${suffix}`, name, status, JSON.stringify(components), bodyText, JSON.stringify(params)]
      );
      return r.rows[0]!.id;
    };
    const tplId = await makeTemplate(`retomar_${suffix}`, 'Hola {{nombre}}, soy {{agente}} de {{empresa}}. ¿Seguimos por aquí?');
    const setConfig = async (cfg: Record<string, unknown>, ag = agent): Promise<void> => {
      await q(`UPDATE agents SET proactive_config = $2::jsonb WHERE id = $1`, [
        ag,
        JSON.stringify({ enabled: true, objective: 'other', preset: 'other', quiet_hours: { start: '00:00', end: '00:00' }, ...cfg }),
      ]);
    };
    await setConfig({ template_id: tplId });
    await setConfig({}, starterAgent);

    /** WhatsApp: el cliente escribió hace `hoursAgo` y el agente respondió después. */
    const waConv = async (hoursAgo: number): Promise<string> => {
      const id = await fx.makeConversation(proOrg, agent);
      await q(`UPDATE conversations SET channel = 'whatsapp', channel_metadata = jsonb_build_object('wa_from', '573001112233') WHERE id = $1`, [id]);
      await q(`UPDATE contacts SET phone = '573001112233', name = 'Laura Gómez' WHERE id = (SELECT contact_id FROM conversations WHERE id = $1)`, [id]);
      await q(`UPDATE messages SET created_at = NOW() - make_interval(hours => $2) WHERE conversation_id = $1`, [id, hoursAgo]);
      await q(`INSERT INTO messages (conversation_id, role, content, created_at) VALUES ($1, 'assistant', 'Te cuento', NOW() - make_interval(hours => $2) + interval '1 minute')`, [
        id,
        hoursAgo,
      ]);
      return id;
    };
    /** Un intento 3 por plantilla, vencido. */
    const dueTemplateAttempt = async (conv: string): Promise<string> => {
      const r = await q<{ id: string }>(
        `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, attempt, status, scheduled_for, channel, kind)
         VALUES ($1, $2, $3, 3, 'scheduled', NOW() - interval '1 minute', 'whatsapp', 'template') RETURNING id`,
        [proOrg, agent, conv]
      );
      return r.rows[0]!.id;
    };
    const followup = async (id: string) =>
      (await q<{ status: string; reason: string | null; message_id: string | null }>('SELECT status, reason, message_id FROM agent_followups WHERE id = $1', [id]))
        .rows[0]!;

    await t.test('interruptor global: lee el ajuste, la caché se invalida al guardar, apagado → global_off', async () => {
      await settings.setSettingValue('proactive_followups_enabled', 'true', owner.id);
      assert.equal(await svc.isProactiveFollowupsEnabled(), true);
      assert.equal(await redis.get('platform_setting:proactive_followups_enabled'), 'true', 'queda en caché');
      await settings.setSettingValue('proactive_followups_enabled', 'false', owner.id);
      assert.equal(await redis.get('platform_setting:proactive_followups_enabled'), null, 'guardar invalida la caché');
      assert.equal(await svc.isProactiveFollowupsEnabled(), false, 'apagado de inmediato');
      // sin valor = apagado
      await settings.setSettingValue('proactive_followups_enabled', '', owner.id);
      assert.equal(await svc.isProactiveFollowupsEnabled(), false);
      const audit = await q<{ updated_by: string }>(`SELECT updated_by FROM platform_settings WHERE key = 'proactive_followups_enabled'`);
      assert.equal(audit.rows[0]!.updated_by, owner.id, 'queda registrado quién lo cambió');

      // apagado: lo programado no se borra; al vencer queda skipped global_off (sin IA)
      await settings.setSettingValue('proactive_followups_enabled', 'false', owner.id);
      const conv = await waConv(1);
      const r = await q<{ id: string }>(
        `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, attempt, status, scheduled_for, channel)
         VALUES ($1, $2, $3, 1, 'scheduled', NOW() - interval '1 minute', 'whatsapp') RETURNING id`,
        [proOrg, agent, conv]
      );
      const calls = decideCalls;
      assert.equal(await svc.runFollowup(r.rows[0]!.id, deps), 'skipped');
      assert.equal((await followup(r.rows[0]!.id)).reason, 'global_off');
      assert.equal(decideCalls, calls);
      // el barrido también
      const r2 = await q<{ id: string }>(
        `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, attempt, status, scheduled_for, channel)
         VALUES ($1, $2, $3, 2, 'scheduled', NOW() - interval '5 minutes', 'whatsapp') RETURNING id`,
        [proOrg, agent, conv]
      );
      await svc.sweepDueFollowups(async () => false, deps);
      assert.equal((await followup(r2.rows[0]!.id)).reason, 'global_off');
      await settings.setSettingValue('proactive_followups_enabled', 'true', owner.id);
    });

    await t.test('Admin: solo superadmin cambia el ajuste; solo true/false', async () => {
      const express = (await import('express')).default;
      const adminRouter = (await import('../routes/admin')).default;
      const { errorHandler } = await import('../middleware/errorHandler');
      const { generateAccessToken } = await import('../config/jwt');
      const app = express();
      app.use(express.json());
      app.use('/api/admin', adminRouter);
      app.use(errorHandler);
      const server = app.listen(0);
      try {
        const port = (server.address() as { port: number }).port;
        const put = (token: string, value: string) =>
          fetch(`http://127.0.0.1:${port}/api/admin/settings/proactive_followups_enabled`, {
            method: 'PUT',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ value }),
          });
        const superToken = generateAccessToken({ userId: owner.id, orgId: proOrg, role: 'owner', email: 'su@example.com', isSuperAdmin: true });
        assert.equal((await put(owner.token, 'false')).status, 403, 'un owner que no es superadmin no puede');
        assert.equal(await svc.isProactiveFollowupsEnabled(), true);
        assert.equal((await put(superToken, 'quizas')).status, 400);
        assert.equal((await put(superToken, 'false')).status, 200);
        assert.equal(await svc.isProactiveFollowupsEnabled(), false);
        assert.equal((await put(superToken, 'true')).status, 200);
        assert.equal(await svc.isProactiveFollowupsEnabled(), true);
      } finally {
        server.close();
      }
    });

    await t.test('deliverTemplate con actor agent: assistant + proactive, uso contado', async () => {
      const conv = await waConv(48);
      const before = Number((await redis.get(`usage:${proOrg}:${month}:messages`)) ?? 0);
      const beforeWa = Number((await redis.get(`usage:${proOrg}:${month}:whatsapp_messages`)) ?? 0);
      const res = await deliverTemplate({
        organizationId: proOrg,
        conversationId: conv,
        templateId: tplId,
        params: { nombre: 'Laura', agente: 'Camila', empresa: 'Tienda Aurora' },
        actor: { type: 'agent', followupId: '00000000-0000-0000-0000-000000000099', attempt: 3 },
      });
      assert.equal(res.message.role, 'assistant');
      assert.deepEqual(res.message.metadata['proactive'], { attempt: 3, followupId: '00000000-0000-0000-0000-000000000099' });
      assert.equal((res.message.metadata['template'] as { id: string }).id, tplId);
      assert.equal(res.message.metadata['sentBy'], undefined);
      assert.equal(res.message.content, 'Hola Laura, soy Camila de Tienda Aurora. ¿Seguimos por aquí?');
      assert.equal(Number(await redis.get(`usage:${proOrg}:${month}:messages`)), before + 1);
      assert.equal(Number(await redis.get(`usage:${proOrg}:${month}:whatsapp_messages`)), beforeWa + 1);
      const saved = await q<{ role: string; external_id: string }>('SELECT role, external_id FROM messages WHERE id = $1', [res.message.id]);
      assert.equal(saved.rows[0]!.role, 'assistant');
      assert.match(saved.rows[0]!.external_id, /^wamid\.W99\./);
    });

    await t.test('intento 3: envía la plantilla con las variables llenas', async () => {
      const conv = await waConv(72);
      const id = await dueTemplateAttempt(conv);
      decision = sendDecision({ message: '' });
      metaCalls.length = 0;
      assert.equal(await svc.runFollowup(id, deps), 'sent');
      const row = await followup(id);
      assert.equal(row.status, 'sent');
      const msg = await q<{ role: string; content: string; metadata: Record<string, unknown> }>('SELECT role, content, metadata FROM messages WHERE id = $1', [row.message_id]);
      assert.equal(msg.rows[0]!.role, 'assistant');
      assert.equal(msg.rows[0]!.content, 'Hola Laura, soy Camila de Tienda Aurora. ¿Seguimos por aquí?');
      assert.deepEqual((msg.rows[0]!.metadata['proactive'] as { attempt: number }).attempt, 3);
      const body = metaCalls[0]!.body as { type: string; template: { name: string } };
      assert.equal(body.type, 'template');
      assert.equal(body.template.name, `retomar_${suffix}`);
      assert.equal(sent.length, 0, 'no fue por texto libre');
    });

    await t.test('intento 3 omitido (con aviso): sin plantilla, no aprobada, sin pago, límite 3/24 h, variables', async () => {
      const notifBefore = Number((await q<{ n: string }>(`SELECT COUNT(*) AS n FROM notifications WHERE organization_id = $1 AND type = 'proactive_followup'`, [proOrg])).rows[0]!.n);
      decision = sendDecision({ message: '' });
      const run = async (reason: string, prepare: (conv: string) => Promise<void>, cleanup: () => Promise<void> = async () => {}) => {
        const conv = await waConv(72);
        await prepare(conv);
        const id = await dueTemplateAttempt(conv);
        assert.equal(await svc.runFollowup(id, deps), 'skipped', reason);
        assert.equal((await followup(id)).reason, reason);
        await cleanup();
      };
      await run('no_template', () => setConfig({ template_id: null }), () => setConfig({ template_id: tplId }));
      await run('template_not_approved', () => q(`UPDATE whatsapp_templates SET status = 'PAUSED' WHERE id = $1`, [tplId]).then(() => undefined), () =>
        q(`UPDATE whatsapp_templates SET status = 'APPROVED' WHERE id = $1`, [tplId]).then(() => undefined)
      );
      paymentMissing = true;
      await run('waba_payment_missing', async () => {}, async () => {
        paymentMissing = null;
      });
      await run('template_limit', async (conv) => {
        for (let i = 0; i < 3; i++) {
          await q(
            `INSERT INTO messages (conversation_id, role, content, metadata, created_at) VALUES ($1, 'human', 'p', jsonb_build_object('template', jsonb_build_object('id', 'x')), NOW() - interval '1 hour')`,
            [conv]
          );
        }
      });
      const fecha = await makeTemplate(`cita_${suffix}`, 'Hola {{nombre}}, te recordamos tu cita del {{fecha}}. Responde para confirmar.');
      await run('template_vars_invalid', () => setConfig({ template_id: fecha }), () => setConfig({ template_id: tplId }));
      // con template_vars de la IA sí sale
      await setConfig({ template_id: fecha });
      const conv = await waConv(72);
      const id = await dueTemplateAttempt(conv);
      decision = sendDecision({ message: '', template_vars: { fecha: 'jueves a las 10:00' } });
      assert.equal(await svc.runFollowup(id, deps), 'sent');
      await setConfig({ template_id: tplId });
      const notifAfter = Number((await q<{ n: string }>(`SELECT COUNT(*) AS n FROM notifications WHERE organization_id = $1 AND type = 'proactive_followup'`, [proOrg])).rows[0]!.n);
      assert.ok(notifAfter > notifBefore, 'se avisó a owner/admin');
      await redis.del(...(await redis.keys(`proactive:notice:${agent}:*`)));
    });

    await t.test('opt-out por botón de la plantilla', async () => {
      const conv = await waConv(72);
      const id = await dueTemplateAttempt(conv);
      decision = sendDecision({ message: '' });
      assert.equal(await svc.runFollowup(id, deps), 'sent');
      const m = await q<{ external_id: string }>('SELECT external_id FROM messages WHERE id = (SELECT message_id FROM agent_followups WHERE id = $1)', [id]);
      const contact = (await q<{ contact_id: string }>('SELECT contact_id FROM conversations WHERE id = $1', [conv])).rows[0]!.contact_id;
      const hook = (text: string, context: string) =>
        dispatchWhatsAppWebhook({
          entry: [{ id: waba, changes: [{ field: 'messages', value: { metadata: { phone_number_id: pn }, messages: [{ id: `wamid.in.${Math.random()}`, from: '573001112233', type: 'button', button: { text, payload: text }, context: { id: context }, timestamp: '1' }] } }] }],
        });
      await hook('Sí, sigamos', m.rows[0]!.external_id);
      assert.equal((await q<{ at: string | null }>('SELECT proactive_opted_out_at AS at FROM contacts WHERE id = $1', [contact])).rows[0]!.at, null);
      await hook('No, gracias', 'wamid.otro-mensaje');
      assert.equal((await q<{ at: string | null }>('SELECT proactive_opted_out_at AS at FROM contacts WHERE id = $1', [contact])).rows[0]!.at, null, 'solo responde a un envío del seguimiento');
      await hook('No, gracias', m.rows[0]!.external_id);
      assert.notEqual((await q<{ at: string | null }>('SELECT proactive_opted_out_at AS at FROM contacts WHERE id = $1', [contact])).rows[0]!.at, null);
      await q('UPDATE contacts SET proactive_opted_out_at = NULL WHERE id = $1', [contact]);
    });

    await t.test('ciclos: el cliente vuelve a escribir → intento 1 de un ciclo nuevo; tope de 6 en 30 días', async () => {
      const conv = await waConv(1);
      for (const a of [1, 2, 3]) {
        await q(
          `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, attempt, status, scheduled_for, decided_at, sent_at, channel)
           VALUES ($1, $2, $3, $4, 'sent', NOW() - interval '20 days', NOW() - interval '20 days', NOW() - interval '20 days', 'whatsapp')`,
          [proOrg, agent, conv, a]
        );
      }
      // el cliente escribió hace 1 h (después de los 3 envíos): ciclo 2
      await svc.onAgentReplied({ conversationId: conv, agentId: agent, organizationId: proOrg, channel: 'whatsapp', plan: 'pro', partnerDemoOf: null });
      const rows = await q<{ cycle: number; attempt: number; status: string }>(
        `SELECT cycle, attempt, status FROM agent_followups WHERE conversation_id = $1 AND status = 'scheduled'`,
        [conv]
      );
      assert.deepEqual(rows.rows, [{ cycle: 2, attempt: 1, status: 'scheduled' }]);
      assert.ok(jobs.has(svc.followupJobId(conv, 1, 2)));

      // 6 envíos en 30 días: no se programa más, y lo programado se omite con monthly_cap
      const conv2 = await waConv(1);
      for (const [c, a] of [[1, 1], [1, 2], [1, 3], [2, 1], [2, 2], [2, 3]] as const) {
        await q(
          `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, cycle, attempt, status, scheduled_for, decided_at, sent_at, channel)
           VALUES ($1, $2, $3, $4, $5, 'sent', NOW() - interval '10 days', NOW() - interval '10 days', NOW() - interval '10 days', 'whatsapp')`,
          [proOrg, agent, conv2, c, a]
        );
      }
      await svc.onAgentReplied({ conversationId: conv2, agentId: agent, organizationId: proOrg, channel: 'whatsapp', plan: 'pro', partnerDemoOf: null });
      assert.equal((await q(`SELECT 1 FROM agent_followups WHERE conversation_id = $1 AND status = 'scheduled'`, [conv2])).rows.length, 0);
      const forced = await q<{ id: string }>(
        `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, cycle, attempt, status, scheduled_for, channel)
         VALUES ($1, $2, $3, 3, 1, 'scheduled', NOW() - interval '1 minute', 'whatsapp') RETURNING id`,
        [proOrg, agent, conv2]
      );
      assert.equal(await svc.runFollowup(forced.rows[0]!.id, deps), 'skipped');
      assert.equal((await followup(forced.rows[0]!.id)).reason, 'monthly_cap');
    });

    await t.test('simulador: no envía ni guarda, y usa la misma evaluación', async () => {
      const conv = await waConv(1);
      await q(`UPDATE conversations SET channel = 'web' WHERE id = $1`, [conv]);
      const count = async () =>
        (await q<{ m: string; f: string }>(
          `SELECT (SELECT COUNT(*) FROM messages WHERE conversation_id = $1) AS m, (SELECT COUNT(*) FROM agent_followups WHERE conversation_id = $1) AS f`,
          [conv]
        )).rows[0]!;
      const before = await count();
      decision = sendDecision();
      const sentBefore = sent.length;
      const calls = decideCalls;
      // con el agente apagado igual simula (avisa el interruptor)
      await setConfig({ enabled: false, template_id: tplId });
      const sim = await svc.simulateFollowup(proOrg, conv, deps);
      await setConfig({ template_id: tplId });
      assert.equal(sim.step, 'decided');
      assert.deepEqual(sim.switchesOff, ['disabled']);
      assert.equal(sim.decision?.message, 'Hola, ¿seguimos?');
      assert.equal(decideCalls, calls + 1);
      assert.deepEqual(await count(), before);
      assert.equal(sent.length, sentBefore);
      // reglas duras: se muestran sin llamar a la IA
      await q(`UPDATE conversations SET status = 'closed' WHERE id = $1`, [conv]);
      const closed = await svc.simulateFollowup(proOrg, conv, deps);
      assert.equal(closed.rule, 'closed');
      assert.equal(decideCalls, calls + 1);
      await q(`UPDATE conversations SET status = 'active' WHERE id = $1`, [conv]);

      // por la ruta (IA simulada en defaultRunDeps)
      const ok = await fx.call(owner.token, 'POST', `/agents/${agent}/proactive/simulate`, { conversationId: conv });
      assert.equal(ok.status, 200);
      assert.equal((ok.json['decision'] as { should_send: boolean }).should_send, true);
      assert.deepEqual(await count(), before);
      assert.equal((await fx.call(member.token, 'POST', `/agents/${agent}/proactive/simulate`, { conversationId: conv })).status, 403);
      const otherConv = await fx.makeConversation(starterOrg, starterAgent);
      assert.equal((await fx.call(owner.token, 'POST', `/agents/${agent}/proactive/simulate`, { conversationId: otherConv })).status, 404);
      const starter = await fx.call(starterOwner.token, 'POST', `/agents/${starterAgent}/proactive/simulate`, { conversationId: otherConv });
      assert.equal(errorCode(starter), 'PLAN_LIMIT');
      const list = await fx.call(owner.token, 'GET', `/agents/${agent}/proactive/conversations`);
      assert.ok((list.json['conversations'] as unknown[]).length > 0 && (list.json['conversations'] as unknown[]).length <= 10);
    });

    await t.test('pestaña: GET con zona y WhatsApp, sugerir objetivo (IA simulada), métricas', async () => {
      const get = await fx.call(owner.token, 'GET', `/agents/${agent}/proactive`);
      assert.equal(get.json['whatsappConnected'], true);
      assert.equal(typeof get.json['timezone'], 'string');
      assert.equal(get.json['globalEnabled'], true);
      const sGet = await fx.call(starterOwner.token, 'GET', `/agents/${starterAgent}/proactive`);
      assert.equal(sGet.json['planAllows'], false, 'Starter ve el candado');

      objective.setObjectiveDeciderForTests(async () => ({
        content: '{"objective":"scheduling","why":"El agente agenda citas."}',
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        finishReason: 'stop',
      }) as unknown as Awaited<ReturnType<RunDeps['decide']>>);
      const sug = await fx.call(owner.token, 'POST', `/agents/${agent}/proactive/suggest-objective`);
      assert.deepEqual(sug.json, { objective: 'scheduling', why: 'El agente agenda citas.' });
      assert.equal(errorCode(await fx.call(starterOwner.token, 'POST', `/agents/${starterAgent}/proactive/suggest-objective`)), 'PLAN_LIMIT');
      objective.setObjectiveDeciderForTests(async () => ({ content: 'no sé', usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }, finishReason: 'stop' }) as unknown as Awaited<ReturnType<RunDeps['decide']>>);
      assert.equal(errorCode(await fx.call(owner.token, 'POST', `/agents/${agent}/proactive/suggest-objective`)), 'SUGGESTION_FAILED');
      objective.setObjectiveDeciderForTests(null);

      // guardar con plantilla
      const put = await fx.call(owner.token, 'PUT', `/agents/${agent}/proactive`, { enabled: true, objective: 'scheduling', template_id: tplId });
      assert.equal((put.json['config'] as { template_id: string }).template_id, tplId);

      const m = await fx.call(owner.token, 'GET', `/agents/${agent}/proactive/metrics`);
      assert.equal(m.status, 200);
      assert.ok((m.json['sent'] as number) >= 3, 'cuenta los envíos de este archivo');
      assert.equal(typeof m.json['replied'], 'number');
      assert.equal(typeof m.json['skippedByAi'], 'number');
      assert.equal(typeof m.json['optedOut'], 'number');
    });

    await t.test('Bandeja: seguimiento programado y cancelar; opt-out en la ficha', async () => {
      const conv = await waConv(1);
      await svc.onAgentReplied({ conversationId: conv, agentId: agent, organizationId: proOrg, channel: 'whatsapp', plan: 'pro', partnerDemoOf: null });
      const detail = await fx.call(member.token, 'GET', `/conversations/${conv}`);
      const pf = (detail.json['conversation'] as { proactiveFollowup: { attempt: number; scheduledFor: string } | null }).proactiveFollowup;
      assert.equal(pf?.attempt, 1);
      // quien puede tomar el control (un asesor en Pro) cancela
      const cancel = await fx.call(member.token, 'POST', `/conversations/${conv}/proactive/cancel`);
      assert.equal(cancel.status, 200);
      assert.equal(cancel.json['cancelled'], 1);
      const reason = await q<{ reason: string }>(`SELECT reason FROM agent_followups WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 1`, [conv]);
      assert.equal(reason.rows[0]!.reason, 'inbox_cancelled');
      assert.equal(((await fx.call(member.token, 'GET', `/conversations/${conv}`)).json['conversation'] as { proactiveFollowup: unknown }).proactiveFollowup, null);
      // sin takeover en el plan (Solo): no puede cancelar
      const soloOrg = await fx.makeOrg('solo');
      const soloOwner = await fx.makeUser(soloOrg, 'Sola', 'owner');
      const sConv = await fx.makeConversation(soloOrg, await fx.makeAgent(soloOrg));
      assert.equal(errorCode(await fx.call(soloOwner.token, 'POST', `/conversations/${sConv}/proactive/cancel`)), 'PLAN_LIMIT');

      const contact = (await q<{ contact_id: string }>('SELECT contact_id FROM conversations WHERE id = $1', [conv])).rows[0]!.contact_id;
      await q('UPDATE contacts SET proactive_opted_out_at = NOW() WHERE id = $1', [contact]);
      const d2 = await fx.call(member.token, 'GET', `/conversations/${conv}`);
      assert.ok((d2.json['conversation'] as { contact: { proactiveOptedOutAt: string | null } }).contact.proactiveOptedOutAt);
      assert.equal((await fx.call(member.token, 'DELETE', `/contacts/${contact}/proactive-opt-out`)).status, 403);
      assert.equal((await fx.call(owner.token, 'DELETE', `/contacts/${contact}/proactive-opt-out`)).status, 200);
      const d3 = await fx.call(member.token, 'GET', `/conversations/${conv}`);
      assert.equal((d3.json['conversation'] as { contact: { proactiveOptedOutAt: string | null } }).contact.proactiveOptedOutAt, null);
    });
  } finally {
    globalThis.fetch = realFetch;
    if (prevFake !== undefined) process.env['WHATSAPP_FAKE_SEND'] = prevFake;
    svc.defaultRunDeps.decide = realDecide;
    svc.setFollowupQueueForTests(null);
    objective.setObjectiveDeciderForTests(null);
    await q(`UPDATE platform_settings SET value = $1, updated_by = NULL WHERE key = 'proactive_followups_enabled'`, [prevGlobal.rows[0]?.value ?? 'false']);
    await redis.del('platform_setting:proactive_followups_enabled');
    if (redisKeys.length) await redis.del(...redisKeys);
    for (const org of templateOrgs) await q('DELETE FROM whatsapp_templates WHERE organization_id = $1', [org]);
    await fx.cleanup();
    redis.disconnect();
  }
});
