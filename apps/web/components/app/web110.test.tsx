/**
 * web-110 en la web: el simulador explica el modo "link de compra enviado" y el aviso de quien dijo que ya compró.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LanguageContext } from '../../contexts/LanguageContext';
import es from '../../i18n/app/es.json';
import en from '../../i18n/app/en.json';
import type { ProactiveGoal, ProactivePurchaseLink } from './AgentEditor/proactiveFormat';

const noop = () => undefined;
const wrap = (node: React.ReactNode, language: 'en' | 'es' = 'es') =>
  renderToStaticMarkup(<LanguageContext.Provider value={{ language, setLanguage: noop, isLanguageResolved: true }}>{node}</LanguageContext.Provider>)
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/&#x27;/g, "'");

const CONFIG = {
  enabled: true, objective: 'sales' as const, preset: 'sales' as const, quiet_hours: { start: '20:00', end: '08:00' }, template_id: null,
  cadence_mode: 'preset' as const, custom_cadence: null, use_tools: true,
};

async function simulated(sim: { purchaseLink?: ProactivePurchaseLink | null; goal?: ProactiveGoal; rule?: string | null }, language: 'en' | 'es' = 'es'): Promise<string> {
  const ProactiveTab = (await import('./AgentEditor/ProactiveTab')).default;
  return wrap(
    <ProactiveTab
      agentId="a1"
      readOnly={false}
      notify={noop}
      preload={{
        data: { config: CONFIG, planAllows: true, globalEnabled: true, timezone: 'America/Bogota' },
        metrics: { sent: 1, replied: 0, skippedByAi: 0, optedOut: 0, goalReached: 0 },
        simulation: { attempt: 1, cycle: 1, scheduledFor: null, step: 'decided', switchesOff: [], rule: null, kind: null, decision: null, template: null, ...sim },
      }}
    />,
    language
  );
}

const at = '2026-12-28T15:00:00Z';
const link = { source: 'tool' as const, detail: 'create_draft_order', at };

test('simulador: dice que ya se envió el link de compra, de dónde salió y qué cambia', async () => {
  const L = es.agentEditor.proactive.simLink;
  const html = await simulated({ purchaseLink: link });
  assert.ok(html.includes(L.title) && html.includes('create_draft_order') && html.includes(L.effect));
  assert.ok((await simulated({ purchaseLink: { source: 'url', detail: 'aurora.co/checkout', at } })).includes('aurora.co/checkout'));
  assert.ok((await simulated({ purchaseLink: link }, 'en')).includes(en.agentEditor.proactive.simLink.effect));
  assert.ok(!(await simulated({ purchaseLink: null })).includes(L.title));
  assert.ok((await simulated({ purchaseLink: link, rule: 'purchase_link_limit' })).includes(es.agentEditor.proactive.rules.purchase_link_limit));
});

test('quien dijo que ya compró: simulador y Bandeja', async () => {
  const html = await simulated({ purchaseLink: link, rule: 'goal_reached', goal: { kind: 'self_reported_purchase', at, timezone: null } });
  assert.ok(html.includes('el cliente dijo que ya compró (28 dic, 10:00 a. m.)'));
  assert.ok(!html.includes(es.agentEditor.proactive.simLink.title), 'no promete otro mensaje');
  const Notice = (await import('./Inbox/ProactiveGoalNotice')).default;
  assert.ok(wrap(<Notice kind="self_reported_purchase" />).includes('Seguimiento cancelado: dijo que ya compró'));
  assert.ok(wrap(<Notice kind="self_reported_purchase" />, 'en').includes('they said they already bought'));
});
