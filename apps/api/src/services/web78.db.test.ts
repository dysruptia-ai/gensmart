/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-78 con Postgres real (opt-in: WEB78_DB_TEST=1, p. ej. docker compose up -d + migraciones). Sin la
 * variable se saltan, así que CI sin base no cambia.
 *
 * - Agente nuevo: nace con nombre, correo y teléfono; uno con datos indicados (duplicar, API) no se toca.
 * - Migración 105: las plantillas ganan los datos que les faltan, sin duplicar, y es idempotente.
 *   Los agentes existentes no se tocan.
 * - El nombre capturado llega a contacts.name con una conversación de 2 mensajes (sin esperar al análisis).
 * - Migración 106: regenera los códigos viejos de socio y el CHECK nuevo rechaza el formato viejo.
 *
 * Las migraciones se prueban sobre tablas temporales con el mismo nombre (pg_temp va primero en la
 * búsqueda) dentro de una transacción que se deshace: no tocan las tablas de verdad.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { PARTNER_CODE_REGEX } from '@gensmart/shared';
import { getClient, pool, query } from '../config/database';
import { createAgent } from './agent.service';
import { handleCaptureVariable, type AgentVariable } from './variable-capture.service';

const enabled = process.env['WEB78_DB_TEST'] === '1';

after(async () => {
  if (enabled) await pool.end();
});

function upSection(file: string): string {
  const sql = fs.readFileSync(path.join(__dirname, '../db/migrations', file), 'utf8');
  return sql.split('-- Down Migration')[0]!.replace('-- Up Migration', '');
}

async function makeOrg(language: 'es' | 'en'): Promise<string> {
  return (
    await query<{ id: string }>(
      `INSERT INTO organizations (name, slug, plan, settings)
       VALUES ('web78-test', 'web78-test-' || gen_random_uuid(), 'pro', jsonb_build_object('language', $1::text))
       RETURNING id`,
      [language]
    )
  ).rows[0]!.id;
}

test('agente nuevo: nombre, correo y teléfono; con datos indicados no se agregan', { skip: !enabled }, async () => {
  const orgId = await makeOrg('es');
  try {
    const fresh = await createAgent(orgId, 'pro', { name: 'Nuevo', systemPrompt: 'p', llmProvider: 'anthropic', llmModel: 'claude-haiku-5-5' });
    assert.deepEqual(
      (fresh.variables as Array<{ name: string; mapsTo: string }>).map((v) => [v.name, v.mapsTo]),
      [['nombre', 'name'], ['correo', 'email'], ['telefono', 'phone']]
    );
    const explicit = await createAgent(orgId, 'pro', {
      name: 'Copia', systemPrompt: 'p', llmProvider: 'anthropic', llmModel: 'claude-haiku-5-5', variables: [],
    });
    assert.deepEqual(explicit.variables, []);
  } finally {
    await query('DELETE FROM organizations WHERE id = $1', [orgId]);
  }
});

test('migración 105: plantillas sin duplicados e idempotente; agentes existentes sin cambios', { skip: !enabled }, async () => {
  const orgId = await makeOrg('en');
  const client = await getClient();
  try {
    const existing = await createAgent(orgId, 'pro', {
      name: 'Existente', systemPrompt: 'p', llmProvider: 'anthropic', llmModel: 'claude-haiku-5-5',
      variables: [{ name: 'producto', type: 'string', required: false, description: 'x' }],
    });
    await client.query('BEGIN');
    await client.query(`CREATE TEMP TABLE agent_templates (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), language TEXT, variables JSONB) ON COMMIT DROP`);
    const ins = async (language: string, variables: unknown) =>
      (await client.query<{ id: string }>('INSERT INTO agent_templates (language, variables) VALUES ($1, $2::jsonb) RETURNING id', [language, JSON.stringify(variables)])).rows[0]!.id;
    const support = await ins('en', [
      { name: 'name', type: 'string', required: true, description: 'Customer full name' },
      { name: 'email', type: 'string', required: true, description: 'Customer email address' },
    ]);
    const empty = await ins('es', []);
    const phoneOnly = await ins('es', [{ name: 'celular', type: 'string', required: false, description: 'x' }]);
    const guest = await ins('en', [{ name: 'guest_name' }, { name: 'guest_phone' }]);
    const dropi = await ins('es', [{ name: 'nombre_cliente' }, { name: 'apellido_cliente' }, { name: 'telefono_cliente' }, { name: 'email_cliente' }]);
    const up = upSection('105_agent-templates-contact-variables.sql');
    await client.query(up);
    await client.query(up); // idempotente
    const names = async (id: string) =>
      (await client.query<{ variables: Array<{ name: string }> }>('SELECT variables FROM agent_templates WHERE id = $1', [id])).rows[0]!.variables.map((v) => v.name);
    assert.deepEqual(await names(support), ['name', 'email', 'phone']);
    assert.deepEqual(await names(empty), ['nombre', 'correo', 'telefono']);
    assert.deepEqual(await names(phoneOnly), ['celular', 'nombre', 'correo']);
    // el dato bajo otro nombre (guest_name, telefono_cliente…) cuenta como que ya está
    assert.deepEqual(await names(guest), ['guest_name', 'guest_phone', 'email']);
    assert.deepEqual(await names(dropi), ['nombre_cliente', 'apellido_cliente', 'telefono_cliente', 'email_cliente']);
    await client.query('ROLLBACK');
    const after105 = await query<{ variables: unknown }>('SELECT variables FROM agents WHERE id = $1', [existing.id]);
    assert.deepEqual(after105.rows[0]!.variables, [{ name: 'producto', type: 'string', required: false, description: 'x' }]);
  } finally {
    client.release();
    await query('DELETE FROM organizations WHERE id = $1', [orgId]);
  }
});

test('el nombre capturado llega a contacts.name con una conversación de 2 mensajes', { skip: !enabled }, async () => {
  const orgId = await makeOrg('es');
  try {
    const agent = await createAgent(orgId, 'pro', { name: 'Ventas', systemPrompt: 'p', llmProvider: 'anthropic', llmModel: 'claude-haiku-5-5' });
    const contactId = (
      await query<{ id: string }>(`INSERT INTO contacts (organization_id, agent_id, phone, source_channel) VALUES ($1, $2, '573001112233', 'whatsapp') RETURNING id`, [orgId, agent.id])
    ).rows[0]!.id;
    const convId = (
      await query<{ id: string }>(
        `INSERT INTO conversations (agent_id, organization_id, contact_id, channel, message_count) VALUES ($1, $2, $3, 'whatsapp', 2) RETURNING id`,
        [agent.id, orgId, contactId]
      )
    ).rows[0]!.id;
    await query(`INSERT INTO messages (conversation_id, role, content) VALUES ($1, 'user', 'Hola, soy Ana'), ($1, 'assistant', 'Hola Ana')`, [convId]);
    const r = await handleCaptureVariable(convId, 'nombre', 'Ana Pérez', agent.variables as AgentVariable[]);
    assert.equal(r.success, true);
    const c = await query<{ name: string | null }>('SELECT name FROM contacts WHERE id = $1', [contactId]);
    assert.equal(c.rows[0]!.name, 'Ana Pérez');
  } finally {
    await query('DELETE FROM organizations WHERE id = $1', [orgId]);
  }
});

test('migración 106: regenera los códigos viejos y el CHECK nuevo rechaza el formato viejo', { skip: !enabled }, async () => {
  const client = await getClient();
  try {
    await client.query('BEGIN');
    await client.query(
      `CREATE TEMP TABLE partners (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         code TEXT NOT NULL UNIQUE CONSTRAINT partners_code_check CHECK (code ~ '^[A-Z]{2,12}-[A-HJ-NP-Z2-9]{3,4}$'),
         created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
         updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
       ) ON COMMIT DROP`
    );
    await client.query(`INSERT INTO partners (code) VALUES ('GENNER-3Y2'), ('PRUEBA-JVL')`);
    await client.query(upSection('106_partner-codes-random.sql'));
    const codes = (await client.query<{ code: string }>('SELECT code FROM partners')).rows.map((r) => r.code);
    assert.equal(codes.length, 2);
    for (const c of codes) assert.match(c, PARTNER_CODE_REGEX);
    assert.notEqual(codes[0], codes[1]);
    await client.query('SAVEPOINT s');
    await assert.rejects(client.query(`INSERT INTO partners (code) VALUES ('GENNER-3Y2')`), (e: { code?: string }) => e.code === '23514');
    await client.query('ROLLBACK TO SAVEPOINT s');
    await assert.rejects(client.query(`UPDATE partners SET code = 'K7M2QX9PR0'`), (e: { code?: string }) => e.code === '23514');
    await client.query('ROLLBACK');
  } finally {
    client.release();
  }
});
