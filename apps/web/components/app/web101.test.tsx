/**
 * web-101 en la web: el interruptor de datos reales y la lista de consultas, el simulador con lo consultado,
 * la métrica nueva y el aviso de coexistencia al bajar de plan. Render estático (patrón de web99.test.tsx).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LanguageContext } from '../../contexts/LanguageContext';
import en from '../../i18n/app/en.json';
import es from '../../i18n/app/es.json';
import { coexistenceWarning } from './Billing/billingFormat';
import { metricsList, toolLabels, toolName, toolRunText, type ProactiveTool } from './AgentEditor/proactiveFormat';
import type { ProactiveTabPreload } from './AgentEditor/ProactiveTab';

const noop = () => undefined;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/'/g, '&#x27;').replace(/"/g, '&quot;');
const T = es.agentEditor.proactive.tools;
const CONFIG = {
  enabled: true, objective: 'sales' as const, preset: 'sales' as const, quiet_hours: { start: '20:00', end: '08:00' }, template_id: null,
  cadence_mode: 'preset' as const, custom_cadence: null, use_tools: true,
};
const DATA = { config: CONFIG, planAllows: true, globalEnabled: true, whatsappConnected: false };
const AGENDA: ProactiveTool = { kind: 'agenda', tool: 'check_availability', server: null };

async function tab(preload: ProactiveTabPreload): Promise<string> {
  const ProactiveTab = (await import('./AgentEditor/ProactiveTab')).default;
  return renderToStaticMarkup(
    <LanguageContext.Provider value={{ language: 'es', setLanguage: noop, isLanguageResolved: true }}>
      <ProactiveTab agentId="a1" readOnly={false} notify={noop} preload={preload} />
    </LanguageContext.Provider>
  );
}
/** t() mínimo sobre es.json, con la misma regla: sin traducción devuelve la clave. */
const t = (key: string, params: Record<string, string | number> = {}): string => {
  const v = key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), es);
  return typeof v === 'string' ? v.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? '')) : key;
};

test('pestaña: interruptor, lista amigable y nota; sin herramientas, apagado y explicado', async () => {
  const on = await tab({ data: DATA, tools: [AGENDA, { kind: 'mcp', tool: 'search_products', server: 'Mi tienda' }] });
  assert.ok(on.includes(esc(T.toggle)) && on.includes(esc(T.note)));
  assert.ok(on.includes('Horarios libres de tu agenda') && on.includes('Mi tienda: buscar productos'));
  const none = await tab({ data: DATA, tools: [] });
  assert.ok(none.includes(esc(T.none)));
  assert.ok(!none.includes(esc(T.note)));
});

test('nombres: conocidos traducidos, desconocidos legibles, sin repetidos', () => {
  assert.equal(toolName({ kind: 'mcp', tool: 'getStoreHours', server: 'Tienda' }, t), 'Tienda: get store hours');
  assert.deepEqual(toolLabels([{ kind: 'mcp', tool: 'get_product', server: 'X' }, { kind: 'mcp', tool: 'get_product_details', server: 'X' }], t), ['X: ver un producto']);
});

test('simulador: lo consultado en una línea, y qué pasa si falló', async () => {
  assert.equal(toolRunText({ ...AGENDA, ok: true, summary: { type: 'slots', date: '2026-12-24', slots: ['09:00', '10:00'] } }, t), '2026-12-24: 09:00, 10:00');
  assert.equal(toolRunText({ ...AGENDA, ok: true, summary: { type: 'slots', date: '2026-12-24', slots: [] } }, t), '2026-12-24: sin horarios libres');
  assert.equal(toolRunText({ ...AGENDA, ok: true, summary: { type: 'products', items: [{ name: 'Bota', price: '289900', stock: '3' }] } }, t), 'Bota · 289900 · 3 en stock');
  assert.equal(toolRunText({ ...AGENDA, ok: true, summary: { type: 'order', status: 'shipped', total: null } }, t), 'shipped');
  assert.equal(toolRunText({ ...AGENDA, ok: true, summary: null }, t), T.runOk);
  const html = await tab({
    data: DATA,
    tools: [AGENDA],
    conversations: [{ id: 'c1', channel: 'web', status: 'active', contactName: null, lastMessageAt: null }],
    simulation: {
      attempt: 1, cycle: 1, scheduledFor: null, step: 'decided', switchesOff: [], rule: null, kind: 'text', template: null,
      decision: { should_send: true, message: '¿9:00 o 10:00?', reason: 'r', stage: 's', opted_out: false, customer_said_when: null },
      tools: [{ ...AGENDA, ok: false, summary: null }],
    },
  });
  assert.ok(html.includes(T.simTitle) && html.includes(esc(T.runFailed)));
});

test('métricas: "Con datos reales" y "Reescritos para no repetir"', () => {
  assert.deepEqual(metricsList({ sent: 4, replied: 2, skippedByAi: 1, optedOut: 0, retried: 3, withData: 2 }).at(-1), { key: 'withData', value: 2 });
  assert.equal(es.agentEditor.proactive.metrics.withData, 'Con datos reales');
  assert.equal(en.agentEditor.proactive.metrics.retried, 'Rewritten to avoid repetition');
});

test('cambio de plan: aviso de coexistencia solo al pasar a un plan que no la incluye', () => {
  for (const plan of ['solo', 'starter'] as const) assert.equal(coexistenceWarning(true, plan), true, plan);
  for (const plan of ['pro', 'enterprise'] as const) assert.equal(coexistenceWarning(true, plan), false, plan);
  assert.equal(coexistenceWarning(false, 'solo'), false);
  assert.ok(es.billing.upgrade.over.coexistence.startsWith('Tu número en modo coexistencia sigue funcionando') && en.billing.upgrade.over.coexistence);
});
