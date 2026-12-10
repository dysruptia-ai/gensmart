/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * Entrenamiento (web-54). Las funciones puras corren siempre; con TRAINING_DB_TEST=1, el análisis con un
 * modelo falso (nunca el real), las rutas, los permisos y publicar sin pisar el prompt. Cada test crea sus
 * propias organizaciones y borra solo esas filas.
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyTrainingBlock,
  changeTrainingBlock,
  fingerprint,
  groupingPrompt,
  NOT_CUSTOMER_ASKED_SQL,
  parseGrouping,
  sortCauses,
  trainingBlockEdited,
  TRAINING_HEADING,
  type CauseListItem,
} from './training.service';
import { monthStarts, periodBounds, resolvedAlonePctExcluding } from './reports.service';

const dbEnabled = process.env['TRAINING_DB_TEST'] === '1';

const WIZARD = 'Eres Ana.\n\n<!-- gensmart:wizard 1a2b3c4d -->\n## Objetivo\nVender.\n<!-- /gensmart:wizard -->';

test('web-76: pedir una persona no es una causa ni una regla', () => {
  assert.equal(NOT_CUSTOMER_ASKED_SQL, "COALESCE(e.data->>'reason', '') <> 'customer_asked'");
  for (const lang of ['es', 'en'] as const) {
    const p = groupingPrompt('Eres Ana.', lang);
    assert.ok(!p.includes('explicitly asks to talk to someone'));
    assert.ok(p.includes('Never write a rule about handing the conversation to a person when the customer asks for one'));
  }
  // 10 conversaciones, 6 resueltas solas, 2 donde el cliente pidió una persona: 6 de 8
  assert.equal(resolvedAlonePctExcluding(6, 10, 2), 75);
  assert.equal(resolvedAlonePctExcluding(0, 2, 2), null);
  assert.equal(resolvedAlonePctExcluding(3, 4, 0), 75);
});

test('applyTrainingBlock: agrega, reemplaza y quita el bloque sin tocar el resto', () => {
  const one = applyTrainingBlock(WIZARD, [{ title: 'Descuentos', rule: 'Ofrece el 10 %\n a partir de 50.' }], 'es');
  assert.ok(one.startsWith(WIZARD));
  const body1 = `${TRAINING_HEADING.es}\n- **Descuentos:** Ofrece el 10 % a partir de 50.`;
  assert.ok(one.includes(`<!-- gensmart:training ${fingerprint(body1)} -->\n${body1}\n<!-- /gensmart:training -->`));
  // reemplaza en su lugar, aunque haya texto después
  const edited = `${one}\n\nNota final.`;
  const two = applyTrainingBlock(edited, [{ title: 'Descuentos', rule: 'Ofrece el 12 %.' }, { title: 'Facturas', rule: 'Pide el NIT.' }], 'es');
  assert.ok(two.startsWith(WIZARD));
  assert.ok(two.endsWith('Nota final.'));
  assert.equal(two.match(/<!-- gensmart:training [0-9a-f]{8} -->/g)?.length, 1);
  assert.ok(two.includes('- **Descuentos:** Ofrece el 12 %.\n- **Facturas:** Pide el NIT.'));
  // sin reglas, se va el bloque
  assert.equal(applyTrainingBlock(two, [], 'es'), `${WIZARD}\n\nNota final.`);
  const bodyX = `${TRAINING_HEADING.en}\n- **X:** Y.`;
  assert.equal(applyTrainingBlock('', [{ title: 'X', rule: 'Y.' }], 'en'), `<!-- gensmart:training ${fingerprint(bodyX)} -->\n${bodyX}\n<!-- /gensmart:training -->`);
  assert.equal(applyTrainingBlock('Hola', [], 'es'), 'Hola');
});

test('el bloque editado a mano: se detecta y se conserva al publicar y al quitar', () => {
  const pub = [
    { id: 'a', title: 'Descuentos', rule: 'Ofrece el 10 %.' },
    { id: 'b', title: 'Facturas', rule: 'Pide el NIT.' },
  ];
  const own = applyTrainingBlock(WIZARD, pub, 'es');
  assert.equal(trainingBlockEdited(own, pub, 'es'), false);
  // propio: se reescribe entero, en su lugar
  const r0 = changeTrainingBlock(own, pub, 'a', { kind: 'upsert', title: 'Descuentos', rule: 'Ofrece el 12 %.' }, 'es');
  assert.equal(r0.edited, false);
  assert.ok(r0.prompt.includes('- **Descuentos:** Ofrece el 12 %.\n- **Facturas:** Pide el NIT.'));
  assert.equal(trainingBlockEdited(r0.prompt, [{ ...pub[0]!, rule: 'Ofrece el 12 %.' }, pub[1]!], 'es'), false);
  // quitar la última regla propia quita el bloque
  assert.equal(changeTrainingBlock(applyTrainingBlock(WIZARD, [pub[0]!], 'es'), [pub[0]!], 'a', { kind: 'remove', title: 'Descuentos' }, 'es').prompt, WIZARD);

  // a mano: alguien cambió el texto de Facturas y agregó una línea propia
  const hand = own.replace('Pide el NIT.', 'Pide el NIT y el correo.').replace('<!-- /gensmart:training -->', '- Nunca prometas envío gratis.\n<!-- /gensmart:training -->');
  assert.equal(trainingBlockEdited(hand, pub, 'es'), true);
  const r1 = changeTrainingBlock(hand, pub, 'c', { kind: 'upsert', title: 'Colores', rule: 'Ofrece los que hay.' }, 'es');
  assert.equal(r1.edited, true);
  assert.ok(r1.prompt.includes('- **Facturas:** Pide el NIT y el correo.\n- Nunca prometas envío gratis.\n- **Colores:** Ofrece los que hay.\n<!-- /gensmart:training -->'));
  assert.equal(trainingBlockEdited(r1.prompt, [...pub, { id: 'c', title: 'Colores', rule: 'Ofrece los que hay.' }], 'es'), true, 'sigue siendo a mano');
  // reemplaza solo la viñeta con ese título exacto
  const r2 = changeTrainingBlock(r1.prompt, pub, 'a', { kind: 'upsert', title: 'Descuentos', rule: 'Ofrece el 15 %.' }, 'es');
  assert.ok(r2.found);
  assert.ok(r2.prompt.includes('- **Descuentos:** Ofrece el 15 %.\n- **Facturas:** Pide el NIT y el correo.'));
  assert.equal(r2.prompt.match(/Descuentos/g)?.length, 1);
  // quitar a mano: solo esa viñeta
  const r3 = changeTrainingBlock(r2.prompt, pub, 'b', { kind: 'remove', title: 'Facturas' }, 'es');
  assert.ok(r3.found);
  assert.ok(!r3.prompt.includes('Facturas'));
  assert.ok(r3.prompt.includes('Nunca prometas envío gratis.'));
  assert.ok(r3.prompt.startsWith(WIZARD));
  // título que ya no está: no cambia nada
  const r4 = changeTrainingBlock(r3.prompt, pub, 'b', { kind: 'remove', title: 'Facturas' }, 'es');
  assert.equal(r4.found, false);
  assert.equal(r4.prompt, r3.prompt);

  // bloque de web-54 (sin huella): propio si coincide con lo publicado
  const legacy = `${WIZARD}\n\n<!-- gensmart:training -->\n${TRAINING_HEADING.es}\n- **Descuentos:** Ofrece el 10 %.\n- **Facturas:** Pide el NIT.\n<!-- /gensmart:training -->`;
  assert.equal(trainingBlockEdited(legacy, pub, 'es'), false);
  assert.equal(trainingBlockEdited(legacy.replace('10 %', '11 %'), pub, 'es'), true);
  // borraron el bloque teniendo reglas publicadas: se agrega uno nuevo solo con esta regla
  const r5 = changeTrainingBlock(WIZARD, pub, 'c', { kind: 'upsert', title: 'Colores', rule: 'Ofrece los que hay.' }, 'es');
  assert.equal(r5.edited, true);
  assert.ok(r5.prompt.endsWith(`<!-- gensmart:training -->\n${TRAINING_HEADING.es}\n- **Colores:** Ofrece los que hay.\n<!-- /gensmart:training -->`));
});

test('parseGrouping: valida, ignora referencias desconocidas y descarta causas sin pedidos', () => {
  const reqs = new Map([
    ['r1', 'e1'],
    ['r2', 'e2'],
    ['r3', 'e3'],
  ]);
  const causes = new Map([['c1', 'cause-1']]);
  const ok = parseGrouping(
    'Aquí va: {"assignments":[{"request":"r1","cause":"c1"},{"request":"r2","cause":"n1"},{"request":"r3","cause":"c9"},{"request":"r1","cause":"n1"}],' +
      '"newCauses":[{"key":"n1","title":"Facturas","summary":"Piden factura","pattern":"…","rule":"Pide el NIT."},{"key":"n2","title":"Sola","rule":"x"}]}',
    reqs,
    causes
  );
  assert.ok(ok);
  assert.deepEqual(ok.assignments.get('e1'), { existing: 'cause-1' });
  assert.deepEqual(ok.assignments.get('e2'), { fresh: 'n1' });
  assert.equal(ok.assignments.has('e3'), false);
  assert.deepEqual([...ok.newCauses.keys()], ['n1']);
  assert.equal(parseGrouping('no es JSON', reqs, causes), null);
  assert.equal(parseGrouping('{"assignments": "x"}', reqs, causes), null);
  assert.equal(parseGrouping('{"assignments":[],"newCauses":[{"key":"n1","title":"","rule":"x"}]}', reqs, causes), null);
});

test('sortCauses: abiertas por cantidad, después publicadas, al final descartadas', () => {
  const c = (id: string, status: CauseListItem['status'], count: number): CauseListItem => ({
    id,
    title: id,
    summary: '',
    status,
    count,
    publishedVersion: null,
  });
  const sorted = sortCauses([c('d', 'dismissed', 50), c('p', 'published', 9), c('o1', 'open', 2), c('o2', 'open', 7)]);
  assert.deepEqual(
    sorted.map((x) => x.id),
    ['o2', 'o1', 'p', 'd']
  );
});

test('periodBounds 90d y monthStarts en la zona local', () => {
  const now = new Date('2026-12-01T15:00:00Z');
  const q = periodBounds('90d', 'America/Bogota', now);
  assert.equal(q.start.toISOString(), '2026-09-03T05:00:00.000Z');
  assert.equal(q.prevStart.toISOString(), '2026-06-05T05:00:00.000Z');
  const m = monthStarts('America/Bogota', 6, now);
  assert.deepEqual(
    m.map((x) => `${x.year}-${x.month}`),
    ['2026-7', '2026-8', '2026-9', '2026-10', '2026-11', '2026-12']
  );
  assert.equal(m[5]!.start.toISOString(), '2026-12-01T05:00:00.000Z');
  // diciembre → enero cruza el año
  assert.deepEqual(
    monthStarts('UTC', 3, new Date('2027-01-10T00:00:00Z')).map((x) => `${x.year}-${x.month}`),
    ['2026-11', '2026-12', '2027-1']
  );
});

test('entrenamiento con la base', { skip: !dbEnabled }, async () => {
  const { startInboxFixture, errorCode } = await import('./inbox-test-fixture');
  const training = await import('./training.service');
  const fx = await startInboxFixture('itrain');
  const realChat = training.trainingDeps.chat;
  try {
    const org = await fx.makeOrg('pro');
    await fx.query(`UPDATE organizations SET settings = COALESCE(settings, '{}'::jsonb) || '{"language":"es","timezone":"America/Bogota"}' WHERE id = $1`, [org]);
    const owner = await fx.makeUser(org, 'Camila', 'owner');
    const member = await fx.makeUser(org, 'Ana', 'member');
    const agent = await fx.makeAgent(org, 'Ventas');
    const other = await fx.makeAgent(org, 'Soporte');
    await fx.query(`UPDATE agents SET system_prompt = $2, handoff_config = '{"enabled":true}'::jsonb WHERE id = $1`, [agent, WIZARD]);

    const handoff = async (agentId: string, summary: string | null, minutesAgo: number, ai?: string): Promise<{ conv: string; event: string }> => {
      const conv = await fx.makeConversation(org, agentId);
      const ev = await fx.query<{ id: string }>(
        `INSERT INTO conversation_events (organization_id, conversation_id, type, data, created_at)
         VALUES ($1, $2, 'handoff_requested', $3, NOW() - make_interval(mins => $4)) RETURNING id`,
        [org, conv, JSON.stringify(summary ? { reason: 'could_not_solve', teamSummary: summary } : { reason: 'agent_paused' }), minutesAgo]
      );
      const event = ev.rows[0]!.id;
      if (ai) {
        await fx.query(
          `INSERT INTO conversation_ai_outputs (organization_id, conversation_id, kind, anchor_id, content) VALUES ($1, $2, 'summary', $3, $4)`,
          [org, conv, event, JSON.stringify({ text: ai })]
        );
      }
      return { conv, event };
    };

    const h1 = await handoff(agent, 'Pide precio especial por 200 uniformes.', 300);
    const h2 = await handoff(agent, 'Quiere factura a nombre de su empresa con NIT.', 200);
    const h3 = await handoff(agent, null, 100, 'Pregunta si hay descuento por 80 unidades.');
    await handoff(agent, null, 50); // sin resumen: no va al modelo
    await handoff(other, 'Otra cosa', 10);

    // una causa existente (abierta) y otra descartada (no se manda)
    const existing = await fx.query<{ id: string }>(
      `INSERT INTO training_causes (organization_id, agent_id, title, summary, rule_draft) VALUES ($1, $2, 'Descuentos por volumen', 'Pedidos grandes', 'Ofrece el 10 %.') RETURNING id`,
      [org, agent]
    );
    const causeId = existing.rows[0]!.id;
    await fx.query(
      `INSERT INTO training_causes (organization_id, agent_id, title, status, dismissed_at) VALUES ($1, $2, 'Spam', 'dismissed', NOW())`,
      [org, agent]
    );

    // la organización tiene clave propia: el análisis no la usa nunca
    await fx.query(`UPDATE organizations SET plan = 'enterprise', byo_openai_key_encrypted = 'x' WHERE id = $1`, [org]);
    const usageBefore = await fx.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM conversation_ai_outputs WHERE organization_id = $1`, [org]);

    const calls: Array<{ byoApiKey?: string; system?: string; content: string }> = [];
    training.trainingDeps.chat = async (p) => {
      calls.push({ byoApiKey: p.byoApiKey, system: p.system, content: String(p.messages[0]?.content ?? '') });
      const content = String(p.messages[0]?.content ?? '');
      const key = (needle: string): string => content.split('\n').find((l) => l.includes(needle))?.split(' ')[0] ?? 'r?';
      return {
        content: JSON.stringify({
          assignments: [
            { request: key('200 uniformes'), cause: 'c1' },
            { request: key('80 unidades'), cause: 'c1' },
            { request: key('NIT'), cause: 'n1' },
          ],
          newCauses: [{ key: 'n1', title: 'Facturación empresarial', summary: 'Piden factura con NIT', pattern: 'Siempre igual.', rule: 'Pide razón social y NIT.' }],
        }),
        usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
        finishReason: 'stop',
      };
    };

    // Solo: no analiza
    await fx.query(`UPDATE organizations SET plan = 'solo' WHERE id = $1`, [org]);
    assert.deepEqual(await training.analyzeAgent(agent, org), { status: 'skipped', reason: 'plan' });
    assert.equal(calls.length, 0);
    await fx.query(`UPDATE organizations SET plan = 'enterprise' WHERE id = $1`, [org]);

    const due = await training.findDueAgents(10000);
    assert.ok(due.some((d) => d.agentId === agent));

    const r = await training.analyzeAgent(agent, org);
    assert.deepEqual(r, { status: 'done', requests: 3, assigned: 3, newCauses: 1 });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.byoApiKey, undefined);
    assert.ok(calls[0]!.system!.includes('Eres Ana.'));
    assert.ok(calls[0]!.content.includes('Descuentos por volumen'));
    assert.ok(!calls[0]!.content.includes('Spam'), 'las descartadas no se mandan');
    assert.ok(!calls[0]!.content.includes('Otra cosa'), 'solo los pedidos de este agente');
    assert.ok(!calls[0]!.content.includes('Cliente '), 'sin nombres de contacto');
    const usageAfter = await fx.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM conversation_ai_outputs WHERE organization_id = $1`, [org]);
    assert.equal(usageAfter.rows[0]!.n, usageBefore.rows[0]!.n, 'sin reservas ni cobro');

    const links = await fx.query<{ cause_id: string; event_id: string }>(
      `SELECT cause_id, event_id FROM training_cause_events WHERE organization_id = $1`,
      [org]
    );
    assert.equal(links.rows.length, 3);
    assert.equal(links.rows.find((l) => l.event_id === h1.event)!.cause_id, causeId);
    assert.equal(links.rows.find((l) => l.event_id === h3.event)!.cause_id, causeId);
    const fresh = links.rows.find((l) => l.event_id === h2.event)!.cause_id;
    assert.notEqual(fresh, causeId);

    // 24 h: la siguiente vuelta no lo toca
    assert.deepEqual(await training.analyzeAgent(agent, org), { status: 'skipped', reason: 'busy' });
    assert.ok(!(await training.findDueAgents(10000)).some((d) => d.agentId === agent));

    // JSON inválido: last_error y vuelve a quedar pendiente
    await handoff(agent, 'Pregunta por colores fuera de catálogo.', 5);
    await fx.query(`UPDATE training_runs SET last_run_at = NOW() - interval '25 hours' WHERE agent_id = $1`, [agent]);
    training.trainingDeps.chat = async () => ({ content: 'lo siento', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }, finishReason: 'stop' });
    const bad = await training.analyzeAgent(agent, org);
    assert.equal(bad.status, 'failed');
    const run = await fx.query<{ last_error: string | null; last_run_at: Date }>(`SELECT last_error, last_run_at FROM training_runs WHERE agent_id = $1`, [agent]);
    assert.match(run.rows[0]!.last_error ?? '', /invalid JSON/);
    assert.ok(new Date(run.rows[0]!.last_run_at).getTime() < Date.now() - 24 * 3600000, 'se reintenta en la próxima vuelta');
    assert.ok((await training.findDueAgents(10000)).some((d) => d.agentId === agent));
    training.trainingDeps.chat = realChat;

    // ── rutas ──
    const list = await fx.call(member.token, 'GET', `/training?period=30d`);
    assert.equal(list.status, 200);
    assert.equal(list.json['agentId'], agent, 'por defecto, el de más pedidos');
    assert.equal(list.json['canEdit'], false);
    assert.equal(list.json['analysisAllowed'], true);
    assert.equal(list.json['handoffEnabled'], true);
    assert.equal(list.json['pendingAnalysis'], true);
    assert.equal(list.json['nextVersion'], 1);
    const metrics = list.json['metrics'] as Record<string, unknown>;
    assert.equal(metrics['askedHelp'], 5);
    assert.equal((metrics['months'] as unknown[]).length, 6);
    const causes = list.json['causes'] as Array<{ id: string; status: string; count: number }>;
    assert.deepEqual(
      causes.map((c) => [c.status, c.count]),
      [
        ['open', 2],
        ['open', 1],
        ['dismissed', 0],
      ]
    );
    assert.equal((await fx.call(owner.token, 'GET', '/training?period=1y')).status, 400);
    assert.equal((await fx.call(owner.token, 'GET', '/training?period=90d')).status, 200);
    assert.equal((await fx.call(owner.token, 'GET', `/training?agentId=${other}`)).json['agentId'], other);

    const detail = await fx.call(member.token, 'GET', `/training/causes/${causeId}?period=30d`);
    assert.equal(detail.status, 200);
    assert.equal(detail.json['count'], 2);
    const examples = detail.json['examples'] as Array<{ conversationId: string; summary: string; channel: string }>;
    assert.equal(examples.length, 2);
    assert.equal(examples[0]!.conversationId, h3.conv);
    assert.equal(examples[0]!.summary, 'Pregunta si hay descuento por 80 unidades.');

    // miembros: solo lectura
    assert.equal((await fx.call(member.token, 'PATCH', `/training/causes/${causeId}`, { ruleDraft: 'x' })).status, 403);
    assert.equal((await fx.call(member.token, 'POST', `/training/causes/${causeId}/publish`)).status, 403);
    assert.equal((await fx.call(member.token, 'POST', `/training/causes/${causeId}/dismiss`)).status, 403);
    assert.equal((await fx.call(member.token, 'POST', `/training/causes/${causeId}/restore`)).status, 403);
    assert.equal((await fx.call(member.token, 'POST', `/training/causes/${causeId}/unpublish`)).status, 403);
    assert.equal((await fx.call(member.token, 'POST', `/training/causes/${causeId}/preview-prompt`, { ruleDraft: 'Ofrece el 15 %.' })).status, 200);

    // aislamiento por organización
    const org2 = await fx.makeOrg('pro');
    const intruder = await fx.makeUser(org2, 'Otro', 'owner');
    assert.equal((await fx.call(intruder.token, 'GET', `/training/causes/${causeId}`)).status, 404);
    assert.equal((await fx.call(intruder.token, 'POST', `/training/causes/${causeId}/publish`)).status, 404);
    assert.equal((await fx.call(intruder.token, 'GET', `/training?agentId=${agent}`)).status, 404);

    // editar y probar
    const patched = await fx.call(owner.token, 'PATCH', `/training/causes/${causeId}`, { ruleDraft: 'Para 50 unidades o más, ofrece el 10 %.' });
    assert.equal(patched.status, 200);
    assert.equal((await fx.call(owner.token, 'PATCH', `/training/causes/${causeId}`, { ruleDraft: '' })).status, 400);
    assert.equal((await fx.call(owner.token, 'PATCH', `/training/causes/${causeId}`, { status: 'published' })).status, 400);
    const preview = await fx.call(owner.token, 'POST', `/training/causes/${causeId}/preview-prompt`, { ruleDraft: 'Ofrece el 15 %.' });
    assert.ok((preview.json['systemPrompt'] as string).startsWith(WIZARD));
    assert.ok((preview.json['systemPrompt'] as string).includes('- **Descuentos por volumen:** Ofrece el 15 %.'));
    const still = await fx.query<{ system_prompt: string }>('SELECT system_prompt FROM agents WHERE id = $1', [agent]);
    assert.equal(still.rows[0]!.system_prompt, WIZARD, 'probar no guarda nada');

    // publicar: bloque propio, resto intacto, versión nueva
    const pub = await fx.call(owner.token, 'POST', `/training/causes/${causeId}/publish`);
    assert.equal(pub.status, 200);
    assert.equal(pub.json['version'], 1);
    const p1 = (await fx.query<{ system_prompt: string }>('SELECT system_prompt FROM agents WHERE id = $1', [agent])).rows[0]!.system_prompt;
    assert.ok(p1.startsWith(WIZARD));
    assert.ok(p1.includes(`${TRAINING_HEADING.es}\n- **Descuentos por volumen:** Para 50 unidades o más, ofrece el 10 %.`));
    const v1 = await fx.query<{ system_prompt: string }>('SELECT system_prompt FROM agent_versions WHERE agent_id = $1 AND version = 1', [agent]);
    assert.equal(v1.rows[0]!.system_prompt, p1);
    assert.equal((await fx.call(owner.token, 'POST', `/training/causes/${causeId}/publish`)).status, 409);
    assert.equal(errorCode(await fx.call(owner.token, 'POST', `/training/causes/${causeId}/publish`)), 'NOTHING_TO_PUBLISH');

    // un cambio a mano fuera del bloque se respeta; la segunda causa se agrega como otra viñeta
    await fx.query(`UPDATE agents SET system_prompt = $2 WHERE id = $1`, [agent, `${p1}\n\nNo uses emojis.`]);
    const pub2 = await fx.call(owner.token, 'POST', `/training/causes/${fresh}/publish`, { ruleDraft: 'Pide razón social, NIT y correo.' });
    assert.equal(pub2.json['version'], 2);
    // y editar la ya publicada reemplaza su viñeta
    const pub3 = await fx.call(owner.token, 'POST', `/training/causes/${causeId}/publish`, { ruleDraft: 'Ofrece el 12 %.' });
    assert.equal(pub3.json['version'], 3);
    const p3 = (await fx.query<{ system_prompt: string }>('SELECT system_prompt FROM agents WHERE id = $1', [agent])).rows[0]!.system_prompt;
    assert.ok(p3.startsWith(WIZARD));
    assert.ok(p3.endsWith('No uses emojis.'));
    assert.ok(p3.includes('- **Descuentos por volumen:** Ofrece el 12 %.\n- **Facturación empresarial:** Pide razón social, NIT y correo.'));
    assert.equal(p3.match(/Descuentos por volumen/g)?.length, 1);

    // bloqueo por variables de configuración: no se toca el prompt
    await fx.query(
      `UPDATE agents SET config_variables_schema_overrides = '[{"key":"api_key","type":"text","label_en":"API key","label_es":"Clave","required":true}]'::jsonb WHERE id = $1`,
      [agent]
    );
    const blockedCause = await fx.query<{ id: string }>(
      `INSERT INTO training_causes (organization_id, agent_id, title, rule_draft) VALUES ($1, $2, 'Colores', 'Ofrece los que hay.') RETURNING id`,
      [org, agent]
    );
    const blocked = await fx.call(owner.token, 'POST', `/training/causes/${blockedCause.rows[0]!.id}/publish`);
    assert.equal(blocked.status, 400);
    assert.equal(errorCode(blocked), 'config_variables_required_missing');
    const afterBlocked = (await fx.query<{ system_prompt: string }>('SELECT system_prompt FROM agents WHERE id = $1', [agent])).rows[0]!.system_prompt;
    assert.equal(afterBlocked, p3, 'el prompt no cambia');
    await fx.query(`UPDATE agents SET config_variables_schema_overrides = '[]'::jsonb WHERE id = $1`, [agent]);

    // descartar y restaurar
    assert.equal((await fx.call(owner.token, 'POST', `/training/causes/${causeId}/dismiss`)).status, 409, 'publicada: no se descarta');
    const dis = await fx.call(owner.token, 'POST', `/training/causes/${blockedCause.rows[0]!.id}/dismiss`);
    assert.equal((dis.json['cause'] as { status: string }).status, 'dismissed');
    const res2 = await fx.call(owner.token, 'POST', `/training/causes/${blockedCause.rows[0]!.id}/restore`);
    assert.equal((res2.json['cause'] as { status: string }).status, 'open');

    // efecto: "Midiendo…" recién publicada
    const withVersions = await fx.call(owner.token, 'GET', `/training?agentId=${agent}`);
    const versions = withVersions.json['versions'] as Array<{ version: number; causes: Array<{ effect: { before: number; measuring: boolean } }> }>;
    assert.deepEqual(
      versions.map((v) => v.version),
      [3, 2, 1]
    );
    assert.equal(versions[0]!.causes[0]!.effect.measuring, true);
    assert.equal(versions[0]!.causes[0]!.effect.before, 2);
    assert.equal(versions[2]!.causes.length, 1, 'v1 conserva su publicación en el historial');

    // la comparación no cambia entre dos llamadas seguidas con los mismos datos
    const c1 = await fx.call(owner.token, 'GET', `/training?agentId=${agent}&period=90d`);
    const c2 = await fx.call(owner.token, 'GET', `/training?agentId=${agent}&period=90d`);
    const pick = (r: { json: Record<string, unknown> }) => {
      const m = r.json['metrics'] as Record<string, unknown>;
      const per = m['period'] as { start: string };
      return [m['askedHelp'], m['prevAskedHelp'], per.start, m['previous']];
    };
    assert.deepEqual(pick(c2), pick(c1));
    const { buildAgentHelpReport } = await import('./reports.service');
    const fixed = new Date('2026-12-02T15:00:00Z');
    const b1 = await buildAgentHelpReport({ organizationId: org, agentId: agent, period: '90d', timeZone: 'America/Bogota', now: fixed });
    const b2 = await buildAgentHelpReport({ organizationId: org, agentId: agent, period: '90d', timeZone: 'America/Bogota', now: new Date(fixed.getTime() + 5 * 60000) });
    assert.equal(b1.prevAskedHelp, b2.prevAskedHelp);
    assert.equal(b1.previous.start, b2.previous.start);

    // quitar la regla: viñeta fuera, versión nueva, causa abierta, "Regla quitada" en el historial
    const beforeRemove = (await fx.query<{ system_prompt: string }>('SELECT system_prompt FROM agents WHERE id = $1', [agent])).rows[0]!.system_prompt;
    assert.ok(beforeRemove.includes('Facturación empresarial'));
    const rem = await fx.call(owner.token, 'POST', `/training/causes/${fresh}/unpublish`);
    assert.equal(rem.status, 200);
    assert.equal(rem.json['version'], 4);
    assert.equal((rem.json['cause'] as { status: string; publishedVersion: number | null }).status, 'open');
    assert.equal((rem.json['cause'] as { publishedVersion: number | null }).publishedVersion, null);
    const afterRemove = (await fx.query<{ system_prompt: string }>('SELECT system_prompt FROM agents WHERE id = $1', [agent])).rows[0]!.system_prompt;
    assert.ok(!afterRemove.includes('Facturación empresarial'));
    assert.ok(afterRemove.includes('- **Descuentos por volumen:** Ofrece el 12 %.'));
    assert.ok(afterRemove.startsWith(WIZARD) && afterRemove.endsWith('No uses emojis.'));
    assert.equal((await fx.call(owner.token, 'POST', `/training/causes/${fresh}/unpublish`)).status, 409);
    const v4 = (await fx.call(owner.token, 'GET', `/training?agentId=${agent}`)).json['versions'] as Array<{ version: number; removed: Array<{ title: string }> }>;
    assert.deepEqual(v4[0]!.removed.map((x) => x.title), ['Facturación empresarial']);

    // a mano dentro del bloque: publicar otra causa conserva los cambios y lo avisa
    const handEdited = afterRemove.replace('Ofrece el 12 %.', 'Ofrece el 12 % (solo efectivo).');
    await fx.query(`UPDATE agents SET system_prompt = $2 WHERE id = $1`, [agent, handEdited]);
    assert.equal((await fx.call(owner.token, 'GET', `/training?agentId=${agent}`)).json['trainingBlockEdited'], true);
    const pubHand = await fx.call(owner.token, 'POST', `/training/causes/${blockedCause.rows[0]!.id}/publish`);
    assert.equal(pubHand.status, 200);
    assert.equal(pubHand.json['edited'], true);
    const p5 = (await fx.query<{ system_prompt: string }>('SELECT system_prompt FROM agents WHERE id = $1', [agent])).rows[0]!.system_prompt;
    assert.ok(p5.includes('- **Descuentos por volumen:** Ofrece el 12 % (solo efectivo).\n- **Colores:** Ofrece los que hay.'));

    // Solo: los números sí, el análisis no
    const soloOrg = await fx.makeOrg('solo');
    const soloOwner = await fx.makeUser(soloOrg, 'Solo', 'owner');
    await fx.makeAgent(soloOrg);
    const solo = await fx.call(soloOwner.token, 'GET', '/training');
    assert.equal(solo.status, 200);
    assert.equal(solo.json['analysisAllowed'], false);
    assert.deepEqual(solo.json['causes'], []);
    assert.ok(solo.json['metrics']);
    assert.equal((await fx.call(soloOwner.token, 'GET', `/training/causes/${causeId}`)).status, 403);
    // sin agentes
    const emptyOrg = await fx.makeOrg('pro');
    const emptyOwner = await fx.makeUser(emptyOrg, 'Vacía', 'owner');
    assert.deepEqual((await fx.call(emptyOwner.token, 'GET', '/training')).json['agents'], []);
  } finally {
    training.trainingDeps.chat = realChat;
    await fx.cleanup();
  }
});

// El import del servicio arrastra `config/redis` y `config/queues`, que abren sus conexiones a Redis al
// cargarse; sin cerrarlas, el proceso de la prueba no termina aunque todo pase.
after(async () => {
  const { redis } = await import('../config/redis');
  const { Queue } = await import('bullmq');
  const queues = Object.values(await import('../config/queues')).filter((q): q is InstanceType<typeof Queue> => q instanceof Queue);
  // `close()` no cierra una conexión pasada desde fuera (BullMQ la trata como compartida): se cierra aparte
  await Promise.all(queues.map(async (q) => {
    await q.close();
    (await q.client).disconnect();
  }));
  redis.disconnect();
});
