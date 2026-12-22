/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-99c: que cada mensaje del seguimiento sea relevante y no suene a máquina. Una sola llamada a la IA por
 * intento: se mejoran el contexto y las instrucciones.
 * - Sin variables: historial etiquetado, perfil, RAG, instrucciones por intento, anti-repetición, recorte del
 *   prompt del agente, presupuesto de tokens y la instantánea del caso de la clínica.
 * - Con WEB99_DB_TEST=1: base local (la consulta real del motor, el worker con too_similar y los botones).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  DECISION_INPUT_TOKEN_BUDGET,
  buildDecisionPrompt,
  customerProfileBlock,
  decisionHistory,
  defaultKnowledge,
  estimateTokens,
  firstNameOf,
  fitDecisionBudget,
  historyLabel,
  isTooSimilar,
  repeatsQuestion,
  knowledgeBlock,
  knowledgeFragments,
  knowledgeQuery,
  safeCapturedVariables,
  summarizeAgentPrompt,
  type DecisionHistoryRow,
  type DecisionInput,
  type RunDeps,
} from './proactive-followup.service';
import { buttonReplyText } from '../routes/whatsapp';

// ── El caso de la clínica (instantánea para el reporte) ──

export const CLINIC_PROMPT = [
  'Eres Sofía, la asistente de Clínica Dental Sonrisa en Medellín. Hablas de tú, con calidez y frases cortas.',
  '',
  '## Tu objetivo',
  'Resolver dudas y agendar la valoración. Nunca des diagnósticos.',
  '',
  '## Servicios y precios',
  '- Blanqueamiento LED en consultorio: $650.000, una sesión de 60 minutos. Incluye valoración previa.',
  '- Limpieza profunda: $180.000.',
  '- Valoración: gratis con cualquier tratamiento.',
  '',
  '## Horarios',
  'Lunes a viernes de 8:00 a. m. a 6:00 p. m. Sábados de 8:00 a. m. a 12:00 m.',
  '',
  '## Políticas',
  'Para reservar se pide un abono de $100.000, reembolsable hasta 24 horas antes.',
].join('\n');

export const CLINIC_HISTORY: DecisionHistoryRow[] = [
  { role: 'user', content: 'Hola, quería saber cuánto vale el blanqueamiento y qué horarios tienen' },
  {
    role: 'assistant',
    content:
      '¡Hola, Laura! El blanqueamiento LED en consultorio cuesta $650.000 e incluye la valoración. Esta semana tengo libre el jueves a las 10:00 a. m. o el viernes a las 4:00 p. m. ¿Cuál te queda mejor?',
  },
];

export const CLINIC_INPUT: DecisionInput = {
  agentPrompt: summarizeAgentPrompt(CLINIC_PROMPT),
  objective: 'scheduling',
  attempt: 1,
  channel: 'whatsapp',
  windowOpen: true,
  localTime: 'Monday 2026-12-21 10:45 (America/Bogota)',
  history: CLINIC_HISTORY,
  profile: {
    firstName: 'Laura',
    captured: [
      { key: 'servicio_interes', value: 'Blanqueamiento dental' },
      { key: 'preferencia_horario', value: 'Entre semana' },
    ],
    funnelStage: 'opportunity',
    score: 7,
    summary: 'Paciente nueva interesada en blanqueamiento. Preguntó precio y horarios; se le ofrecieron jueves 10:00 a. m. y viernes 4:00 p. m.',
  },
  knowledge: [
    'El blanqueamiento LED aclara entre 2 y 4 tonos en una sola sesión. No se recomienda en embarazo ni con caries activas: por eso se hace la valoración antes.',
    'Después del blanqueamiento se recomienda evitar café, vino tinto y cigarrillo durante 48 horas.',
  ],
};

const SNAPSHOT = join(__dirname, '__snapshots__', 'web99c-decision-prompt.txt');

test('instantánea: caso de la clínica (intento 1)', () => {
  const p = buildDecisionPrompt(CLINIC_INPUT);
  const text = `=== SYSTEM ===\n${p.system}\n\n=== USER ===\n${p.user}\n`;
  if (!existsSync(SNAPSHOT) || process.env['UPDATE_SNAPSHOTS'] === '1') {
    mkdirSync(join(__dirname, '__snapshots__'), { recursive: true });
    writeFileSync(SNAPSHOT, text);
  }
  assert.equal(text, readFileSync(SNAPSHOT, 'utf8'));
  assert.ok(estimateTokens(text) < 3000, `caso típico chico (${estimateTokens(text)} tokens)`);
});

// ── Historial ──

test('historial: cliente, agente, seguimientos, asesor y dueño; sin lo interno; los últimos 20', () => {
  const rows: DecisionHistoryRow[] = [
    { role: 'user', content: 'Hola' },
    { role: 'assistant', content: '', metadata: null },
    { role: 'assistant', content: '{"action":"add"}', metadata: { cart_action: { action: 'add' } } },
    { role: 'assistant', content: 'consultando', metadata: { cart_query: true } },
    { role: 'assistant', content: 'Déjame revisar…', metadata: { intermediate: true } },
    { role: 'system', content: 'Resumen de la intervención', metadata: { type: 'intervention_summary' } },
    { role: 'assistant', content: 'Te cuento los precios' },
    { role: 'human', content: 'Hola, soy Ana del equipo', metadata: { sentBy: { id: 'u1', name: 'Ana' } } },
    { role: 'human', content: 'Ya te agendé para el jueves', metadata: { source: 'business_app' } },
    { role: 'assistant', content: '¿Te sirve el jueves?', metadata: { proactive: { attempt: 1, followupId: 'f1' } } },
  ];
  const h = decisionHistory(rows);
  assert.deepEqual(h.map(historyLabel), ['Customer', 'Assistant', 'Human advisor', 'Business owner (from phone)', 'Assistant [follow-up 1]']);
  const many = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` }));
  assert.deepEqual(decisionHistory(many).map((m) => m.content), many.slice(-20).map((m) => m.content));
  const prompt = buildDecisionPrompt({ ...CLINIC_INPUT, history: h, profile: null, knowledge: [] });
  assert.match(prompt.user, /Human advisor: Hola, soy Ana del equipo\nBusiness owner \(from phone\): Ya te agendé para el jueves\nAssistant \[follow-up 1\]: ¿Te sirve el jueves\?/);
  assert.ok(!prompt.user.includes('add"}') && !prompt.user.includes('Déjame revisar'));
  assert.match(prompt.system, /If a person from the business \("Human advisor" or "Business owner \(from phone\)"\) replied after the assistant's last message, do not contradict or repeat/);
});

// ── Perfil del cliente ──

test('perfil: primer nombre, capturados sin datos sensibles, etapa, puntaje y resumen; vacío → sin bloque', () => {
  assert.equal(firstNameOf('Laura Gómez'), 'Laura');
  assert.equal(firstNameOf('+57 300 111 2233'), null);
  assert.equal(firstNameOf('laura@example.com'), null);
  const captured = safeCapturedVariables({
    servicio_interes: 'Blanqueamiento',
    presupuesto: '700000',
    fecha_deseada: 'jueves',
    email: 'laura@example.com',
    correo_electronico: 'x@y.co',
    telefono: '3001112233',
    celular: '300 111 2233',
    cedula: '1037000000',
    documento_identidad: 'CC 1037',
    nombre: 'Laura Gómez',
    otro: 'laura@example.com',
    notas: { a: 1 },
    vacio: '',
  });
  assert.deepEqual(captured, [
    { key: 'servicio_interes', value: 'Blanqueamiento' },
    { key: 'presupuesto', value: '700000' },
    { key: 'fecha_deseada', value: 'jueves' },
  ]);
  const block = customerProfileBlock({ firstName: 'Laura', captured, funnelStage: 'opportunity', score: 7, summary: 'x'.repeat(900) })!;
  assert.match(block, /^Customer profile \(use it to mention concrete things; never list it\):/);
  assert.ok(block.includes('- First name: Laura') && block.includes('- servicio interes: Blanqueamiento'));
  assert.ok(block.includes('- Funnel stage: opportunity') && block.includes('- Lead score: 7/10'));
  assert.ok(block.includes(`- Summary: ${'x'.repeat(500)}`) && !block.includes('x'.repeat(501)), 'resumen recortado a 500');
  assert.ok(!block.includes('@') && !block.includes('3001112233'));
  assert.equal(customerProfileBlock({ firstName: null, captured: [], funnelStage: null, score: null, summary: null }), null);
  const without = buildDecisionPrompt({ ...CLINIC_INPUT, profile: null });
  assert.ok(!without.user.includes('Customer profile'));
});

// ── Base de conocimiento ──

test('RAG: consulta sin IA, 3 fragmentos, recorte a 2.500 caracteres; sin base, error o timeout → sin bloque', async () => {
  const q = knowledgeQuery(
    [
      { role: 'user', content: 'uno' },
      { role: 'assistant', content: 'x' },
      { role: 'user', content: 'dos' },
      { role: 'user', content: 'tres' },
      { role: 'user', content: 'cuatro' },
    ],
    [{ key: 'servicio_interes', value: 'Blanqueamiento' }, { key: 'presupuesto', value: '700000' }]
  );
  assert.equal(q, 'Blanqueamiento\ndos\ntres\ncuatro');
  const raw = [
    'KNOWLEDGE BASE CONTEXT:',
    ['[Source: precios.pdf, page 1]\nA', '[Source: precios.pdf, page 2]\nB', '[Source: faq.md]\nC', '[Source: faq.md]\nD'].join('\n\n'),
    '---',
    'IMPORTANT: Always prioritize the KNOWLEDGE BASE CONTEXT above to answer user questions.',
  ].join('\n');
  assert.deepEqual(knowledgeFragments(raw), ['A', 'B', 'C']);
  assert.deepEqual(knowledgeFragments(''), []);
  const big = knowledgeBlock(['a'.repeat(1500), 'b'.repeat(1500), 'c'.repeat(1500)])!;
  assert.ok(big.length <= 2500 + 'Relevant business information (from the knowledge base):\n'.length, String(big.length));
  assert.ok(big.includes('b'.repeat(100)) && !big.includes('c'));
  assert.equal(knowledgeBlock([]), null);
  const withKb = buildDecisionPrompt(CLINIC_INPUT);
  assert.match(withKb.user, /Relevant business information \(from the knowledge base\):\n- El blanqueamiento LED aclara/);
  assert.match(withKb.system, /Business information: use it only if it says exactly that/);

  const calls: Array<[string, string, number]> = [];
  const source = (opts: { has?: boolean; fail?: boolean; slow?: boolean }) => ({
    hasKnowledgeBase: async () => opts.has ?? true,
    queryKnowledgeBase: async (a: string, qq: string, limit: number) => {
      calls.push([a, qq, limit]);
      if (opts.fail) throw new Error('boom');
      if (opts.slow) await new Promise((r) => setTimeout(r, 200));
      return raw;
    },
  });
  assert.deepEqual(await defaultKnowledge('ag', 'blanqueamiento', { source: source({}) }), ['A', 'B', 'C']);
  assert.deepEqual(calls[0], ['ag', 'blanqueamiento', 3]);
  assert.deepEqual(await defaultKnowledge('ag', 'x', { source: source({ has: false }) }), []);
  assert.deepEqual(await defaultKnowledge('ag', 'x', { source: source({ fail: true }) }), []);
  const t0 = Date.now();
  assert.deepEqual(await defaultKnowledge('ag', 'x', { source: source({ slow: true }), timeoutMs: 30 }), []);
  assert.ok(Date.now() - t0 < 150, 'no espera al RAG lento');
  assert.deepEqual(await defaultKnowledge('ag', '   ', { source: source({}) }), [], 'sin consulta no llama');
});

// ── Cada intento distinto ──

test('instrucción por intento y reglas de estilo', () => {
  const s1 = buildDecisionPrompt(CLINIC_INPUT).system;
  const s2 = buildDecisionPrompt({ ...CLINIC_INPUT, attempt: 2 }).system;
  const s3 = buildDecisionPrompt({ ...CLINIC_INPUT, attempt: 3 }).system;
  assert.match(s1, /Focus for this message: Attempt 1, pick up: pick up what was left pending/);
  assert.match(s2, /Focus for this message: Attempt 2, add value and change the angle/);
  assert.match(s3, /Focus for this message: Attempt 3, friendly close: brief, no pressure/);
  const t3 = buildDecisionPrompt({ ...CLINIC_INPUT, attempt: 3, windowOpen: false, template: { body: 'Hola {{nombre}}', aiVariables: [] } }).system;
  assert.match(t3, /only fill the variables/);
  for (const phrase of ['solo quería hacer seguimiento', 'espero que estés bien', '¿sigues interesado?', 'te escribo para saber si', 'more than one exclamation mark', 'emojis if the conversation did not use them', 'saying it is an automatic message', '1 to 3 sentences', '"tú" or "usted"']) {
    assert.ok(s1.includes(phrase), phrase);
  }
  assert.match(s1, /Messages marked \[follow-up n\] were already sent by this follow-up: do not repeat them/);
});

// ── Anti-repetición ──

test('anti-repetición: casi igual → too_similar; distinto → se envía', () => {
  const prev = ['Hola Laura, ¿te queda mejor el jueves a las 10:00 o el viernes a las 4:00 p. m.?'];
  assert.equal(isTooSimilar('Hola, Laura: ¿te queda mejor el jueves a las 10 o el viernes a las 4 p.m.?', prev), true);
  assert.equal(isTooSimilar('Hola Laura, ¿te queda mejor algún otro día de la semana?', prev), true, 'mismas primeras 5 palabras');
  assert.equal(isTooSimilar('HOLA LAURA, ¿TE QUEDA MEJOR el jueves a las 10:00 o el viernes a las 4:00 p. m.?', prev), true, 'mayúsculas y tildes');
  assert.equal(
    isTooSimilar('Por si te sirve: el blanqueamiento aclara de 2 a 4 tonos en una sola sesión. ¿Quieres que te aparte el sábado en la mañana?', prev),
    false
  );
  assert.equal(isTooSimilar('Quedo atenta si más adelante quieres agendar la valoración.', prev), false);
  assert.equal(isTooSimilar('Algo nuevo', []), false);
  assert.equal(isTooSimilar('', prev), false);
});

// ── Prompt del agente ──

test('summarizeAgentPrompt: primero las secciones del negocio; sin estructura, como antes', () => {
  const filler = (n: number) => 'Texto general de estilo y tono. '.repeat(n);
  const prompt = [
    '# Personalidad',
    filler(80),
    '# Ejemplos de conversación',
    filler(80),
    '# Precios',
    'Blanqueamiento: $650.000.',
    '# Horarios',
    'Lunes a viernes 8 a 6.',
    'POLÍTICAS DE CANCELACIÓN',
    'Abono reembolsable hasta 24 h antes.',
  ].join('\n');
  assert.ok(prompt.length > 4000);
  const out = summarizeAgentPrompt(prompt);
  assert.ok(out.length <= 4000 + 6);
  assert.ok(out.startsWith('# Precios\nBlanqueamiento: $650.000.'), out.slice(0, 80));
  assert.ok(out.includes('# Horarios') && out.includes('POLÍTICAS DE CANCELACIÓN\nAbono'));
  assert.ok(out.indexOf('# Personalidad') > out.indexOf('POLÍTICAS'));
  const flat = 'a'.repeat(5000);
  assert.equal(summarizeAgentPrompt(flat), `${'a'.repeat(4000)}\n[...]`);
  assert.equal(summarizeAgentPrompt('corto'), 'corto');
  // en inglés
  const en = ['## About us', filler(150), '## Pricing', 'Plan A: $10.', '## Shipping policy', 'Free over $50.'].join('\n');
  assert.ok(summarizeAgentPrompt(en).startsWith('## Pricing\nPlan A: $10.\n\n## Shipping policy'));
});

// ── Presupuesto de tokens ──

test('presupuesto: < 8.000 tokens; recorta RAG, luego resumen, luego historial antiguo', () => {
  const longHistory = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${i} ${'palabra '.repeat(60)}` }));
  const big: DecisionInput = {
    ...CLINIC_INPUT,
    agentPrompt: 'p'.repeat(4000),
    history: longHistory,
    knowledge: ['k'.repeat(800), 'k'.repeat(800), 'k'.repeat(800)],
    profile: { ...CLINIC_INPUT.profile!, summary: 's'.repeat(500) },
  };
  const size = (i: DecisionInput) => {
    const p = buildDecisionPrompt(i);
    return estimateTokens(p.system) + estimateTokens(p.user);
  };
  // 1. solo RAG
  const r1 = fitDecisionBudget(big, size({ ...big, knowledge: ['k'.repeat(800)] }) + 5);
  assert.deepEqual(r1.trimmed, ['knowledge']);
  assert.equal(r1.input.knowledge!.length, 1);
  assert.equal(r1.input.history.length, 20);
  // 2. RAG y resumen
  const r2 = fitDecisionBudget(big, size({ ...big, knowledge: [], profile: { ...big.profile!, summary: null } }) + 5);
  assert.deepEqual(r2.trimmed, ['knowledge', 'summary']);
  assert.equal(r2.input.history.length, 20);
  // 3. también el historial más antiguo (quedan los últimos)
  const r3 = fitDecisionBudget(big, 3000);
  assert.deepEqual(r3.trimmed, ['knowledge', 'summary', 'history']);
  assert.ok(r3.input.history.length < 20 && r3.input.history.length >= 4);
  assert.equal(r3.input.history.at(-1)!.content, longHistory.at(-1)!.content);
  // con el tope real
  assert.ok(size(big) <= DECISION_INPUT_TOKEN_BUDGET, String(size(big)));
  const huge = { ...big, history: Array.from({ length: 20 }, (_, i) => ({ role: 'user', content: `${i} ${'x'.repeat(999)}` })), knowledge: ['k'.repeat(2400)] };
  const fitted = fitDecisionBudget(huge).input;
  assert.ok(size(fitted) <= DECISION_INPUT_TOKEN_BUDGET);
});

// ── Botones ──

test('botones: plantilla (button) e interactivo (button_reply) son texto del cliente; lo demás no', () => {
  assert.equal(buttonReplyText({ type: 'button', button: { text: 'Sí, sigamos', payload: 'yes' } }), 'Sí, sigamos');
  assert.equal(buttonReplyText({ type: 'button', button: { payload: 'Confirmar cita' } }), 'Confirmar cita');
  assert.equal(buttonReplyText({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { title: 'Confirmar cita' } } }), 'Confirmar cita');
  assert.equal(buttonReplyText({ type: 'interactive', interactive: { type: 'list_reply' } }), null);
  assert.equal(buttonReplyText({ type: 'sticker' }), null);
  assert.equal(buttonReplyText({ type: 'text' }), null);
  const wa = readFileSync(join(__dirname, '..', 'routes/whatsapp.ts'), 'utf8');
  const hook = wa.indexOf('const buttonText = buttonReplyText(message)');
  assert.ok(hook > 0 && hook < wa.indexOf('Skipping unsupported message type'));
  const worker = readFileSync(join(__dirname, '..', 'workers/message.worker.ts'), 'utf8');
  assert.match(worker, /conversationBlocks: \[referralContext, businessAppNote, optOutNote, appointments\?\.note \?\? null\]/);
});

// ── Con la base ──────────────────────────────────────────────────────────────

const dbEnabled = process.env['WEB99_DB_TEST'] === '1';

test('web-99c con la base', { skip: !dbEnabled }, async (t) => {
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const svc = await import('./proactive-followup.service');
  const { redis } = await import('../config/redis');
  const { dispatchWhatsAppWebhook } = await import('../routes/whatsapp');
  const { encrypt } = await import('../config/encryption');
  const fx = await startInboxFixture('iweb99c');
  const q = fx.query;
  svc.setProactiveGlobalForTests(true);
  const jobs = new Map<string, string>();
  svc.setFollowupQueueForTests({
    add: async (jobId, id) => {
      jobs.set(jobId, id);
    },
    remove: async (jobId) => {
      jobs.delete(jobId);
    },
  });
  const prompts: Array<{ system: string; user: string }> = [];
  let decision = '';
  let knowledgeCalls: string[] = [];
  const sent: string[] = [];
  const deps: RunDeps = {
    now: () => new Date(),
    decide: async (p) => {
      prompts.push({ system: p.system, user: p.user });
      return { content: decision, usage: { inputTokens: 1500, outputTokens: 80, totalTokens: 1580, costUsd: 0.00019 }, finishReason: 'stop' } as unknown as Awaited<
        ReturnType<RunDeps['decide']>
      >;
    },
    send: async (_c, _id, _a, text) => {
      sent.push(text);
      return null;
    },
    knowledge: async (_agent, qq) => {
      knowledgeCalls.push(qq);
      return ['El blanqueamiento aclara de 2 a 4 tonos.'];
    },
  };
  const dec = (message: string) => JSON.stringify({ should_send: true, stage: 'booking', reason: 'pendiente', message, customer_said_when: null, opted_out: false });

  try {
    const org = await fx.makeOrg('pro');
    const agent = await fx.makeAgent(org, 'Sofía');
    await q(`UPDATE agents SET status = 'active', system_prompt = $2,
               proactive_config = '{"enabled":true,"objective":"scheduling","preset":"scheduling","quiet_hours":{"start":"00:00","end":"00:00"}}'::jsonb WHERE id = $1`, [
      agent,
      CLINIC_PROMPT,
    ]);
    const conv = await fx.makeConversation(org, agent);
    const contact = (await q<{ contact_id: string }>('SELECT contact_id FROM conversations WHERE id = $1', [conv])).rows[0]!.contact_id;
    await q(`UPDATE conversations SET channel = 'web', captured_variables = $2::jsonb WHERE id = $1`, [
      conv,
      JSON.stringify({ servicio_interes: 'Blanqueamiento', email: 'laura@example.com', telefono: '3001112233' }),
    ]);
    await q(`UPDATE contacts SET name = 'Laura Gómez', funnel_stage = 'opportunity', ai_score = 7, ai_summary = 'Paciente nueva, preguntó por blanqueamiento.' WHERE id = $1`, [contact]);
    await q(`DELETE FROM messages WHERE conversation_id = $1`, [conv]);
    const msg = (role: string, content: string, minsAgo: number, metadata: Record<string, unknown> | null = null) =>
      q(`INSERT INTO messages (conversation_id, role, content, metadata, created_at) VALUES ($1, $2, $3, $4, NOW() - make_interval(mins => $5))`, [
        conv,
        role,
        content,
        metadata ? JSON.stringify(metadata) : null,
        minsAgo,
      ]);
    await msg('user', '¿Cuánto vale el blanqueamiento?', 300);
    await msg('assistant', '{"a":1}', 299, { cart_action: { action: 'add' } });
    await msg('assistant', 'Revisando…', 298, { intermediate: true });
    await msg('assistant', 'Cuesta $650.000. ¿Jueves 10 a. m. o viernes 4 p. m.?', 297);
    await msg('human', 'Hola Laura, soy Ana; te confirmo que el viernes hay cupo.', 200, { sentBy: { id: 'u', name: 'Ana' } });
    await msg('assistant', 'Laura, ¿te aparto el viernes a las 4 p. m.?', 120, { proactive: { attempt: 1, followupId: 'x' } });
    await q(
      `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, attempt, status, scheduled_for, decided_at, sent_at, channel)
       VALUES ($1, $2, $3, 1, 'sent', NOW() - interval '2 hours', NOW() - interval '2 hours', NOW() - interval '2 hours', 'web')`,
      [org, agent, conv]
    );

    await t.test('el motor: historial con personas y seguimientos, perfil sin datos sensibles, RAG', async () => {
      decision = dec('Por si te sirve: aclara de 2 a 4 tonos en una sesión. ¿Prefieres el sábado en la mañana?');
      const sim = await svc.simulateFollowup(org, conv, deps);
      assert.equal(sim.decision?.should_send, true);
      const p = prompts.at(-1)!;
      assert.match(p.user, /Customer: ¿Cuánto vale el blanqueamiento\?\n\[[^\]]+\] Assistant: Cuesta \$650\.000/, 'cada línea con su fecha (web-99e)');
      assert.match(p.user, /Human advisor: Hola Laura, soy Ana/);
      assert.match(p.user, /Assistant \[follow-up 1\]: Laura, ¿te aparto el viernes/);
      assert.ok(!p.user.includes('Revisando') && !p.user.includes('{"a":1}'));
      assert.match(p.user, /- First name: Laura\n- servicio interes: Blanqueamiento\n- Funnel stage: opportunity\n- Lead score: 7\/10\n- Summary: Paciente nueva/);
      assert.ok(!p.user.includes('laura@example.com') && !p.user.includes('3001112233') && !p.user.includes('Gómez'));
      assert.match(p.user, /Relevant business information \(from the knowledge base\):\n- El blanqueamiento aclara de 2 a 4 tonos\./);
      assert.equal(knowledgeCalls.at(-1), 'Blanqueamiento\n¿Cuánto vale el blanqueamiento?');
      assert.match(p.system, /Focus for this message: Attempt 2/);
    });

    await t.test('el worker: un mensaje casi igual a un seguimiento anterior queda skipped too_similar; uno distinto sale', async () => {
      const due = async () =>
        (
          await q<{ id: string }>(
            `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, attempt, status, scheduled_for, channel)
             VALUES ($1, $2, $3, 2, 'scheduled', NOW() - interval '1 minute', 'web') RETURNING id`,
            [org, agent, conv]
          )
        ).rows[0]!.id;
      decision = dec('Laura, ¿te aparto el viernes a las 4 p.m.?');
      const id = await due();
      assert.equal(await svc.runFollowup(id, deps), 'skipped');
      const row = (await q<{ status: string; reason: string; llm_cost_usd: string | null }>('SELECT status, reason, llm_cost_usd FROM agent_followups WHERE id = $1', [id])).rows[0]!;
      assert.equal(row.reason, 'too_similar');
      assert.ok(Number(row.llm_cost_usd) > 0, 'se guarda el costo');
      assert.equal(sent.length, 0);
      const sim = await svc.simulateFollowup(org, conv, deps);
      assert.equal(sim.rule, 'too_similar');

      await q(`UPDATE agent_followups SET status = 'cancelled' WHERE conversation_id = $1 AND attempt > 1`, [conv]);
      decision = dec('Por si te sirve: aclara de 2 a 4 tonos en una sesión. ¿Prefieres el sábado en la mañana?');
      const id2 = await due();
      assert.equal(await svc.runFollowup(id2, deps), 'sent');
      assert.equal(sent.length, 1);
    });

    await t.test('sin base de conocimiento: el intento sigue sin el bloque', async () => {
      knowledgeCalls = [];
      decision = dec('Quedo atenta si quieres agendar más adelante.');
      const noKb: RunDeps = { ...deps, knowledge: undefined };
      await svc.simulateFollowup(org, conv, noKb);
      assert.ok(!prompts.at(-1)!.user.includes('Relevant business information'), 'el agente no tiene archivos');
    });

    await t.test('botones de plantilla: positivo entra como mensaje del cliente; "no" marca la baja y se ve en la Bandeja', async () => {
      const suffix = Math.random().toString(36).slice(2, 10);
      const pn = `pn-w99c-${suffix}`;
      const wa = await fx.makeAgent(org, 'Sofía WA');
      await q(
        `UPDATE agents SET status = 'active', channels = '["whatsapp"]'::jsonb,
           whatsapp_config = jsonb_build_object('connected', true, 'phone_number_id', $2::text, 'waba_id', 'w', 'access_token_encrypted', $3::text),
           proactive_config = '{"enabled":true,"objective":"scheduling","preset":"scheduling","quiet_hours":{"start":"00:00","end":"00:00"}}'::jsonb
         WHERE id = $1`,
        [wa, pn, encrypt('t')]
      );
      const phone = `5730${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;
      const waConv = await fx.makeConversation(org, wa);
      const waContact = (await q<{ contact_id: string }>('SELECT contact_id FROM conversations WHERE id = $1', [waConv])).rows[0]!.contact_id;
      await q(`UPDATE conversations SET channel = 'whatsapp', status = 'active', channel_metadata = jsonb_build_object('wa_from', $2::text) WHERE id = $1`, [waConv, phone]);
      await q(`UPDATE contacts SET phone = $2 WHERE id = $1`, [waContact, phone]);
      await q(
        `INSERT INTO messages (conversation_id, role, content, external_id, metadata) VALUES ($1, 'assistant', 'Hola, ¿seguimos?', $2, '{"proactive":{"attempt":3,"followupId":"f"},"template":{"name":"retomar"}}'::jsonb)`,
        [waConv, `wamid.tpl.${suffix}`]
      );
      const pending = await q<{ id: string }>(
        `INSERT INTO agent_followups (organization_id, agent_id, conversation_id, cycle, attempt, status, scheduled_for, channel)
         VALUES ($1, $2, $3, 2, 1, 'scheduled', NOW() + interval '1 hour', 'whatsapp') RETURNING id`,
        [org, wa, waConv]
      );
      const press = async (id: string, text: string) =>
        dispatchWhatsAppWebhook({
          object: 'whatsapp_business_account',
          entry: [
            {
              id: 'w',
              changes: [
                {
                  field: 'messages',
                  value: {
                    messaging_product: 'whatsapp',
                    metadata: { phone_number_id: pn },
                    contacts: [{ wa_id: phone, profile: { name: 'Laura' } }],
                    messages: [{ id, from: phone, type: 'button', timestamp: String(Math.floor(Date.now() / 1000)), context: { id: `wamid.tpl.${suffix}` }, button: { text, payload: text } }],
                  },
                },
              ],
            },
          ],
        } as unknown as Parameters<typeof dispatchWhatsAppWebhook>[0]);
      // El flujo normal: el texto del botón entra al búfer del cliente (el worker lo guarda como `user` y responde)
      const users = async () => (await redis.lrange(`buffer:${waConv}`, 0, -1)).map((raw) => (JSON.parse(raw) as { content: string }).content);

      await press(`wamid.in.yes.${suffix}`, 'Sí, sigamos');
      await waitFor(async () => (await users()).includes('Sí, sigamos'));
      const st = await q<{ status: string }>(`SELECT status FROM agent_followups WHERE id = $1`, [pending.rows[0]!.id]);
      assert.equal(st.rows[0]!.status, 'cancelled', 'el cliente escribió: lo pendiente se cancela y el ciclo se reabre');
      assert.equal((await q<{ o: string | null }>('SELECT proactive_opted_out_at AS o FROM contacts WHERE id = $1', [waContact])).rows[0]!.o, null);

      await press(`wamid.in.no.${suffix}`, 'No, gracias');
      await waitFor(async () => (await users()).includes('No, gracias'));
      assert.ok((await q<{ o: string | null }>('SELECT proactive_opted_out_at AS o FROM contacts WHERE id = $1', [waContact])).rows[0]!.o, 'baja');
      assert.equal(await svc.proactiveOptOutNote(waConv), svc.PROACTIVE_OPT_OUT_NOTE, 'el agente solo se despide');
      assert.equal(await svc.proactiveOptOutNote(conv), null);
      // Sin worker en la prueba: se limpia el búfer y el job encolado
      const { messageQueue } = await import('../config/queues');
      const jobId = await redis.get(`job_id:${waConv}`);
      if (jobId) await (await messageQueue.getJob(jobId))?.remove();
      await redis.del(`buffer:${waConv}`, `job_id:${waConv}`);
    });
  } finally {
    svc.setFollowupQueueForTests(null);
    svc.setProactiveGlobalForTests(null);
    await fx.cleanup();
    redis.disconnect();
  }
});

async function waitFor(check: () => Promise<boolean>, ms = 4000): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail('timeout');
}

// ── web-99d: tono de los intentos 1 y 2 ──

const OLD_ATTEMPT_1 = 'Laura, ¿te queda mejor el jueves a las 10:00 a. m. o el viernes a las 4:00 p. m.? Con uno de los dos te dejo lista la valoración.';

test('99d: instrucciones del intento 1 (reformular) y 2 (cambiar de ángulo) en el caso de la clínica', () => {
  const s1 = buildDecisionPrompt(CLINIC_INPUT).system;
  assert.match(s1, /do NOT repeat the assistant's last question word for word: rephrase it so it is easier to answer/);
  assert.match(s1, /one word or a number, or ask only for the part of the day: morning or afternoon/);
  const s2 = buildDecisionPrompt({ ...CLINIC_INPUT, attempt: 2 }).system;
  assert.match(s2, /Do NOT repeat the question or the options of attempt 1 or of the assistant's last reply/);
  assert.match(s2, /only if it appears in the conversation or the business information; otherwise ask what is keeping them from deciding/);
  assert.match(s2, /end with one short open question/);
});

test('99d: el intento 2 no puede contener la misma pregunta de horarios del intento 1', () => {
  const lastAgent = CLINIC_HISTORY[1]!.content;
  // la versión de antes del ajuste: cierra con la misma pregunta de horarios → se bloquea
  const repeated =
    'Laura, te cuento algo que puede ayudarte a decidir: el blanqueamiento LED aclara entre 2 y 4 tonos en una sola sesión. ¿Te sirve más el jueves a las 10:00 a. m. o el viernes a las 4:00 p. m.?';
  assert.equal(repeatsQuestion(repeated, [OLD_ATTEMPT_1, lastAgent]), true);
  assert.equal(isTooSimilar(repeated, [OLD_ATTEMPT_1]), false, 'el texto completo no es parecido: lo detecta la pregunta');
  // cambia de ángulo → sale
  assert.equal(repeatsQuestion('Por si te ayuda: aclara de 2 a 4 tonos en una sesión. ¿Hay algo que te haga dudar?', [OLD_ATTEMPT_1, lastAgent]), false);
  assert.equal(repeatsQuestion('Sin preguntas, solo un dato útil.', [OLD_ATTEMPT_1]), false);
});
