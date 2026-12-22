/**
 * web-102 en la web: resultados de la pestaña, tarjeta de Hoy, marca de la Bandeja, dinero y simulador.
 * Render estático (patrón de web99.test.tsx).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LanguageContext } from '../../contexts/LanguageContext';
import en from '../../i18n/app/en.json';
import es from '../../i18n/app/es.json';
import { dismissDiscover, formatMoney, isDiscoverDismissed, salesText, type ProactiveResults, type TodayProactive } from '../../lib/proactive-results';
import { followupReplies } from './Inbox/proactive';
import type { ThreadMessage } from './Inbox/types';
import { toolRunText } from './AgentEditor/proactiveFormat';

const noop = () => undefined;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/'/g, '&#x27;').replace(/"/g, '&quot;');
const wrap = (node: React.ReactNode, language: 'en' | 'es' = 'es') =>
  renderToStaticMarkup(<LanguageContext.Provider value={{ language, setLanguage: noop, isLanguageResolved: true }}>{node}</LanguageContext.Provider>);

const RESULTS: ProactiveResults = {
  days: 30, sent: 20, recovered: 12, advanced: 5, appointments: 4, orders: 2, sales: [{ currency: 'COP', total: 380000 }],
  estimated: null, storeSalesNotCounted: false,
  conversations: [{ conversationId: 'conv-9', contactName: 'Laura', channel: 'whatsapp', attempt: 2, result: 'booked', at: '2026-12-20T15:00:00Z' }],
};
const CONFIG = {
  enabled: true, objective: 'sales' as const, preset: 'sales' as const, quiet_hours: { start: '20:00', end: '08:00' }, template_id: null,
  cadence_mode: 'preset' as const, custom_cadence: null, use_tools: true,
};

async function tab(results: ProactiveResults | null, config = {}, language: 'en' | 'es' = 'es', planAllows = true): Promise<string> {
  const ProactiveTab = (await import('./AgentEditor/ProactiveTab')).default;
  return wrap(
    <ProactiveTab agentId="a1" readOnly={false} notify={noop} preload={{ data: { config: { ...CONFIG, ...config }, planAllows, globalEnabled: true }, results }} />,
    language
  );
}
async function today(data: TodayProactive | null, canManage = true, language: 'en' | 'es' = 'es'): Promise<string> {
  const ProactiveCard = (await import('./Today/ProactiveCard')).default;
  return wrap(<ProactiveCard data={data} orgId="o1" canManage={canManage} />, language);
}

test('dinero: una cifra por moneda, con su código solo si hay más de una', () => {
  assert.equal(formatMoney({ currency: 'COP', total: 380000 }, 'es'), '$380.000');
  assert.equal(formatMoney({ currency: 'COP', total: 380000 }, 'en'), '$380,000');
  assert.equal(formatMoney({ currency: 'USD', total: 49.5 }, 'es'), '$49,50');
  assert.equal(formatMoney({ currency: 'raro', total: 10 }, 'es'), '10 raro');
  assert.equal(salesText([{ currency: 'COP', total: 380000 }], 'es'), '$380.000');
  assert.equal(salesText([{ currency: 'COP', total: 380000 }, { currency: 'USD', total: 50 }], 'es'), '$380.000 COP · $50 USD');
  assert.equal(salesText([{ currency: 'COP', total: 380000 }], 'es', ['USD']), '$380.000 COP');
});

test('pestaña: resultados, lista con enlace a la Bandeja y estimado solo si está configurado', async () => {
  const R = es.agentEditor.proactive.results;
  const html = await tab(RESULTS);
  for (const text of ['Resultados (últimos 30 días)', R.reading, R.recovered, R.sales, '$380.000', 'Laura', 'intento 2', R.kinds.booked]) assert.ok(html.includes(esc(text)), text);
  assert.ok(html.includes('href="/dashboard/conversations/conv-9"'));
  assert.ok(!html.includes(R.estimated) && !html.includes(R.storeNote));
  const est = await tab({
    ...RESULTS, storeSalesNotCounted: true,
    estimated: { currency: 'COP', total: 1200000, appointments: 4, appointmentValue: 250000, leads: 1, leadValue: 200000 },
  });
  assert.ok(est.includes(`${R.estimated} <strong>$1.200.000</strong> ${R.estimatedNote}`));
  assert.ok(est.includes('4 citas × $250.000 + 1 lead × $200.000.'));
  assert.ok(est.includes(R.storeNote));
  assert.ok(!est.includes('1.580.000'), 'real y estimado no se suman');
  const mixed = await tab({ ...RESULTS, estimated: { currency: 'USD', total: 40, appointments: 4, appointmentValue: 10, leads: 0, leadValue: null } }, {}, 'en');
  assert.ok(mixed.includes('$380,000 COP') && mixed.includes('$40 USD'));
  assert.ok((await tab({ ...RESULTS, sales: [], conversations: [] })).includes(R.empty));
  assert.ok(!(await tab(RESULTS, {}, 'es', false)).includes(R.recovered), 'sin el plan no aparece');
});

test('pestaña: "¿Cuánto vale para ti…?" con lo guardado', async () => {
  const html = await tab(null, { estimated_value: { appointment: 50000, currency: 'MXN' } });
  assert.ok(html.includes(es.agentEditor.proactive.value.title) && html.includes('value="50000"'));
  assert.match(html, /<option value="MXN" selected="">/);
  assert.match(await tab(null), /<option value="COP" selected="">/);
});

test('Hoy: resultados, sin respuestas, oculta y descubrimiento', async () => {
  const totals = { sent: 20, recovered: 12, advanced: 5, appointments: 4, orders: 2, sales: [{ currency: 'COP', total: 380000 }] };
  const full = await today({ state: 'results', agentId: 'a1', ...totals });
  assert.ok(full.includes('Este mes retomó 12 conversaciones') && full.includes('4 citas · 2 pedidos creados por $380.000'));
  assert.ok(full.includes('href="/dashboard/agents/a1?tab=proactive"'));
  assert.ok(!(await today({ state: 'results', agentId: 'a1', ...totals }, false)).includes('href'), 'un miembro no puede abrir la pestaña');
  const none = await today({ state: 'results', agentId: 'a1', sent: 3, recovered: 0, advanced: 0, appointments: 0, orders: 0, sales: [] });
  assert.ok(none.includes('Envió 3 seguimientos; aún sin respuestas este mes.'));
  assert.equal(await today({ state: 'hidden' }), '');
  assert.equal(await today(null), '');
  const discover = await today({ state: 'discover', agentId: 'a7' });
  assert.ok(discover.includes(es.today.proactive.discoverTitle) && discover.includes('/dashboard/agents/a7?tab=proactive'));
  assert.equal(await today({ state: 'discover', agentId: 'a7' }, false), '');
  assert.ok((await today({ state: 'discover', agentId: 'a7' }, true, 'en')).includes(en.today.proactive.discoverTitle));
});

test('descubrimiento: cerrada, no vuelve en 30 días (por organización); sin localStorage no falla', async () => {
  const store = new Map<string, string>();
  const g = globalThis as { window?: unknown };
  const before = g.window;
  try {
    g.window = { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } };
    const now = Date.now();
    assert.equal(isDiscoverDismissed('o1', now), false);
    dismissDiscover('o1', now);
    assert.equal(isDiscoverDismissed('o1', now + 29 * 86_400_000), true);
    assert.equal(isDiscoverDismissed('o1', now + 31 * 86_400_000), false);
    assert.equal(isDiscoverDismissed('o2', now), false);
    assert.equal(await today({ state: 'discover', agentId: 'a7' }), '');
    g.window = { get localStorage(): never { throw new Error('bloqueado'); } };
    assert.equal(isDiscoverDismissed('o1'), false);
    assert.doesNotThrow(() => dismissDiscover('o1'));
  } finally {
    if (before === undefined) delete g.window;
    else g.window = before;
  }
});

test('Bandeja: marca el primer mensaje del cliente tras cada seguimiento, hasta 7 días', () => {
  const m = (id: string, role: ThreadMessage['role'], day: number, attempt?: number, over: Partial<ThreadMessage> = {}): ThreadMessage => ({
    id, role, content: 'x', createdAt: new Date(Date.UTC(2026, 11, 1) + day * 86_400_000).toISOString(),
    metadata: attempt ? { proactive: { attempt, followupId: `f${id}` } } : {}, ...over,
  });
  const marks = (list: ThreadMessage[]) => [...followupReplies(list)];
  assert.deepEqual(marks([m('1', 'user', 0), m('2', 'assistant', 1, 1), m('3', 'assistant', 2, 2), m('4', 'user', 3), m('5', 'user', 3.1)]), [['4', 2]]);
  assert.deepEqual(marks([m('1', 'assistant', 0, 1), m('2', 'user', 8), m('3', 'user', 8.1)]), []);
  assert.deepEqual(marks([m('1', 'assistant', 0), m('2', 'user', 1)]), []);
  assert.deepEqual(marks([m('1', 'assistant', 0, 1), m('2', 'assistant', 1, 2, { deliveryStatus: 'failed' }), m('3', 'user', 2)]), [['3', 1]]);
  assert.equal(es.inbox.proactive.replied, 'Respondió al seguimiento (intento {attempt})');
});

test('simulador: "+N más" cuando hubo más de 8 horarios', () => {
  const t = (key: string, params: Record<string, string | number> = {}): string => {
    const v = key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], es);
    return typeof v === 'string' ? v.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? '')) : key;
  };
  const run = { kind: 'agenda' as const, tool: 'check_availability', server: null, ok: true };
  assert.equal(toolRunText({ ...run, summary: { type: 'slots', date: '2026-12-24', slots: ['09:00', '10:00'], more: 3 } }, t), '2026-12-24: 09:00, 10:00 +3 más');
});
