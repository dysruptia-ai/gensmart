/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-80: Claude Haiku 5.5 como modelo de GenSmart (decisión de Genner y Nilson, 11 dic. 2026).
 * - Siempre: la lista de modelos es la misma en todos los planes, con clave propia y en el agente de demo;
 *   un modelo quitado se resuelve a Haiku 5.5; catálogo, plantillas y migración.
 * - Con WEB80_DB_TEST=1: el servidor rechaza crear, guardar y publicar con un modelo quitado (también en
 *   Enterprise con clave propia); "Probar" con un modelo quitado responde con Haiku 5.5; una plantilla
 *   con un modelo quitado crea el agente en Haiku 5.5; la migración 107 pasa todo a Haiku 5.5 y es idempotente.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import {
  AGENT_LLM_MODELS,
  AGENT_LLM_MODEL_PROVIDERS,
  DEFAULT_LLM_MODEL,
  DEFAULT_LLM_PROVIDER,
  PLAN_LIMITS,
  PARTNER_PLAN_LIMITS,
  isAgentLlmModelAllowed,
  limitsForAgent,
  planLimitsOf,
  resolveAgentLlmModel,
} from '@gensmart/shared';
import { LLM_MODELS } from './llm.service';

const REMOVED = ['claude-sonnet-5', 'claude-sonnet-4-20250514', 'claude-haiku-4-5-20251001', 'gpt-4o'];
const KEPT = ['claude-haiku-5-5', 'gpt-4o-mini', 'z-ai/glm-4.6', 'deepseek/deepseek-v3.2'];
const sorted = (a: readonly string[]) => [...a].sort();

const MIGRATION = path.join(__dirname, '../db/migrations/107_agent-models-haiku-5-5.sql');
const SEED = path.join(__dirname, '../db/seeds/agent-templates.seed.ts');

test('la misma lista en todos los planes, con clave propia (Enterprise) y en el agente de demo', () => {
  assert.deepEqual(sorted(AGENT_LLM_MODELS), sorted(KEPT));
  for (const plan of Object.keys(PLAN_LIMITS) as Array<keyof typeof PLAN_LIMITS>) {
    assert.deepEqual(sorted(PLAN_LIMITS[plan].allowedModels), sorted(KEPT), plan);
  }
  assert.equal(PLAN_LIMITS.enterprise.byoApiKey, true, 'Enterprise sigue con clave propia, sin modelos extra');
  assert.deepEqual(sorted(PARTNER_PLAN_LIMITS.allowedModels), sorted(KEPT));
  assert.deepEqual(sorted(limitsForAgent('solo', { partner_demo_of: 'p' }).allowedModels), sorted(KEPT));
  assert.deepEqual(sorted(planLimitsOf('desconocido').allowedModels), sorted(KEPT));
  for (const m of REMOVED) assert.equal(isAgentLlmModelAllowed(m), false, m);
  assert.equal(DEFAULT_LLM_MODEL, 'claude-haiku-5-5');
  assert.equal(DEFAULT_LLM_PROVIDER, 'anthropic');
  assert.equal(AGENT_LLM_MODEL_PROVIDERS['claude-haiku-5-5'], 'anthropic');
});

test('un modelo quitado responde con Haiku 5.5; los permitidos se respetan', () => {
  for (const m of REMOVED) {
    assert.deepEqual(resolveAgentLlmModel(m.startsWith('gpt') ? 'openai' : 'anthropic', m), {
      provider: 'anthropic',
      model: 'claude-haiku-5-5',
      replaced: true,
    });
  }
  assert.deepEqual(resolveAgentLlmModel('openrouter', 'z-ai/glm-4.6'), { provider: 'openrouter', model: 'z-ai/glm-4.6', replaced: false });
  assert.deepEqual(resolveAgentLlmModel('openai', 'gpt-4o-mini'), { provider: 'openai', model: 'gpt-4o-mini', replaced: false });
});

test('el catálogo del servidor lista solo los modelos permitidos', () => {
  const ids = Object.values(LLM_MODELS).flatMap((p) => Object.keys(p));
  assert.deepEqual(sorted(ids), sorted(KEPT));
});

test('el worker y el chat de prueba resuelven el modelo antes de llamar al LLM', () => {
  const worker = fs.readFileSync(path.join(__dirname, '../workers/message.worker.ts'), 'utf8');
  assert.match(worker, /resolveAgentLlmModel\(agent\.llm_provider, agent\.llm_model\)/);
  assert.match(worker, /resolveAgentLlmModel\(gateRow\.llm_provider, gateRow\.llm_model\)/);
  const routes = fs.readFileSync(path.join(__dirname, '../routes/agents.ts'), 'utf8');
  assert.match(routes, /resolveAgentLlmModel\(agentResult\.llmProvider, agentResult\.llmModel\)/);
});

test('las plantillas del seed proponen todas Claude Haiku 5.5 (Anthropic)', () => {
  const seed = fs.readFileSync(SEED, 'utf8');
  const models = [...seed.matchAll(/defaultLlmModel: '([^']+)'/g)].map((m) => m[1]);
  const providers = [...seed.matchAll(/defaultLlmProvider: '([^']+)'/g)].map((m) => m[1]);
  assert.ok(models.length >= 17, `plantillas con modelo: ${models.length}`);
  assert.ok(models.every((m) => m === 'claude-haiku-5-5'), models.join(','));
  assert.ok(providers.every((p) => p === 'anthropic'), providers.join(','));
});

test('la migración 107 cubre agentes, versiones y plantillas, sin tocar updated_at', () => {
  const sql = fs.readFileSync(MIGRATION, 'utf8');
  const up = sql.split('-- Down Migration')[0]!;
  for (const t of ['UPDATE agents', 'UPDATE agent_versions', 'UPDATE agent_templates']) assert.ok(up.includes(t), t);
  for (const m of KEPT) assert.ok(up.includes(`'${m}'`), m);
  assert.ok(!/updated_at/.test(up.replace(/^--.*$/gm, '')));
});

/** Las sentencias del Up de la migración 107, sin comentarios. */
function migrationStatements(): string[] {
  const up = fs.readFileSync(MIGRATION, 'utf8').split('-- Down Migration')[0]!.replace(/^--.*$/gm, '');
  return up.split(';').map((s) => s.trim()).filter(Boolean);
}

const dbEnabled = process.env['WEB80_DB_TEST'] === '1';

test('plantillas: una con un modelo quitado crea el agente en Haiku 5.5', { skip: !dbEnabled }, async () => {
  const { query } = await import('../config/database');
  const { createFromTemplate } = await import('./agent.service');
  const suffix = Math.random().toString(36).slice(2, 10);
  const org = await query<{ id: string }>(`INSERT INTO organizations (name, slug, plan) VALUES ($1, $1, 'pro') RETURNING id`, [`iweb80t-${suffix}`]);
  const orgId = org.rows[0]!.id;
  const tpl = await query<{ id: string }>(
    `INSERT INTO agent_templates (name, description, category, system_prompt, variables, tools, language, default_llm_provider, default_llm_model, is_active)
     VALUES ($1, 'x', 'sales', 'Hola', '[]', '[]', 'es', 'anthropic', 'claude-sonnet-5', true) RETURNING id`,
    [`web80 ${suffix}`]
  );
  try {
    const agent = await createFromTemplate(orgId, 'pro', tpl.rows[0]!.id);
    const row = await query<{ llm_provider: string; llm_model: string }>('SELECT llm_provider, llm_model FROM agents WHERE id = $1', [agent.id]);
    assert.deepEqual(row.rows[0], { llm_provider: 'anthropic', llm_model: 'claude-haiku-5-5' });
  } finally {
    await query('DELETE FROM agents WHERE organization_id = $1', [orgId]);
    await query('DELETE FROM agent_templates WHERE id = $1', [tpl.rows[0]!.id]);
    await query('DELETE FROM organizations WHERE id = $1', [orgId]);
  }
});

test('migración 107: todo pasa a Haiku 5.5 y una segunda pasada no cambia nada', { skip: !dbEnabled }, async () => {
  const { query } = await import('../config/database');
  const suffix = Math.random().toString(36).slice(2, 10);
  const org = await query<{ id: string }>(`INSERT INTO organizations (name, slug, plan) VALUES ($1, $1, 'pro') RETURNING id`, [`iweb80m-${suffix}`]);
  const orgId = org.rows[0]!.id;
  const tplIds: string[] = [];
  try {
    const agentIds: string[] = [];
    for (const m of [...REMOVED, 'z-ai/glm-4.6']) {
      const provider = m.startsWith('gpt') ? 'openai' : m.includes('/') ? 'openrouter' : 'anthropic';
      const a = await query<{ id: string; updated_at: Date }>(
        `INSERT INTO agents (organization_id, name, system_prompt, llm_provider, llm_model, updated_at)
         VALUES ($1, $2, 'x', $3, $4, NOW() - interval '2 days') RETURNING id, updated_at`,
        [orgId, `A ${m}`, provider, m]
      );
      agentIds.push(a.rows[0]!.id);
      await query(
        `INSERT INTO agent_versions (agent_id, version, system_prompt, llm_provider, llm_model, temperature, max_tokens, context_window_messages, variables, tools)
         VALUES ($1, 1, 'x', $2, $3, 0.7, 512, 10, '[]', '[]')`,
        [a.rows[0]!.id, provider, m]
      );
    }
    for (const m of ['claude-sonnet-5', 'gpt-4o-mini']) {
      const t = await query<{ id: string }>(
        `INSERT INTO agent_templates (name, description, category, system_prompt, variables, tools, language, default_llm_provider, default_llm_model, is_active)
         VALUES ($1, 'x', 'sales', 'x', '[]', '[]', 'es', $2, $3, false) RETURNING id`,
        [`web80m ${m} ${suffix}`, m.startsWith('gpt') ? 'openai' : 'anthropic', m]
      );
      tplIds.push(t.rows[0]!.id);
    }

    const before = await query<{ updated_at: Date }>('SELECT updated_at FROM agents WHERE id = ANY($1) ORDER BY id', [agentIds]);
    for (const s of migrationStatements()) await query(s);

    const agents = await query<{ llm_provider: string; llm_model: string; name: string }>(
      'SELECT name, llm_provider, llm_model FROM agents WHERE id = ANY($1) ORDER BY name', [agentIds]
    );
    for (const r of agents.rows) {
      const expected = r.name === 'A z-ai/glm-4.6' ? { llm_provider: 'openrouter', llm_model: 'z-ai/glm-4.6' } : { llm_provider: 'anthropic', llm_model: 'claude-haiku-5-5' };
      assert.deepEqual({ llm_provider: r.llm_provider, llm_model: r.llm_model }, expected, r.name);
    }
    const versions = await query<{ llm_model: string }>('SELECT llm_model FROM agent_versions WHERE agent_id = ANY($1)', [agentIds]);
    assert.equal(versions.rows.filter((v) => v.llm_model === 'claude-haiku-5-5').length, REMOVED.length);
    const tpls = await query<{ default_llm_provider: string; default_llm_model: string }>(
      'SELECT default_llm_provider, default_llm_model FROM agent_templates WHERE id = ANY($1)', [tplIds]
    );
    assert.ok(tpls.rows.every((t) => t.default_llm_provider === 'anthropic' && t.default_llm_model === 'claude-haiku-5-5'));
    const after = await query<{ updated_at: Date }>('SELECT updated_at FROM agents WHERE id = ANY($1) ORDER BY id', [agentIds]);
    assert.deepEqual(after.rows, before.rows, 'no marca los agentes como "sin publicar"');

    // idempotente: la segunda pasada no encuentra nada
    let changed = 0;
    for (const s of migrationStatements()) changed += (await query(s)).rowCount ?? 0;
    assert.equal(changed, 0);
  } finally {
    await query('DELETE FROM agents WHERE organization_id = $1', [orgId]);
    if (tplIds.length) await query('DELETE FROM agent_templates WHERE id = ANY($1)', [tplIds]);
    await query('DELETE FROM organizations WHERE id = $1', [orgId]);
  }
});

// Va al final: el fixture cierra el pool de la base al terminar.
test('servidor: crear, guardar y publicar con un modelo quitado → 400; "Probar" responde con Haiku 5.5', { skip: !dbEnabled }, async () => {
  const { startInboxFixture, errorCode } = await import('./inbox-test-fixture');
  const { previewDeps } = await import('../routes/agents');
  const fx = await startInboxFixture('iweb80');
  const realChat = previewDeps.chat;
  try {
    for (const plan of ['solo', 'pro', 'enterprise']) {
      const org = await fx.makeOrg(plan);
      if (plan === 'enterprise') {
        // con clave propia tampoco: la lista es la misma
        await fx.query(`UPDATE organizations SET byo_anthropic_key_encrypted = 'x', byo_openai_key_encrypted = 'x' WHERE id = $1`, [org]);
      }
      const admin = await fx.makeUser(org, `Admin${plan}`, 'admin');
      const agent = await fx.makeAgent(org, `Ventas ${plan}`);

      for (const m of REMOVED) {
        const put = await fx.call(admin.token, 'PUT', `/agents/${agent}`, { llmProvider: m.startsWith('gpt') ? 'openai' : 'anthropic', llmModel: m });
        assert.equal(put.status, 400, `${plan} PUT ${m}`);
        assert.equal(errorCode(put), 'MODEL_NOT_ALLOWED');
        if (plan !== 'solo') {
          // en Solo el tope de 1 agente responde antes (403); en Pro y Enterprise llega a la validación del modelo
          const create = await fx.call(admin.token, 'POST', '/agents', {
            name: 'Nuevo', systemPrompt: 'x', llmProvider: 'anthropic', llmModel: m,
          });
          assert.equal(create.status, 400, `${plan} POST ${m}`);
          assert.equal(errorCode(create), 'MODEL_NOT_ALLOWED');
        }
      }
      for (const m of KEPT) {
        const put = await fx.call(admin.token, 'PUT', `/agents/${agent}`, { llmProvider: AGENT_LLM_MODEL_PROVIDERS[m as (typeof AGENT_LLM_MODELS)[number]], llmModel: m });
        assert.equal(put.status, 200, `${plan} PUT ${m}`);
      }

      // un agente que quedó con un modelo quitado: no se publica ni se vuelve a guardar ese modelo
      await fx.query(`UPDATE agents SET llm_provider = 'anthropic', llm_model = 'claude-sonnet-5' WHERE id = $1`, [agent]);
      const pub = await fx.call(admin.token, 'POST', `/agents/${agent}/publish`, {});
      assert.equal(pub.status, 400, `${plan} publish`);
      assert.equal(errorCode(pub), 'MODEL_NOT_ALLOWED');
      const same = await fx.call(admin.token, 'PUT', `/agents/${agent}`, { llmModel: 'claude-sonnet-5' });
      assert.equal(same.status, 400, `${plan} PUT del modelo que ya tenía`);

      // "Probar" con el modelo quitado guardado: responde con Haiku 5.5
      const calls: Array<{ provider: string; model: string }> = [];
      previewDeps.chat = async (p) => {
        calls.push({ provider: p.provider, model: p.model });
        return { content: 'Hola', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }, finishReason: 'stop' };
      };
      const ok = await fx.call(admin.token, 'POST', `/agents/${agent}/preview`, { message: 'hola' });
      assert.equal(ok.status, 200, `${plan} preview`);
      assert.deepEqual(calls[0], { provider: 'anthropic', model: 'claude-haiku-5-5' });
      await fx.call(admin.token, 'POST', `/agents/${agent}/preview/reset`, {});
      previewDeps.chat = realChat;
    }
  } finally {
    previewDeps.chat = realChat;
    await fx.cleanup();
  }
});
