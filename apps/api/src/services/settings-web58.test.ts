/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-58 (Ajustes), con la base (SETTINGS_DB_TEST=1). Crea sus propias organizaciones y usuarios con un
 * sufijo aleatorio y solo borra esas filas. Corre con SMTP_HOST vacío: `sendEmail` solo escribe en el log.
 * - getMembers con `pending` e `invitedAt`;
 * - reenviar invitación: permisos, 409 NOT_PENDING, límite de 3, tokens viejos usados, correo solo al log;
 * - entrar a una subcuenta y volver (cookie de refresh; el refresh sigue en la hija);
 * - refreshToken(): sesión normal igual, subcuenta de owner/admin sí, member o ex miembro 403;
 * - borrar una subcuenta con y sin confirmName;
 * - aviso de exportación: a quien la pidió, o a la primera owner/admin si ya no está.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPendingInvite } from './organization.service';

test('isPendingInvite: nunca entró, sin verificar y no es la dueña', () => {
  assert.equal(isPendingInvite({ last_login_at: null, email_verified: false, role: 'member' }), true);
  assert.equal(isPendingInvite({ last_login_at: null, email_verified: null, role: 'admin' }), true);
  assert.equal(isPendingInvite({ last_login_at: null, email_verified: false, role: 'owner' }), false);
  assert.equal(isPendingInvite({ last_login_at: new Date(), email_verified: false, role: 'member' }), false);
  assert.equal(isPendingInvite({ last_login_at: null, email_verified: true, role: 'member' }), false);
});

const dbEnabled = process.env['SETTINGS_DB_TEST'] === '1';

test('Ajustes web-58 con la base', { skip: !dbEnabled }, async (t) => {
  assert.equal(process.env['SMTP_HOST'] ?? '', '', 'las pruebas corren sin SMTP');
  const logs: string[] = [];
  const origLog = console.log;
  console.log = (...args: unknown[]) => {
    logs.push(args.map(String).join(' '));
  };

  const express = (await import('express')).default;
  const cookieParser = (await import('cookie-parser')).default;
  const { pool, query } = await import('../config/database');
  const { redis } = await import('../config/redis');
  const { generateAccessToken } = await import('../config/jwt');
  const { errorHandler } = await import('../middleware/errorHandler');
  const orgRouter = (await import('../routes/organization')).default;
  const authService = await import('./auth.service');
  const { exportNotificationTarget, exportReadyText } = await import('../workers/export.worker');

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/organization', orgRouter);
  app.use(errorHandler);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}/api/organization`;

  const suffix = Math.random().toString(36).slice(2, 10);
  const orgIds: string[] = [];
  const userIds: string[] = [];

  async function makeOrg(plan = 'pro', name?: string): Promise<string> {
    const n = name ?? `w58-${plan}-${suffix}-${orgIds.length}`;
    const r = await query<{ id: string }>(`INSERT INTO organizations (name, slug, plan) VALUES ($1, $1, $2) RETURNING id`, [n, plan]);
    orgIds.push(r.rows[0]!.id);
    return r.rows[0]!.id;
  }
  async function makeUser(orgId: string, name: string, role: string, opts: { pending?: boolean; language?: string } = {}) {
    const email = `w58-${suffix}-${name.toLowerCase()}-${userIds.length}@example.com`;
    const r = await query<{ id: string }>(
      `INSERT INTO users (organization_id, email, name, password_hash, role, email_verified, language, last_login_at)
       VALUES ($1, $2, $3, 'x', $4, $5, $6, $7) RETURNING id`,
      [orgId, email, name, role, !opts.pending, opts.language ?? 'es', opts.pending ? null : new Date().toISOString()]
    );
    const id = r.rows[0]!.id;
    userIds.push(id);
    await query('INSERT INTO user_organizations (user_id, organization_id, role) VALUES ($1, $2, $3)', [id, orgId, role]);
    return { id, email, token: generateAccessToken({ userId: id, orgId, role, email, isSuperAdmin: false }) };
  }
  async function call(token: string, method: string, p: string, body?: unknown) {
    const res = await fetch(`${base}${p}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return {
      status: res.status,
      json: (text ? JSON.parse(text) : {}) as Record<string, unknown> & { error?: { code?: string } },
      cookie: /refresh_token=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1] ?? null,
    };
  }
  /** Sesión de login real (refresh guardado) en la organización. */
  async function loginSession(userId: string, orgId: string) {
    return authService.issueSessionForOrg(userId, orgId);
  }

  try {
    const org = await makeOrg('pro', `w58-Principal-${suffix}`);
    const owner = await makeUser(org, 'Duena', 'owner');
    const admin = await makeUser(org, 'Admin', 'admin');
    const member = await makeUser(org, 'Miembro', 'member');
    const pendingMember = await makeUser(org, 'Pendiente', 'member', { pending: true, language: 'en' });
    const pendingAdmin = await makeUser(org, 'PendAdmin', 'admin', { pending: true });

    await t.test('getMembers: pending e invitedAt', async () => {
      const r = await call(owner.token, 'GET', '/members');
      assert.equal(r.status, 200);
      const rows = r.json as unknown as Array<{ id: string; pending: boolean; invitedAt: string; email: string; role: string }>;
      const byId = new Map(rows.map((m) => [m.id, m]));
      assert.equal(byId.get(owner.id)!.pending, false);
      assert.equal(byId.get(member.id)!.pending, false);
      assert.equal(byId.get(pendingMember.id)!.pending, true);
      assert.ok(byId.get(pendingMember.id)!.invitedAt);
      assert.equal(byId.get(pendingMember.id)!.role, 'member', 'los campos de antes siguen');
    });

    await t.test('reenviar invitación', async () => {
      await query(
        `INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1, $2, NOW() + interval '1 day')`,
        [pendingMember.id, `old-${suffix}`]
      );
      const own = await call(owner.token, 'POST', `/members/${pendingMember.id}/resend-invite`);
      assert.equal(own.status, 200);
      const tokens = await query<{ used: boolean; token_hash: string }>('SELECT used, token_hash FROM password_resets WHERE user_id = $1', [pendingMember.id]);
      assert.equal(tokens.rows.find((r) => r.token_hash === `old-${suffix}`)!.used, true, 'el token viejo queda usado');
      assert.equal(tokens.rows.filter((r) => !r.used).length, 1, 'uno nuevo vigente');

      const byAdmin = await call(admin.token, 'POST', `/members/${pendingMember.id}/resend-invite`);
      assert.equal(byAdmin.status, 200, 'un admin reenvía a un miembro');
      const adminToAdmin = await call(admin.token, 'POST', `/members/${pendingAdmin.id}/resend-invite`);
      assert.equal(adminToAdmin.status, 403, 'un admin no reenvía a un admin');
      const ownerToAdmin = await call(owner.token, 'POST', `/members/${pendingAdmin.id}/resend-invite`);
      assert.equal(ownerToAdmin.status, 200, 'la dueña sí');
      const byMember = await call(member.token, 'POST', `/members/${pendingMember.id}/resend-invite`);
      assert.equal(byMember.status, 403);
      const notPending = await call(owner.token, 'POST', `/members/${member.id}/resend-invite`);
      assert.equal(notPending.status, 409);
      assert.equal(notPending.json.error?.code, 'NOT_PENDING');
      const outsider = await call(owner.token, 'POST', `/members/00000000-0000-4000-8000-000000000000/resend-invite`);
      assert.equal(outsider.status, 404);

      const third = await call(owner.token, 'POST', `/members/${pendingMember.id}/resend-invite`);
      assert.equal(third.status, 200, 'el tercero pasa');
      const fourth = await call(owner.token, 'POST', `/members/${pendingMember.id}/resend-invite`);
      assert.equal(fourth.status, 429, 'el cuarto en la hora, no');

      await new Promise((r) => setTimeout(r, 300));
      const sent = logs.filter((l) => l.includes('[Email] To: w58-') && l.includes('SMTP not configured'));
      assert.ok(sent.length >= 3, 'sendEmail solo escribió en el log');
    });

    // ── Subcuentas ──
    const created = await call(owner.token, 'POST', '/sub-accounts', { name: `w58-Hija-${suffix}`, label: 'hija' });
    assert.equal(created.status, 201);
    const child = String(created.json['childOrgId']);
    orgIds.push(child);

    await t.test('entrar a la subcuenta y volver', async () => {
      const sw = await call(owner.token, 'POST', `/sub-accounts/${child}/switch`);
      assert.equal(sw.status, 200);
      assert.ok(sw.cookie, 'pone la cookie de refresh');
      // "recargar": el refresh con esa cookie sigue en la hija
      const reload = await authService.refreshToken(decodeURIComponent(sw.cookie!));
      assert.equal(reload.user.orgId, child);
      assert.equal(reload.user.role, 'owner');

      const childToken = generateAccessToken({ userId: owner.id, orgId: child, role: 'owner', email: owner.email });
      const info = await call(childToken, 'GET', '/');
      // web-60: `canSwitch` (aditivo) dice si puede pasar a la madre
      assert.deepEqual(info.json['parent'], { id: org, name: `w58-Principal-${suffix}`, canSwitch: true });
      const mainInfo = await call(owner.token, 'GET', '/');
      assert.equal(mainInfo.json['parent'], null);

      const back = await call(childToken, 'POST', '/switch-to-parent');
      assert.equal(back.status, 200);
      const reload2 = await authService.refreshToken(decodeURIComponent(back.cookie!));
      assert.equal(reload2.user.orgId, org, 'vuelve y sigue en la principal');

      const adminSw = await call(admin.token, 'POST', `/sub-accounts/${child}/switch`);
      assert.equal(adminSw.status, 200, 'un admin de la principal entra');
      const memberSw = await call(member.token, 'POST', `/sub-accounts/${child}/switch`);
      assert.equal(memberSw.status, 403, 'un miembro no');

      const memberInChild = generateAccessToken({ userId: member.id, orgId: child, role: 'member', email: member.email });
      const memberBack = await call(memberInChild, 'POST', '/switch-to-parent');
      assert.equal(memberBack.status, 403, 'sin rol en la hija no pasa orgContext');
    });

    await t.test('refreshToken: normal, subcuenta y miembros que no pueden', async () => {
      const normal = await loginSession(member.id, org);
      const again = await authService.refreshToken(normal.refreshToken);
      assert.equal(again.user.orgId, org);
      assert.equal(again.user.role, 'member', 'sesión normal igual que antes');

      const adminChild = await loginSession(admin.id, child);
      const adminAgain = await authService.refreshToken(adminChild.refreshToken);
      assert.equal(adminAgain.user.orgId, child);
      assert.equal(adminAgain.user.role, 'admin');

      // un miembro de la principal no tiene sesión en la hija
      await assert.rejects(() => loginSession(member.id, child), (e: { code?: string }) => e.code === 'NOT_A_MEMBER');

      // bajar al admin a member: su siguiente refresh en la hija da 403
      await query('UPDATE user_organizations SET role = $1 WHERE user_id = $2 AND organization_id = $3', ['member', admin.id, org]);
      await assert.rejects(() => authService.refreshToken(adminAgain.refreshToken), (e: { code?: string }) => e.code === 'NOT_A_MEMBER');
      await query('UPDATE user_organizations SET role = $1 WHERE user_id = $2 AND organization_id = $3', ['admin', admin.id, org]);

      // quitarlo de la principal corta la sesión en la subcuenta en el siguiente refresh
      // (tiene otra organización, así que el usuario sigue existiendo: la respuesta es NOT_A_MEMBER)
      const other = await makeOrg('solo');
      await query('INSERT INTO user_organizations (user_id, organization_id, role) VALUES ($1, $2, $3)', [admin.id, other, 'member']);
      const s2 = await loginSession(admin.id, child);
      const removed = await call(owner.token, 'DELETE', `/members/${admin.id}`);
      assert.equal(removed.status, 200);
      await assert.rejects(() => authService.refreshToken(s2.refreshToken), (e: { code?: string }) => e.code === 'NOT_A_MEMBER');
    });

    await t.test('borrar una subcuenta pide confirmName', async () => {
      const noBody = await call(owner.token, 'DELETE', `/sub-accounts/${child}`);
      assert.equal(noBody.status, 400);
      const wrong = await call(owner.token, 'DELETE', `/sub-accounts/${child}`, { confirmName: 'otra' });
      assert.equal(wrong.status, 400);
      assert.equal(wrong.json.error?.code, 'CONFIRMATION_REQUIRED');
      const ok = await call(owner.token, 'DELETE', `/sub-accounts/${child}`, { confirmName: `w58-Hija-${suffix}` });
      assert.equal(ok.status, 200);
      const gone = await query('SELECT id FROM organizations WHERE id = $1', [child]);
      assert.equal(gone.rows.length, 0, 'la organización hija se borra entera');
      orgIds.splice(orgIds.indexOf(child), 1);
    });

    await t.test('aviso de exportación: a quien la pidió, o a la primera owner/admin', async () => {
      const r = await query<{ id: string }>(
        `INSERT INTO data_export_requests (organization_id, requested_by, status) VALUES ($1, $2, 'processing') RETURNING id`,
        [org, pendingMember.id]
      );
      const target = await exportNotificationTarget(org, r.rows[0]!.id);
      assert.equal(target?.id, pendingMember.id);
      assert.equal(target?.language, 'en');
      await call(owner.token, 'DELETE', `/members/${pendingMember.id}`);
      userIds.splice(userIds.indexOf(pendingMember.id), 1);
      const fallback = await exportNotificationTarget(org, r.rows[0]!.id);
      assert.equal(fallback?.id, owner.id, 'si ya no está, la primera owner/admin');
      assert.match(exportReadyText('es').message, /Ajustes › Datos y cuenta/);
      assert.match(exportReadyText('en').message, /Settings › Data & account/);
    });
  } finally {
    console.log = origLog;
    server.close();
    for (const id of userIds) {
      await query('DELETE FROM refresh_tokens WHERE user_id = $1', [id]);
      await query('DELETE FROM password_resets WHERE user_id = $1', [id]);
    }
    for (const id of orgIds) {
      await query('DELETE FROM notifications WHERE organization_id = $1', [id]);
      await query('DELETE FROM data_export_requests WHERE organization_id = $1', [id]);
      await query('DELETE FROM sub_accounts WHERE parent_organization_id = $1 OR child_organization_id = $1', [id]);
      await query('DELETE FROM user_organizations WHERE organization_id = $1', [id]);
      await query('DELETE FROM users WHERE organization_id = $1 OR id = ANY($2::uuid[])', [id, userIds]);
      await query('DELETE FROM organizations WHERE id = $1', [id]);
    }
    await pool.end();
    redis.disconnect();
  }
});
