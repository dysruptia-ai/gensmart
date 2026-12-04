/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-60 (decisión 6): las subcuentas usan el plan y el cupo de la madre.
 * Con WEB60_DB_TEST=1 (solo filas y claves propias, se borran al final; SMTP_HOST vacío):
 *   1. una organización sin subcuentas da lo mismo que antes (checkLimit, topes y /usage);
 *   2. madre Pro con 2 subcuentas: nacen con su plan, los mensajes suman contra 5.000, al límite
 *      ninguna responde y los extra de la madre suben el límite de todas;
 *   3. agentes: 8 + 1 + 1 = 10 de 10, crear otro falla en las tres;
 *   4. los cambios de la madre (plan, suspensión, reactivación) llegan a las subcuentas y a sus salas;
 *   5. una subcuenta no paga (409);
 *   6. /usage: breakdown en la madre, ownUsage en la subcuenta;
 *   7. el aviso del 80 % le llega a la madre una sola vez.
 * Nunca llama a Stripe ni a un modelo.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';

const dbEnabled = process.env['WEB60_DB_TEST'] === '1';

function month(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

test('web-60 con la base', { skip: !dbEnabled }, async (t) => {
  const { startInboxFixture, errorCode } = await import('./inbox-test-fixture');
  const fx = await startInboxFixture('iweb60');
  const { redis } = await import('../config/redis');
  const { generateAccessToken } = await import('../config/jwt');
  const { checkLimit, incrementMessages } = await import('./usage.service');
  const { checkContactLimit } = await import('./contact.service');
  const { createAgent } = await import('./agent.service');
  const subAccounts = await import('./sub-account.service');
  const stripeService = await import('./stripe.service');
  const { billingFamily } = await import('./billing-family.service');

  // Billing y organización en un servidor aparte (el fixture no los monta)
  const express = (await import('express')).default;
  const { errorHandler } = await import('../middleware/errorHandler');
  const app = express();
  app.use(express.json());
  app.use('/api/billing', (await import('../routes/billing')).default);
  app.use('/api/organization', (await import('../routes/organization')).default);
  app.use(errorHandler);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  async function call(token: string, method: string, p: string, body?: unknown) {
    const res = await fetch(`${base}${p}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, json: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
  }

  const ym = month();
  const redisKeys = new Set<string>();
  const setCount = async (orgId: string, n: number) => {
    const k = `usage:${orgId}:${ym}:messages`;
    redisKeys.add(k);
    if (n === 0) await redis.del(k);
    else await redis.set(k, String(n), 'EX', 3600);
  };
  const setAddon = async (orgId: string, n: number) => {
    const k = `usage:${orgId}:${ym}:addon_messages`;
    redisKeys.add(k);
    if (n === 0) await redis.del(k);
    else await redis.set(k, String(n), 'EX', 3600);
  };
  const childIds: string[] = [];

  try {
    const emits = await fx.spyEmits();
    const lone = await fx.makeOrg('pro');
    const loneOwner = await fx.makeUser(lone, 'Sola', 'owner');
    const parent = await fx.makeOrg('pro');
    const owner = await fx.makeUser(parent, 'Duena', 'owner');
    const tokenFor = (orgId: string) =>
      generateAccessToken({ userId: owner.id, orgId, role: 'owner', email: 'x@example.com', isSuperAdmin: false });
    const parentName = (await fx.query<{ name: string }>('SELECT name FROM organizations WHERE id = $1', [parent])).rows[0]!.name;
    for (const id of [lone, parent]) {
      redisKeys.add(`billing-family:${id}`);
      redisKeys.add(`notif:usage80:${id}:${ym}`);
      redisKeys.add(`notif:usage100:${id}:${ym}`);
      redisKeys.add(`notif:contacts_over_limit:${id}`);
    }

    await t.test('1. una organización sin subcuentas: lo mismo que antes', async () => {
      assert.deepEqual(await billingFamily(lone), { billingOrgId: lone, orgIds: [lone] });
      await setCount(lone, 37);
      await setAddon(lone, 100);
      // antes: plan 5.000 + 100 extra, contra su propio contador
      assert.deepEqual(await checkLimit(lone, 'pro'), { allowed: true, current: 37, limit: 5100 });
      await setCount(lone, 5100);
      assert.deepEqual(await checkLimit(lone, 'pro'), { allowed: false, current: 5100, limit: 5100 });
      await setCount(lone, 37);

      const agent = await fx.makeAgent(lone, 'Uno');
      await fx.query('INSERT INTO contacts (organization_id, agent_id, name) VALUES ($1, $2, $3)', [lone, agent, 'C']);
      assert.deepEqual(await checkContactLimit(lone), { allowed: true, current: 1, limit: 2000, demoAgentId: null });

      const u = await call(loneOwner.token, 'GET', '/billing/usage');
      assert.equal(u.status, 200);
      assert.deepEqual(u.json, {
        messages: { used: 37, limit: 5100, percent: 1, addonMessages: 100 },
        agents: { used: 1, limit: 10, percent: 10 },
        contacts: { used: 1, limit: 2000, percent: 0 },
        knowledgeFiles: { used: 0, limit: 20, percent: 0 },
      }, 'mismos campos, sin breakdown ni parentName');
      const org = await call(loneOwner.token, 'GET', '/organization');
      assert.equal(org.json['parent'], null);
    });

    await t.test('2. madre Pro con 2 subcuentas: plan copiado y mensajes sumados', async () => {
      // la madre tiene prueba y está activa; la subcuenta copia plan y estado, sin prueba ni Stripe
      await fx.query(`UPDATE organizations SET subscription_status = 'active', trial_ends_at = NOW() + interval '5 days' WHERE id = $1`, [parent]);
      const a = await subAccounts.createSubAccount(parent, { name: `iweb60 Sede A ${Date.now()}`, label: 'sede-a' });
      const b = await subAccounts.createSubAccount(parent, { name: `iweb60 Sede B ${Date.now()}`, label: 'sede-b' });
      childIds.push(a.childOrgId, b.childOrgId);
      for (const id of childIds) {
        redisKeys.add(`billing-family:${id}`);
        const r = (
          await fx.query<{ plan: string; subscription_status: string; is_suspended: boolean; trial_ends_at: string | null; stripe_customer_id: string | null; stripe_subscription_id: string | null }>(
            'SELECT plan, subscription_status, is_suspended, trial_ends_at, stripe_customer_id, stripe_subscription_id FROM organizations WHERE id = $1',
            [id]
          )
        ).rows[0]!;
        assert.deepEqual(r, { plan: 'pro', subscription_status: 'active', is_suspended: false, trial_ends_at: null, stripe_customer_id: null, stripe_subscription_id: null });
      }
      assert.equal(a.plan, 'pro');
      assert.deepEqual(await billingFamily(a.childOrgId), { billingOrgId: parent, orgIds: [parent, ...childIds] });
      assert.deepEqual(await billingFamily(parent), { billingOrgId: parent, orgIds: [parent, ...childIds] }, 'caché invalidada al crear');

      // una subcuenta no tiene subcuentas
      const nested = await call(tokenFor(a.childOrgId), 'POST', '/organization/sub-accounts', { name: 'Nieta', label: 'nieta' });
      assert.equal(nested.status, 409);
      assert.equal(errorCode(nested), 'SUB_ACCOUNT_NESTING');

      await setCount(parent, 3000);
      await setCount(a.childOrgId, 1500);
      await setCount(b.childOrgId, 499);
      for (const id of [parent, ...childIds]) {
        assert.deepEqual(await checkLimit(id, 'pro'), { allowed: true, current: 4999, limit: 5000 }, id);
      }
      await setCount(b.childOrgId, 500);
      for (const id of [parent, ...childIds]) {
        assert.deepEqual(await checkLimit(id, 'pro'), { allowed: false, current: 5000, limit: 5000 }, 'al límite ninguna responde');
      }
      await setAddon(parent, 500);
      for (const id of [parent, ...childIds]) {
        assert.deepEqual(await checkLimit(id, 'pro'), { allowed: true, current: 5000, limit: 5500 }, 'los extra de la madre sirven a todas');
      }
      // los extra de una subcuenta no cuentan (no puede comprarlos; solo los de la madre)
      await setAddon(a.childOrgId, 1000);
      assert.equal((await checkLimit(a.childOrgId, 'pro')).limit, 5500);
      await setAddon(a.childOrgId, 0);
      await setAddon(parent, 0);
    });

    await t.test('3. agentes de la familia: 10 de 10', async () => {
      await fx.query('DELETE FROM agents WHERE organization_id = $1', [parent]);
      for (let i = 0; i < 8; i++) await fx.makeAgent(parent, `M${i}`);
      for (const id of childIds) await fx.makeAgent(id, 'S');
      const body = { name: 'Otro', systemPrompt: 'x', llmProvider: 'openai', llmModel: 'gpt-4o-mini' };
      for (const id of [parent, ...childIds]) {
        const r = await fx.call(tokenFor(id), 'POST', '/agents', body);
        assert.equal(r.status, 403, `POST /agents en ${id}`);
        assert.equal(errorCode(r), 'PLAN_LIMIT_REACHED');
        await assert.rejects(createAgent(id, 'pro', body), (e: { code?: string }) => e.code === 'PLAN_LIMIT_REACHED');
      }
      // los contactos también se suman
      const agentA = (await fx.query<{ id: string }>('SELECT id FROM agents WHERE organization_id = $1 LIMIT 1', [childIds[0]])).rows[0]!.id;
      await fx.query('INSERT INTO contacts (organization_id, agent_id, name) VALUES ($1, $2, $3)', [childIds[0], agentA, 'CA']);
      const agentP = (await fx.query<{ id: string }>('SELECT id FROM agents WHERE organization_id = $1 LIMIT 1', [parent])).rows[0]!.id;
      await fx.query('INSERT INTO contacts (organization_id, agent_id, name) VALUES ($1, $2, $3), ($1, $2, $4)', [parent, agentP, 'P1', 'P2']);
      assert.equal((await checkContactLimit(childIds[1]!)).current, 3);
    });

    await t.test('4. los cambios de la madre llegan a las subcuentas', async () => {
      const state = async (id: string) =>
        (await fx.query<{ plan: string; subscription_status: string; is_suspended: boolean }>(
          'SELECT plan, subscription_status, is_suspended FROM organizations WHERE id = $1',
          [id]
        )).rows[0]!;
      emits.reset();
      await stripeService.updateOrgSubscription({
        orgId: parent, plan: 'enterprise', subscriptionId: 'sub_iweb60', status: 'active', periodStart: new Date(), periodEnd: null,
      });
      for (const id of childIds) assert.deepEqual(await state(id), { plan: 'enterprise', subscription_status: 'active', is_suspended: false });

      emits.reset();
      await stripeService.suspendOrgOnCancellation(parent);
      for (const id of childIds) assert.deepEqual(await state(id), { plan: 'enterprise', subscription_status: 'canceled', is_suspended: true });

      emits.reset();
      await stripeService.updateOrgSubscription({
        orgId: parent, plan: 'pro', subscriptionId: 'sub_iweb60', status: 'active', periodStart: new Date(), periodEnd: null,
      });
      for (const id of childIds) assert.deepEqual(await state(id), { plan: 'pro', subscription_status: 'active', is_suspended: false });
      const rooms = emits.emits.filter((e) => e.event === 'org:reactivated').map((e) => e.rooms[0]);
      assert.deepEqual(rooms.sort(), [`org:${parent}`, ...childIds.map((id) => `org:${id}`)].sort(), 'reactivada: madre y subcuentas');

      // un webhook que nombra a una subcuenta se ignora
      await stripeService.handleWebhookEvent({
        id: `evt_iweb60_${Date.now()}`,
        type: 'customer.subscription.deleted',
        data: { object: { metadata: { orgId: childIds[0] } } },
      } as unknown as Parameters<typeof stripeService.handleWebhookEvent>[0]);
      assert.equal((await state(childIds[0]!)).is_suspended, false);

      // vuelve a como estaba para el resto
      await fx.query('UPDATE organizations SET stripe_subscription_id = NULL WHERE id = $1', [parent]);
    });

    await t.test('5. una subcuenta no paga: 409', async () => {
      const tok = tokenFor(childIds[0]!);
      for (const [p, body] of [
        ['/billing/create-checkout', { plan: 'pro', interval: 'monthly' }],
        ['/billing/addon', { addon: 'messages_500' }],
        ['/billing/create-portal', undefined],
      ] as Array<[string, unknown]>) {
        const r = await call(tok, 'POST', p, body);
        assert.equal(r.status, 409, p);
        assert.equal(errorCode(r), 'SUB_ACCOUNT_USES_PARENT_PLAN', p);
      }
      // la madre sigue igual: sin cliente de Stripe, el portal responde 400 como antes
      const portal = await call(owner.token, 'POST', '/billing/create-portal');
      assert.equal(portal.status, 400);
      assert.equal(errorCode(portal), 'NO_CUSTOMER');
    });

    await t.test('6. /usage: breakdown en la madre, ownUsage en la subcuenta', async () => {
      await setCount(parent, 10);
      await setCount(childIds[0]!, 2);
      await setCount(childIds[1]!, 0);
      const m = await call(owner.token, 'GET', '/billing/usage');
      assert.equal(m.status, 200);
      assert.deepEqual(m.json['messages'], { used: 12, limit: 5000, percent: 0, addonMessages: 0 });
      assert.deepEqual(m.json['agents'], { used: 10, limit: 10, percent: 100 });
      assert.equal(m.json['parentName'], undefined);
      const breakdown = m.json['breakdown'] as Array<Record<string, unknown>>;
      assert.deepEqual(breakdown.map((r) => [r['orgId'], r['messages'], r['agents'], r['contacts']]), [
        [parent, 10, 8, 2],
        [childIds[0], 2, 1, 1],
        [childIds[1], 0, 1, 0],
      ]);
      assert.equal(breakdown[0]!['name'], parentName);

      const s = await call(tokenFor(childIds[0]!), 'GET', '/billing/usage');
      assert.equal(s.status, 200);
      assert.deepEqual(s.json['messages'], m.json['messages'], 'la subcuenta ve el uso de la familia');
      assert.equal(s.json['parentName'], parentName);
      assert.equal(s.json['plan'], 'pro');
      assert.deepEqual(s.json['ownUsage'], { messages: 2, agents: 1, contacts: 1 });
      assert.equal(s.json['breakdown'], undefined);

      const org = await call(tokenFor(childIds[0]!), 'GET', '/organization');
      assert.deepEqual(org.json['parent'], { id: parent, name: parentName, canSwitch: true });
      const list = await call(owner.token, 'GET', '/organization/sub-accounts');
      assert.deepEqual((list.json as unknown as Array<{ messagesThisMonth: number }>).map((x) => x.messagesThisMonth), [2, 0]);
    });

    await t.test('7. el aviso del 80 % le llega a la madre una sola vez', async () => {
      await fx.query(`DELETE FROM notifications WHERE organization_id = ANY($1::uuid[])`, [[parent, ...childIds]]);
      await setCount(parent, 3000);
      await setCount(childIds[0]!, 999);
      await setCount(childIds[1]!, 0);
      await incrementMessages(childIds[1]!); // 4.000 de 5.000 = 80 %
      await incrementMessages(childIds[0]!); // sigue en 80 %: no repite
      await incrementMessages(childIds[1]!);
      const count = async () =>
        (await fx.query<{ organization_id: string; n: string }>(
          `SELECT organization_id, COUNT(*)::text AS n FROM notifications
            WHERE organization_id = ANY($1::uuid[]) AND type = 'plan_usage_80' GROUP BY organization_id`,
          [[parent, ...childIds]]
        )).rows;
      let rows = await count();
      for (let i = 0; i < 40 && rows.length === 0; i++) {
        await new Promise((r) => setTimeout(r, 50));
        rows = await count();
      }
      await new Promise((r) => setTimeout(r, 300));
      rows = await count();
      assert.deepEqual(rows, [{ organization_id: parent, n: '1' }]);
    });

    await t.test('8. al borrar las subcuentas, la madre vuelve a estar sola', async () => {
      for (const id of [...childIds]) {
        const name = (await fx.query<{ name: string }>('SELECT name FROM organizations WHERE id = $1', [id])).rows[0]!.name;
        await subAccounts.removeSubAccount(parent, id, name);
        childIds.splice(childIds.indexOf(id), 1);
      }
      assert.deepEqual(await billingFamily(parent), { billingOrgId: parent, orgIds: [parent] });
      const m = await call(owner.token, 'GET', '/billing/usage');
      assert.equal(m.json['breakdown'], undefined);
    });
  } finally {
    server.close();
    // subcuentas que hayan quedado (si una prueba falló a mitad)
    for (const id of childIds) {
      const { performAccountDeletion } = await import('./account-deletion.service');
      await performAccountDeletion(id).catch(() => undefined);
    }
    if (redisKeys.size > 0) await redis.del(...redisKeys);
    await fx.cleanup();
    redis.disconnect();
  }
});
