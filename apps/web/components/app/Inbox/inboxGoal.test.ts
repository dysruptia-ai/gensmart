import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatWaitMinutes, goalBarState, isOverGoal, waitTimes, waitTitle, type GoalConfig } from './inboxGoal';

const always: GoalConfig = { goalMinutes: 15, hours: null, timeZone: 'America/Bogota' };
const weekdays: GoalConfig = {
  goalMinutes: 15,
  timeZone: 'America/Bogota',
  hours: { '1': { open: '08:00', close: '18:00' }, '2': { open: '08:00', close: '18:00' }, '7': null },
};
const mondayNoon = Date.parse('2026-11-23T17:00:00Z'); // lunes 12:00 Bogotá
const ago = (min: number, from = mondayNoon) => new Date(from - min * 60_000).toISOString();

test('barra de la meta: nada, ámbar, roja y el tope de 100', () => {
  assert.deepEqual(goalBarState(null, always, mondayNoon), { kind: 'none' });
  assert.deepEqual(goalBarState(ago(9), always, mondayNoon), { kind: 'ok', waitMinutes: 9, percent: 60 });
  assert.deepEqual(goalBarState(ago(15), always, mondayNoon), { kind: 'ok', waitMinutes: 15, percent: 100 });
  assert.deepEqual(goalBarState(ago(31), always, mondayNoon), { kind: 'over', waitMinutes: 31, percent: 100 });
});

test('fuera de horario: la nota con la próxima apertura y nunca roja', () => {
  const sunday = Date.parse('2026-11-29T17:00:00Z');
  const s = goalBarState(ago(300, sunday), weekdays, sunday);
  assert.equal(s.kind, 'closed');
  assert.equal(s.kind === 'closed' && s.nextOpening?.toISOString(), '2026-11-30T13:00:00.000Z');
  assert.equal(isOverGoal(ago(300, sunday), weekdays, sunday), false);
});

test('la espera cuenta solo minutos de atención', () => {
  // lunes 08:05: el pedido llegó el domingo; solo cuentan 5 min
  const mondayOpen = Date.parse('2026-11-23T13:05:00Z');
  const s = goalBarState(new Date(Date.parse('2026-11-22T20:00:00Z')).toISOString(), weekdays, mondayOpen);
  assert.deepEqual(s, { kind: 'ok', waitMinutes: 5, percent: 33 });
  assert.equal(isOverGoal(ago(16), weekdays, mondayNoon), true);
  assert.equal(isOverGoal(ago(16), null, mondayNoon), false);
});

test('formatWaitMinutes', () => {
  assert.equal(formatWaitMinutes(31), '31 min');
  assert.equal(formatWaitMinutes(60), '1 h');
  assert.equal(formatWaitMinutes(75), '1 h 15 min');
});

test('la espera de la lista y la del hilo: minutos de atención, el tiempo real en el tooltip (web-48b)', () => {
  // Escribió el sábado a las 12:00 Bogotá; el lunes a las 12:00 llevan 4 h de atención (08:00-12:00)
  const since = ago(48 * 60);
  const w = waitTimes(since, weekdays, mondayNoon);
  assert.deepEqual(w, { shown: '4 h', real: '2 d', business: true });
  const t = (key: string, v?: Record<string, string | number>) => `${key}|${JSON.stringify(v)}`;
  assert.equal(waitTitle(w, t), 'inbox.goal.waitTitle|{"real":"2 d","business":"4 h"}');
  // Sin meta cargada: el tiempo real y sin tooltip
  const plain = waitTimes(ago(95), null, mondayNoon);
  assert.deepEqual(plain, { shown: '1 h 35 min', real: '1 h 35 min', business: false });
  assert.equal(waitTitle(plain, t), undefined);
  // Siempre abierto: los dos coinciden
  assert.equal(waitTimes(ago(31), always, mondayNoon).shown, '31 min');
});
