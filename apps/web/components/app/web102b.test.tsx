/**
 * web-102b en la web: simulador, métricas y aviso de la Bandeja cuando el cliente ya agendó o compró.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LanguageContext } from '../../contexts/LanguageContext';
import es from '../../i18n/app/es.json';
import { goalWhen, metricsList, type ProactiveGoal } from './AgentEditor/proactiveFormat';

const noop = () => undefined;
// "p. m." lleva un espacio duro
const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ').replace(/&#x27;/g, "'");
const wrap = (node: React.ReactNode, language: 'en' | 'es' = 'es') =>
  plain(renderToStaticMarkup(<LanguageContext.Provider value={{ language, setLanguage: noop, isLanguageResolved: true }}>{node}</LanguageContext.Provider>));

const CONFIG = {
  enabled: true, objective: 'scheduling' as const, preset: 'scheduling' as const, quiet_hours: { start: '20:00', end: '08:00' }, template_id: null,
  cadence_mode: 'preset' as const, custom_cadence: null, use_tools: true,
};
const APPOINTMENT: ProactiveGoal = { kind: 'appointment', at: '2026-12-23T19:00:00Z', timezone: 'America/Bogota' };

async function simulated(goal: ProactiveGoal, language: 'en' | 'es' = 'es'): Promise<string> {
  const ProactiveTab = (await import('./AgentEditor/ProactiveTab')).default;
  return wrap(
    <ProactiveTab
      agentId="a1"
      readOnly={false}
      notify={noop}
      preload={{
        data: { config: CONFIG, planAllows: true, globalEnabled: true, timezone: 'America/Bogota' },
        metrics: { sent: 1, replied: 0, skippedByAi: 0, optedOut: 0, goalReached: 6 },
        simulation: { attempt: 4, cycle: 1, scheduledFor: null, step: 'hard_rule', switchesOff: [], rule: 'goal_reached', goal, kind: null, decision: null, template: null },
      }}
    />,
    language
  );
}

test('fecha de la cita en la zona de su calendario; el pedido, en la de la organización', () => {
  assert.equal(plain(goalWhen(APPOINTMENT, 'es', 'UTC')), '23 dic, 2:00 p. m.');
  assert.equal(plain(goalWhen(APPOINTMENT, 'en', 'UTC')), 'Dec 23, 2:00 PM');
  assert.equal(plain(goalWhen({ ...APPOINTMENT, timezone: null }, 'es', 'America/Mexico_City')), '23 dic, 1:00 p. m.');
});

test('simulador: dice que ya agendó o compró, sin número de intento ni motivo repetido', async () => {
  const html = await simulated(APPOINTMENT);
  assert.ok(html.includes('No enviaría nada: ya agendó (cita del 23 dic, 2:00 p. m.).'));
  assert.ok(!html.includes('Intento 4 de 3') && !html.includes(es.agentEditor.proactive.rules.goal_reached));
  assert.ok((await simulated({ kind: 'order', at: '2026-12-20T15:00:00Z', timezone: null })).includes('ya compró (pedido creado el 20 dic, 10:00 a. m.)'));
  assert.ok((await simulated(APPOINTMENT, 'en')).includes('already booked (appointment on Dec 23, 2:00 PM)'));
});

test('métricas: contador propio, aparte de "Omitidos por la IA"', async () => {
  const html = await simulated(APPOINTMENT);
  assert.ok(html.includes('Omitidos: ya agendó o compró') && html.includes('>6<'));
  assert.ok((await simulated(APPOINTMENT, 'en')).includes('Skipped: already booked or ordered'));
  assert.ok(!metricsList({ sent: 1, replied: 0, skippedByAi: 0, optedOut: 0 }).some((m) => m.key === 'goalReached'), 'una API anterior no la manda');
});

test('Bandeja: aviso de cancelado porque ya agendó o ya compró', async () => {
  const Notice = (await import('./Inbox/ProactiveGoalNotice')).default;
  assert.ok(wrap(<Notice kind="appointment" />).includes('Seguimiento cancelado: ya agendó'));
  assert.ok(wrap(<Notice kind="order" />).includes('Seguimiento cancelado: ya compró'));
  assert.ok(wrap(<Notice kind="order" />, 'en').includes('Follow-up cancelled: already ordered'));
});
