import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chartPoints, dayPart, formatAverage, isNewAccount, resetDay, scoreTone, shortDay } from './todayFormat';
import type { TodayStats } from './types';

test('resetDay: el día de reinicio, sin correrse por la zona', () => {
  assert.equal(resetDay('2027-01-01', 'es'), '1 de enero');
  assert.equal(resetDay('2027-01-01', 'en'), 'January 1');
});

test('dayPart: en la zona de la organización', () => {
  const at = new Date('2026-12-02T15:00:00Z'); // 10:00 en Bogotá, 15:00 en UTC, 00:00 en Tokio
  assert.equal(dayPart(at, 'America/Bogota'), 'morning');
  assert.equal(dayPart(at, 'UTC'), 'afternoon');
  assert.equal(dayPart(at, 'Asia/Tokyo'), 'evening');
});

test('isNewAccount: solo sin contactos, sin leads y sin agentes', () => {
  const stats = { leads: { month: 0 } } as TodayStats;
  assert.equal(isNewAccount(stats, { stages: [], total: 0 }, []), true);
  assert.equal(isNewAccount(stats, { stages: [], total: 3 }, []), false);
  assert.equal(isNewAccount(stats, { stages: [], total: 0 }, [{ id: 'a' } as never]), false);
  assert.equal(isNewAccount(null, { stages: [], total: 0 }, []), false);
});

test('formatAverage y scoreTone', () => {
  assert.equal(formatAverage(6.4, 'es'), '6,4');
  assert.equal(formatAverage(6, 'en'), '6.0');
  assert.equal(scoreTone(7), 'high');
  assert.equal(scoreTone(4), 'mid');
  assert.equal(scoreTone(3), 'low');
  assert.equal(scoreTone(null), 'none');
});

test('chartPoints: escala al máximo y reparte el ancho', () => {
  const { points, max } = chartPoints(
    [
      { date: '2026-11-01', count: 0 },
      { date: '2026-11-02', count: 4 },
      { date: '2026-11-03', count: 2 },
    ],
    100,
    50
  );
  assert.equal(max, 4);
  assert.deepEqual(points.map((p) => [p.x, p.y]), [[0, 50], [50, 0], [100, 25]]);
  // sin datos no divide por cero
  assert.equal(chartPoints([], 100, 50).max, 1);
});

test('shortDay: no se corre de día', () => {
  assert.equal(shortDay('2026-11-15', 'en'), 'Nov 15');
});
