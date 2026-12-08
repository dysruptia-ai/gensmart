/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-61: Admin de organizaciones. Con ADMIN_ORGS_DB_TEST=1 (solo filas y claves propias, se borran al final):
 *   1. el estado: los 8 casos y su prioridad (web-61b: eliminación programada y cancelada);
 *   2. los filtros de la lista (plan, estado, búsqueda, orden) y su validación;
 *   3. "Mensajes del mes" sale de Redis (claves propias), con la familia aparte;
 *   4. "Personas" cuenta user_organizations, no users.organization_id;
 *   5. el detalle (personas, madre, mensajes) y Quitar 2 pasos a un miembro invitado.
 *   6. web-61b: subcuentas del detalle, agente pausado y lo que cuenta para el plan en el Panel.
 * Nunca llama a Stripe.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';

const dbEnabled = process.env['ADMIN_ORGS_DB_TEST'] === '1';

test('web-61 admin con la base', { skip: !dbEnabled }, async (t) => {
  const { startInboxFixture } = await import('./inbox-test-fixture');
  const fx = await startInboxFixture('iweb61');
  const { redis } = await import('../config/redis');
  const { generateAccessToken } = await import('../config/jwt');
  const { messagesKey, ORG_STATUSES, SQL_ORG_STATUS } = await import('./admin-orgs.service');

  const express = (await import('express')).default;
  const { errorHandler } = await import('../middleware/errorHandler');
  const app = express();
  app.use(express.json());
  app.use('/api/admin', (await import('../routes/admin')).default);
  app.use(errorHandler);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/admin`;

  const redisKeys = new Set<string>();
  const subLinks: string[] = [];
  const deletionOrgs: string[] = [];
  let token = '';
  async function get(p: string): Promise<{ status: number; json: Record<string, unknown> }> {
    const res = await fetch(`${base}${p}`, { headers: { Authorization: `Bearer ${token}` } });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  }
  async function post(p: string, body: unknown): Promise<number> {
    const res = await fetch(`${base}${p}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.status;
  }
  const setCount = async (orgId: string, n: number) => {
    const k = messagesKey(orgId);
    redisKeys.add(k);
    await redis.set(k, String(n), 'EX', 3600);
  };
  interface Item {
    id: string;
    status: string;
    usersCount: number;
    messagesUsed: number;
    familyMessagesUsed: number | null;
    parent: { id: string; name: string } | null;
  }

  try {
    // Un super admin de mentira: solo el token (requireSuperAdmin lee el token)
    const anyOrg = await fx.makeOrg('pro');
    const admin = await fx.makeUser(anyOrg, 'Admin', 'owner');
    token = generateAccessToken({ userId: admin.id, orgId: anyOrg, role: 'owner', email: 'a@example.com', isSuperAdmin: true });

    const set = (id: string, sql: string, params: unknown[] = []) =>
      fx.query(`UPDATE organizations SET ${sql} WHERE id = $1`, [id, ...params]);

    const suspended = await fx.makeOrg('pro');
    await set(suspended, `is_suspended = true, subscription_status = 'past_due', trial_ends_at = NOW()`);
    const pastDue = await fx.makeOrg('starter');
    await set(pastDue, `subscription_status = 'past_due', stripe_subscription_id = 'sub_t61_pd'`);
    const trial = await fx.makeOrg('solo');
    await set(trial, `subscription_status = 'active', trial_ends_at = NOW() + INTERVAL '5 days'`);
    const paying = await fx.makeOrg('pro');
    await set(paying, `subscription_status = 'active', stripe_subscription_id = 'sub_t61_pay'`);
    const payingTrial = await fx.makeOrg('pro');
    await set(payingTrial, `subscription_status = 'trialing', stripe_subscription_id = 'sub_t61_tr', trial_ends_at = NOW() + INTERVAL '3 days', current_period_end = NOW() + INTERVAL '3 days'`);
    const assigned = await fx.makeOrg('enterprise');
    await set(assigned, `subscription_status = 'active', trial_ends_at = NULL`);
    const child = await fx.makeOrg('enterprise');
    await set(child, `subscription_status = 'active'`);
    const link = await fx.query<{ id: string }>(
      'INSERT INTO sub_accounts (parent_organization_id, child_organization_id, label) VALUES ($1, $2, $3) RETURNING id',
      [assigned, child, 't61']
    );
    subLinks.push(link.rows[0]!.id);
    redisKeys.add(`billing-family:${assigned}`);
    redisKeys.add(`billing-family:${child}`);

    // web-61b: pedir el borrado (routes/account.ts) cancela Stripe y deja `canceled` sin suspender
    const deleting = await fx.makeOrg('pro');
    await set(deleting, `subscription_status = 'canceled', stripe_subscription_id = 'sub_t61_del'`);
    const deletingSuspended = await fx.makeOrg('pro');
    await set(deletingSuspended, `subscription_status = 'canceled', is_suspended = true`);
    // canceled sin suspensión ni borrado pendiente (la solicitud se canceló antes del webhook)
    const canceled = await fx.makeOrg('starter');
    await set(canceled, `subscription_status = 'canceled', stripe_subscription_id = 'sub_t61_can'`);
    const deletionAt = new Date(Date.now() + 30 * 86_400_000);
    const requester = await fx.makeUser(deleting, 'Pide borrar', 'owner');
    for (const [org, status] of [[deleting, 'pending'], [deletingSuspended, 'pending'], [canceled, 'cancelled']] as const) {
      await fx.query(
        `INSERT INTO account_deletion_requests (id, organization_id, user_id, status, scheduled_at, created_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, NOW())`,
        [org, requester.id, status, deletionAt.toISOString()]
      );
    }
    deletionOrgs.push(deleting, deletingSuspended, canceled);

    // web-61b: los otros estados de Stripe sin cobro → Pago vencido (con y sin suspensión)
    const stripeNoCharge: Record<string, string> = {};
    for (const st of ['unpaid', 'incomplete', 'incomplete_expired', 'paused', 'some_future_status', null]) {
      const id = await fx.makeOrg('pro');
      await set(id, `subscription_status = $2, stripe_subscription_id = $3`, [st, `sub_t61_${st ?? 'null'}`]);
      stripeNoCharge[String(st)] = id;
    }
    const unpaidSuspended = await fx.makeOrg('pro');
    await set(unpaidSuspended, `subscription_status = 'unpaid', stripe_subscription_id = 'sub_t61_us', is_suspended = true`);
    // Sin Stripe y en `paused` (una subcuenta copia el estado de la madre, no su suscripción)
    const pausedNoSub = await fx.makeOrg('pro');
    await set(pausedNoSub, `subscription_status = 'paused'`);

    const ids = { ...stripeNoCharge, unpaidSuspended, pausedNoSub, suspended, pastDue, trial, paying, payingTrial, assigned, child, deleting, deletingSuspended, canceled };
    const byId = async (id: string): Promise<Item> => {
      const r = await get(`/organizations/${id}`);
      assert.equal(r.status, 200);
      return r.json['organization'] as Item;
    };

    await t.test('1b. con Stripe, nada fuera de active/trialing es "Plan asignado"', async () => {
      for (const [st, id] of Object.entries(stripeNoCharge)) {
        assert.equal((await byId(id)).status, 'past_due', st);
      }
      assert.equal((await byId(unpaidSuspended)).status, 'suspended'); // gana suspendida
      assert.equal((await byId(pausedNoSub)).status, 'past_due');
      const r = await get(`/organizations?status=past_due&search=iweb61&limit=100`);
      const got = (r.json['organizations'] as Item[]).map((o) => o.id);
      for (const id of [...Object.values(stripeNoCharge), pausedNoSub, pastDue]) assert.ok(got.includes(id));
      assert.ok(!got.includes(unpaidSuspended));
      // Ninguna organización con suscripción de Stripe y estado distinto de active/trialing queda en "assigned"
      const leak = await fx.query<{ n: string }>(
        `SELECT COUNT(*)::text AS n FROM organizations o
          WHERE o.stripe_subscription_id IS NOT NULL
            AND COALESCE(o.subscription_status, '') NOT IN ('active', 'trialing')
            AND ${SQL_ORG_STATUS} = 'assigned'`
      );
      assert.equal(leak.rows[0]!.n, '0');
    });

    await t.test('1. el estado: 8 casos y su prioridad', async () => {
      const del = (await byId(deleting)) as Item & { deletionScheduledAt: string | null };
      assert.equal(del.status, 'deletion_scheduled'); // antes: "Plan asignado"
      assert.equal(new Date(del.deletionScheduledAt!).getTime(), deletionAt.getTime());
      assert.equal((await byId(deletingSuspended)).status, 'suspended'); // gana suspendida
      const can = (await byId(canceled)) as Item & { deletionScheduledAt: string | null };
      assert.equal(can.status, 'canceled'); // solicitud cancelada: ni borrado ni "Plan asignado"
      assert.equal(can.deletionScheduledAt, null);
      assert.equal((await byId(suspended)).status, 'suspended'); // también past_due y prueba: gana suspendida
      assert.equal((await byId(pastDue)).status, 'past_due'); // con Stripe: gana pago vencido
      assert.equal((await byId(trial)).status, 'trial');
      assert.equal((await byId(paying)).status, 'paying');
      const pt = (await byId(payingTrial)) as Item & { firstChargeAt: string | null };
      assert.equal(pt.status, 'paying'); // con Stripe en trialing: paga, no "prueba"
      assert.ok(pt.firstChargeAt);
      assert.equal((await byId(assigned)).status, 'assigned');
      const c = await byId(child);
      assert.equal(c.status, 'sub_account');
      assert.equal(c.parent?.id, assigned);
    });

    await t.test('2. filtros, búsqueda, orden y validación', async () => {
      const prefix = 'iweb61';
      for (const s of ORG_STATUSES) {
        const r = await get(`/organizations?status=${s}&search=${prefix}&limit=100`);
        assert.equal(r.status, 200);
        const got = (r.json['organizations'] as Item[]).map((o) => o.id);
        for (const [name, id] of Object.entries(ids)) {
          const expected = (await byId(id)).status === s;
          assert.equal(got.includes(id), expected, `${s} / ${name}`);
        }
        for (const o of r.json['organizations'] as Item[]) assert.equal(o.status, s);
      }
      const pros = await get(`/organizations?plan=pro&search=${prefix}&limit=100`);
      const proIds = (pros.json['organizations'] as Array<Item & { plan: string }>).map((o) => o.plan);
      assert.ok(proIds.length >= 4 && proIds.every((p) => p === 'pro'));
      // búsqueda por correo de un miembro
      const mail = (await fx.query<{ email: string }>('SELECT email FROM users WHERE id = $1', [admin.id])).rows[0]!.email;
      const bySearch = await get(`/organizations?search=${encodeURIComponent(mail)}`);
      assert.deepEqual((bySearch.json['organizations'] as Item[]).map((o) => o.id), [anyOrg]);
      // orden por mensajes
      await setCount(trial, 900);
      await setCount(paying, 50);
      const sorted = await get(`/organizations?sort=messages&search=${prefix}&limit=2`);
      assert.deepEqual((sorted.json['organizations'] as Item[]).map((o) => o.id), [trial, paying]);
      assert.equal(sorted.json['total'], 19);
      // validación
      assert.equal((await get('/organizations?plan=free')).status, 400);
      assert.equal((await get('/organizations?status=nope')).status, 400);
      assert.equal((await get('/organizations?sort=name')).status, 400);
    });

    await t.test('3. mensajes del mes desde Redis, con la familia aparte', async () => {
      await setCount(assigned, 120);
      await setCount(child, 30);
      const r = await get(`/organizations?search=iweb61&limit=100`);
      const list = r.json['organizations'] as Item[];
      const parentRow = list.find((o) => o.id === assigned)!;
      assert.equal(parentRow.messagesUsed, 120);
      assert.equal(parentRow.familyMessagesUsed, 150);
      const childRow = list.find((o) => o.id === child)!;
      assert.equal(childRow.messagesUsed, 30);
      assert.equal(childRow.familyMessagesUsed, null);
      assert.equal(list.find((o) => o.id === pastDue)!.messagesUsed, 0); // sin clave
      const d = await byId(assigned);
      assert.equal(d.messagesUsed, 120);
      assert.equal(d.familyMessagesUsed, 150);
    });

    await t.test('4. personas desde user_organizations; 5. detalle y Quitar 2 pasos', async () => {
      // Un invitado: miembro de `paying` pero con users.organization_id en otra organización
      const guest = await fx.makeUser(trial, 'Invitado', 'owner');
      await fx.query("INSERT INTO user_organizations (user_id, organization_id, role) VALUES ($1, $2, 'member')", [guest.id, paying]);
      await fx.query('UPDATE users SET totp_enabled = true WHERE id = $1', [guest.id]);
      const r = await get(`/organizations?search=iweb61&limit=100`);
      const list = r.json['organizations'] as Item[];
      assert.equal(list.find((o) => o.id === paying)!.usersCount, 1); // antes: 0
      assert.equal(list.find((o) => o.id === trial)!.usersCount, 1);
      const d = await get(`/organizations/${paying}`);
      const users = d.json['users'] as Array<{ id: string; role: string }>;
      assert.deepEqual(users.map((u) => [u.id, u.role]), [[guest.id, 'member']]);
      // Quitar 2 pasos al invitado (antes: 404 porque no tenía users.organization_id)
      assert.equal(await post(`/organizations/${paying}/reset-2fa`, { userId: guest.id }), 200);
      const after = await fx.query<{ totp_enabled: boolean }>('SELECT totp_enabled FROM users WHERE id = $1', [guest.id]);
      assert.equal(after.rows[0]!.totp_enabled, false);
      // alguien que no es miembro: 404
      assert.equal(await post(`/organizations/${assigned}/reset-2fa`, { userId: guest.id }), 404);
      await fx.query('DELETE FROM user_organizations WHERE user_id = $1', [guest.id]);
    });

    await t.test('6. subcuentas en el detalle, agente pausado y mensajes que cuentan para el plan', async () => {
      await setCount(assigned, 120);
      await setCount(child, 30);
      const d = await get(`/organizations/${assigned}`);
      const org = d.json['organization'] as { subAccounts: Array<{ id: string; name: string; plan: string; messagesUsed: number }> };
      assert.equal(org.subAccounts.length, 1);
      assert.equal(org.subAccounts[0]!.id, child);
      assert.equal(org.subAccounts[0]!.plan, 'enterprise');
      assert.equal(org.subAccounts[0]!.messagesUsed, 30);
      assert.ok(org.subAccounts[0]!.name);

      const agentId = await fx.makeAgent(paying, 'Demo · pausado');
      await fx.query('UPDATE agents SET status = $2, inbox_paused_at = NOW() WHERE id = $1', [agentId, 'active']);
      const pd = await get(`/organizations/${paying}`);
      const agents = pd.json['agents'] as Array<{ id: string; status: string; inboxPausedAt: string | null }>;
      const a = agents.find((x) => x.id === agentId)!;
      assert.equal(a.status, 'active');
      assert.ok(a.inboxPausedAt); // el cliente lo ve "Pausado" (agentState)

      const stats = await get('/dashboard/stats');
      const counted = stats.json['messagesCountedThisMonth'] as number;
      assert.equal(typeof counted, 'number');
      assert.ok(counted >= 150, `messagesCountedThisMonth ${counted}`); // incluye las claves de esta prueba
    });

    await t.test('Prueba gratis: solo días enteros de 1 a 90 (los inválidos no escriben)', async () => {
      const before = (await fx.query<{ value: string }>("SELECT value FROM platform_settings WHERE key = 'trial_duration_days'")).rows[0]?.value;
      for (const value of ['abc', '0', '91', '7.5', '']) {
        const res = await fetch(`${base}/settings/trial_duration_days`, {
          method: 'PUT',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ value }),
        });
        assert.equal(res.status, 400, value);
      }
      const after = (await fx.query<{ value: string }>("SELECT value FROM platform_settings WHERE key = 'trial_duration_days'")).rows[0]?.value;
      assert.equal(after, before);
    });

    await t.test('el Panel cuenta con la misma regla', async () => {
      const s = await get('/dashboard/stats');
      const counts = s.json['statusCounts'] as Record<string, number>;
      assert.deepEqual(Object.keys(counts).sort(), [...ORG_STATUSES].sort());
      const total = Object.values(counts).reduce((a, b) => a + b, 0);
      assert.equal(total, s.json['totalOrganizations']);
      const recent = await get('/dashboard/recent-signups');
      assert.ok(Array.isArray(recent.json));
    });
  } finally {
    for (const id of subLinks) await fx.query('DELETE FROM sub_accounts WHERE id = $1', [id]);
    for (const id of deletionOrgs) await fx.query('DELETE FROM account_deletion_requests WHERE organization_id = $1', [id]);
    if (redisKeys.size) await redis.del(...redisKeys);
    await fx.cleanup();
    server.close();
  }
});
