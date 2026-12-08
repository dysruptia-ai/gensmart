import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  accessState,
  confirmMatches,
  daysLeft,
  filterTimeZones,
  formatTimeZone,
  memberActions,
  roleKey,
  settingsPermissions,
  subAccountLimit,
  timeZoneOptions,
} from './settingsFormat';

const NOV = new Date('2026-11-20T12:00:00Z');

test('zona horaria: "América/Bogotá · UTC−5"', () => {
  assert.equal(formatTimeZone('America/Bogota', 'es', NOV), 'América/Bogotá · UTC−5');
  assert.equal(formatTimeZone('America/Bogota', 'en', NOV), 'America/Bogota · UTC−5');
  assert.equal(formatTimeZone('Asia/Kolkata', 'es', NOV), 'Asia/Kolkata · UTC+5:30');
  assert.equal(formatTimeZone('UTC', 'es', NOV), 'UTC · UTC+0');
  assert.equal(formatTimeZone('America/Argentina/Buenos_Aires', 'es', NOV), 'América/Argentina/Buenos Aires · UTC−3');
});

test('zona guardada que no está en la lista: se conserva y se muestra igual', () => {
  const opts = timeZoneOptions('Mars/Olympus', 'es', NOV, ['America/Bogota', 'UTC']);
  assert.ok(opts.some((o) => o.value === 'Mars/Olympus' && o.label === 'Mars/Olympus'));
  assert.equal(opts.length, 3);
  const all = timeZoneOptions('America/Bogota', 'es', NOV);
  assert.ok(all.length > 300, 'todas las zonas del navegador');
  assert.equal(all.filter((o) => o.value === 'America/Bogota').length, 1, 'sin repetir la guardada');
});

test('buscador de zonas sin tildes', () => {
  const opts = timeZoneOptions(null, 'es', NOV, ['America/Bogota', 'Europe/Madrid', 'America/Sao_Paulo']);
  assert.deepEqual(filterTimeZones(opts, 'bogota').map((o) => o.value), ['America/Bogota']);
  assert.deepEqual(filterTimeZones(opts, 'sao paulo').map((o) => o.value), ['America/Sao_Paulo']);
  assert.equal(filterTimeZones(opts, '').length, 3);
});

test('regla de "Pendiente"', () => {
  assert.equal(accessState({ pending: true, role: 'member' }), 'pending');
  assert.equal(accessState({ pending: false, role: 'member' }), 'active');
  assert.equal(accessState({ pending: true, role: 'owner' }), 'active', 'la dueña nunca está pendiente');
});

test('roles traducidos, nunca en crudo', () => {
  assert.equal(roleKey('owner'), 'settings.roles.owner');
  assert.equal(roleKey('admin'), 'settings.roles.admin');
  assert.equal(roleKey('member'), 'settings.roles.member');
  assert.equal(roleKey(undefined), 'settings.roles.member');
});

test('tabla de permisos por rol (lo que deja la API)', () => {
  const table = {
    owner: { editBusiness: true, invite: true, invitableRoles: ['member', 'admin'], changeRoles: true, manageSubAccounts: true, exportData: true, deleteAccount: true, apiKeys: true },
    admin: { editBusiness: true, invite: true, invitableRoles: ['member'], changeRoles: false, manageSubAccounts: true, exportData: true, deleteAccount: false, apiKeys: true },
    member: { editBusiness: false, invite: false, invitableRoles: [], changeRoles: false, manageSubAccounts: false, exportData: false, deleteAccount: false, apiKeys: false },
  };
  for (const [role, expected] of Object.entries(table)) {
    assert.deepEqual(settingsPermissions(role, true), expected, role);
  }
  assert.equal(settingsPermissions('owner', false).apiKeys, false, 'claves: solo Enterprise');
});

test('menú de cada persona', () => {
  const owner = { id: 'o', role: 'owner' };
  const admin = { id: 'a', role: 'admin' };
  const m = { id: 'm', role: 'member', pending: false };
  const pa = { id: 'pa', role: 'admin', pending: true };
  const pm = { id: 'pm', role: 'member', pending: true };
  const o = { id: 'o', role: 'owner', pending: false };
  const a2 = { id: 'a2', role: 'admin', pending: false };
  assert.deepEqual(memberActions(owner, m), { changeRole: true, remove: true, resend: false });
  assert.deepEqual(memberActions(owner, o), { changeRole: false, remove: false, resend: false });
  assert.deepEqual(memberActions(owner, pa), { changeRole: true, remove: true, resend: true });
  assert.deepEqual(memberActions(admin, a2), { changeRole: false, remove: true, resend: false }, 'un admin quita a otro admin');
  assert.deepEqual(memberActions(admin, pa), { changeRole: false, remove: true, resend: false }, 'un admin no reenvía a un admin');
  assert.deepEqual(memberActions(admin, pm), { changeRole: false, remove: true, resend: true });
  assert.deepEqual(memberActions(admin, { ...a2, id: 'a' }), { changeRole: false, remove: false, resend: false }, 'nunca a sí mismo');
  assert.deepEqual(memberActions({ id: 'x', role: 'member' }, pm), { changeRole: false, remove: false, resend: false });
});

test('subcuentas, exportación y confirmación', () => {
  assert.equal(subAccountLimit(Infinity), null);
  assert.equal(subAccountLimit(5), 5);
  const now = Date.parse('2026-11-20T09:00:00Z');
  assert.equal(daysLeft('2026-11-26T10:00:00Z', now), 7);
  assert.equal(daysLeft(null, now), 0);
  assert.equal(confirmMatches('  eventos ana ', 'Eventos Ana'), true);
  assert.equal(confirmMatches('', ''), false);
  assert.equal(confirmMatches('Eventos', 'Eventos Ana'), false);
});

test('mes y año en la zona de la organización', async () => {
  const { formatMonthYear } = await import('./settingsFormat');
  assert.equal(formatMonthYear('2026-03-01T03:00:00Z', 'America/Bogota', 'es'), 'febrero de 2026');
  assert.equal(formatMonthYear('2026-03-01T03:00:00Z', 'UTC', 'en'), 'March 2026');
});

test('web-60: los textos de Subcuentas dicen que comparten el plan', async () => {
  const { translate } = await import('../../../lib/translate');
  const es = (await import('../../../i18n/app/es.json')).default as Record<string, unknown>;
  const en = (await import('../../../i18n/app/en.json')).default as Record<string, unknown>;
  const tEs = (k: string, v?: Record<string, string | number>) => translate({ current: es, fallback: en }, 'es', k, v);
  const tEn = (k: string, v?: Record<string, string | number>) => translate({ current: en, fallback: en }, 'en', k, v);
  assert.match(
    tEs('settings.subAccounts.hint'),
    /^Negocios aparte con sus propios agentes y contactos\. Usan el plan de tu cuenta: los mensajes, agentes y contactos se suman entre todas\./
  );
  assert.equal(tEs('settings.subAccounts.aboutPlan'), 'Comparten el plan y los límites de tu cuenta.');
  assert.doesNotMatch(tEs('settings.subAccounts.hint'), /propio plan|y plan\./);
  // cada fila: los mensajes del mes, no "Plan Solo"
  const meta = (count: number) => tEs('settings.subAccounts.meta', { label: 'sede', count, n: String(count), date: 'diciembre de 2026' });
  assert.equal(meta(1), 'sede · 1 mensaje este mes · Creada en diciembre de 2026');
  assert.equal(meta(0), 'sede · 0 mensajes este mes · Creada en diciembre de 2026');
  assert.doesNotMatch(meta(5), /Plan/);
  assert.equal(
    tEn('settings.subAccounts.meta', { label: 'hq', count: 2, n: '2', date: 'December 2026' }),
    'hq · 2 messages this month · Created in December 2026'
  );
  assert.equal(tEn('settings.subAccounts.aboutPlan'), "They share your account's plan and limits.");
  assert.doesNotMatch(tEs('settings.subAccounts.deleteText', { name: 'X' }), /suscripción/);
});
