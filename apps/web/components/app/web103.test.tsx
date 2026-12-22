/**
 * web-103 en la web: "Qué funciona", sugerencias de tiempos y panel de Admin. Render estático (patrón de web102.test.tsx).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ProactiveSuggestion } from '@gensmart/shared';
import { LanguageContext } from '../../contexts/LanguageContext';
import en from '../../i18n/app/en.json';
import es from '../../i18n/app/es.json';
import type { ProactiveResults } from '../../lib/proactive-results';
import { suggestionText } from './AgentEditor/proactiveFormat';
import type { AdminProactiveData } from './Admin/AdminProactive';

const noop = () => undefined;
const plain = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/[\s\u00a0\u202f]+/g, ' ');
const wrap = (node: React.ReactNode, language: 'en' | 'es' = 'es') =>
  renderToStaticMarkup(<LanguageContext.Provider value={{ language, setLanguage: noop, isLanguageResolved: true }}>{node}</LanguageContext.Provider>);
const translate = (dict: unknown) => (key: string, params: Record<string, string | number> = {}): string => {
  const get = (k: string) => k.split('.').reduce<unknown>((o, part) => (o as Record<string, unknown> | undefined)?.[part], dict);
  const v = get(key) ?? get(`${key}_${params['count'] === 1 ? 'one' : 'other'}`);
  return typeof v === 'string' ? v.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? '')) : key;
};

const TEMPLATE: ProactiveSuggestion = { id: 'template_off', current: { sent: 40, replied: 1 }, change: { attempt3: null } };
const TIMING: ProactiveSuggestion = {
  id: 'attempt1_timing', basis: 'range', current: { min: 240, sent: 50, replied: 6 }, better: { min: 60, sent: 50, replied: 17 }, change: { attempt1: 60 },
};
const SLOT: ProactiveSuggestion = {
  id: 'time_slot', best: { slot: 'midday', sent: 100, replied: 38 }, worst: { slot: 'evening', sent: 100, replied: 21 }, change: null,
};
const RESULTS: ProactiveResults = {
  days: 30, sent: 57, recovered: 20, advanced: 0, appointments: 4, orders: 2, sales: [], estimated: null, storeSalesNotCounted: false, conversations: [],
  breakdown: {
    attempts: [{ key: 'attempt1', sent: 50, replied: 17, results: 6 }, { key: 'attempt2', sent: 20, replied: 5, results: 0 }, { key: 'attempt3_template', sent: 19, replied: 19, results: 0 }],
    slots: [{ key: 'morning', sent: 59, replied: 26, results: 6 }],
    channels: [{ key: 'facebook', sent: 59, replied: 26, results: 6 }],
    data: [{ key: 'without', sent: 59, replied: 26, results: 6 }],
    rewrites: [{ key: 'original', sent: 59, replied: 26, results: 6 }],
  },
  suggestions: { sent: 59, needed: 30, items: [TEMPLATE, SLOT] },
};
async function tab(results: ProactiveResults, language: 'en' | 'es' = 'es'): Promise<string> {
  const ProactiveTab = (await import('./AgentEditor/ProactiveTab')).default;
  const config = {
    enabled: true, objective: 'sales' as const, preset: 'sales' as const, quiet_hours: { start: '20:00', end: '08:00' }, template_id: null,
    cadence_mode: 'preset' as const, custom_cadence: null, use_tools: true,
  };
  return wrap(<ProactiveTab agentId="a1" readOnly={false} notify={noop} preload={{ data: { config, planAllows: true, globalEnabled: true }, results }} />, language);
}

test('Qué funciona: porcentaje con 20 envíos o más, "pocos datos" con menos', async () => {
  const text = plain(await tab(RESULTS));
  const I = es.agentEditor.proactive.insights;
  assert.ok(text.includes('Qué funciona (últimos 30 días)'));
  assert.match(text, /Intento 1 50 34 % 6/);
  assert.match(text, /Intento 2 20 25 % 0/);
  assert.match(text, /Intento 3, plantilla 19 pocos datos 0/);
  assert.ok(!text.includes('100 %'), 'con 19 envíos no se destaca el porcentaje');
  assert.ok(text.includes('Messenger') && text.includes(I.slots.morning) && text.includes(I.rewrites.original));
  assert.ok(plain(await tab(RESULTS, 'en')).includes(en.agentEditor.proactive.insights.attempts.attempt3_template));
  const empty = { attempts: [], slots: [], channels: [], data: [], rewrites: [] };
  assert.ok(plain(await tab({ ...RESULTS, breakdown: empty })).includes(I.empty));
});

test('sugerencias: "Aplicar" solo si hay un cambio que cargar; sin datos dice cuántos faltan', async () => {
  const S = es.agentEditor.proactive.suggestions;
  const html = await tab(RESULTS);
  assert.equal(html.split(`>${S.apply}<`).length - 1, 1, 'la observación de la franja no se aplica');
  assert.equal(html.split(`>${es.agentEditor.proactive.dismiss}<`).length - 1, 2);
  const few = plain(await tab({ ...RESULTS, suggestions: { sent: 12, needed: 30, items: [] } }));
  assert.ok(few.includes('Aún no hay datos suficientes para sugerir cambios (12 de 30 envíos)'));
  assert.ok(plain(await tab({ ...RESULTS, suggestions: { sent: 80, needed: 30, items: [] } })).includes(S.none));
  // Una API anterior no manda los bloques
  const old = plain(await tab({ ...RESULTS, breakdown: undefined, suggestions: undefined }));
  assert.ok(!old.includes('Qué funciona') && !old.includes(S.title));
});

test('textos de cada sugerencia en los dos idiomas, sin claves crudas', () => {
  const text = (s: ProactiveSuggestion, language: 'es' | 'en') => {
    const r = suggestionText(s, translate(language === 'es' ? es : en), language);
    return [r.evidence, r.advice].filter(Boolean).join(' ').replace(/[\u00a0\u202f]/g, ' ');
  };
  assert.equal(text(TIMING, 'es'), 'Tus clientes respondieron 34 % al primer intento enviado 1 hora después de la respuesta del agente y 12 % al enviado después de 4 horas. Prueba enviar el primero después de 1 hora.');
  assert.equal(text(SLOT, 'es'), 'Tus clientes responden más entre 12 y 15 h (38 % vs 21 % en la noche).');
  for (const language of ['es', 'en'] as const) {
    for (const s of [TEMPLATE, TIMING, { ...TIMING, basis: 'attempt2' as const }, SLOT]) {
      assert.doesNotMatch(text(s, language), /agentEditor\.|\{|undefined|\.\./, `${language} ${s.id}`);
    }
  }
});

test('Admin: totales, motivos, costo en milésimas, monedas separadas y enlaces', async () => {
  const { AdminProactiveView } = await import('./Admin/AdminProactive');
  const data: AdminProactiveData = {
    days: 30, globalEnabled: false, active: { organizations: 2, agents: 3 }, sent: 200, replied: 50, appointments: 7, orders: 3,
    sales: [{ currency: 'COP', total: 380000 }, { currency: 'USD', total: 50 }],
    skipped: { total: 28, byReason: { ai: 1, repetition: 2, goal: 3, opted_out: 4, window: 5, requested: 0, template: 6, other: 7 } },
    failed: 1, aiCost: { totalUsd: 0.5, attempts: 228, averageUsd: 0.0022 }, templatesSent: 12,
    organizations: [{ id: 'org-1', name: 'Clínica Sol', plan: 'pro', activeAgents: 2, sent: 150, replied: 45, appointments: 7, orders: 0, aiCostUsd: 0.4 }],
  };
  const html = wrap(<AdminProactiveView result={{ state: 'ready', data }} retry={noop} />);
  const text = plain(html);
  for (const part of ['Agentes activos: 3 · Organizaciones: 2', '25 % de los enviados', '$380.000 COP · $50 USD', '0,0022', 'No enviados: 28', 'enviadas: 12', 'Clínica Sol', '30 %']) assert.ok(text.includes(part), part);
  for (const label of Object.values(es.admin.proactive.skip)) assert.ok(text.includes(label), label);
  assert.ok(html.includes('href="/admin/organizations/org-1"') && html.includes('href="/admin/settings"'));
  assert.ok(text.includes(es.admin.settings.proactiveOff));
  const empty = wrap(<AdminProactiveView result={{ state: 'ready', data: { ...data, sent: 0, replied: 0, organizations: [], aiCost: { totalUsd: 0, attempts: 0, averageUsd: null } } }} retry={noop} />, 'en');
  assert.ok(empty.includes(en.admin.proactive.orgsEmpty) && empty.includes(en.admin.proactive.noAi) && !empty.includes('NaN'));
});
