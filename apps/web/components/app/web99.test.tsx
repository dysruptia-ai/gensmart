/**
 * web-99: seguimiento proactivo en la web. Render estático con datos simulados (patrón de web97.test.tsx):
 * la pestaña del agente (candado, aviso del global, plantillas, cadencia), la línea de la Bandeja con
 * "Cancelar seguimiento", la marca de la burbuja y los textos ES/EN.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LanguageContext } from '../../contexts/LanguageContext';
import en from '../../i18n/app/en.json';
import es from '../../i18n/app/es.json';
import type { ThreadMessage } from './Inbox/types';
import { isProactiveMessage } from './Inbox/proactive';
import { cadenceParts, metricsList, suggestedTemplateKey, usableTemplates, type ProactiveTemplate } from './AgentEditor/proactiveFormat';
import type { ProactiveTabPreload } from './AgentEditor/ProactiveTab';

const noop = () => undefined;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/'/g, '&#x27;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const wrap = (node: React.ReactNode, language: 'en' | 'es' = 'en') =>
  renderToStaticMarkup(<LanguageContext.Provider value={{ language, setLanguage: noop, isLanguageResolved: true }}>{node}</LanguageContext.Provider>);
const p = en.agentEditor.proactive;

const CONFIG = { enabled: true, objective: 'sales' as const, preset: 'sales' as const, quiet_hours: { start: '20:00', end: '08:00' }, template_id: null, cadence_mode: 'preset' as const, custom_cadence: null, use_tools: true };
const tpl = (over: Partial<ProactiveTemplate> = {}): ProactiveTemplate => ({
  id: 't1', name: 'retomar_conversacion', title: 'Retomar la conversación', language: 'es', category: 'UTILITY', status: 'APPROVED', supported: true, ...over,
});

async function tab(preload: ProactiveTabPreload | undefined, readOnly = false, language: 'en' | 'es' = 'en'): Promise<string> {
  const ProactiveTab = (await import('./AgentEditor/ProactiveTab')).default;
  return wrap(<ProactiveTab agentId="a1" readOnly={readOnly} notify={noop} preload={preload} />, language);
}

// ── Lógica pura ──

test('plantilla sugerida según el objetivo; solo aprobadas y compatibles; cadencia legible', () => {
  assert.equal(suggestedTemplateKey('scheduling'), 'appointment');
  assert.equal(suggestedTemplateKey('sales'), 'quote');
  for (const o of ['dropshipping', 'leads', 'other'] as const) assert.equal(suggestedTemplateKey(o), 'follow_up');
  const list = [tpl(), tpl({ id: 't2', status: 'PENDING' }), tpl({ id: 't3', supported: false }), tpl({ id: 't4', status: 'REJECTED' })];
  assert.deepEqual(usableTemplates(list).map((t) => t.id), ['t1']);
  assert.deepEqual(cadenceParts(45 * 60_000), { value: 45, unit: 'minutes' });
  assert.deepEqual(cadenceParts(20 * 3_600_000), { value: 20, unit: 'hours' });
  assert.deepEqual(cadenceParts(2 * 86_400_000), { value: 2, unit: 'days' });
  assert.deepEqual(metricsList({ sent: 4, replied: 2, skippedByAi: 1, optedOut: 0, retried: 3 }).map((m) => m.value), [4, 2, 1, 0, 3]);
});

// ── Pestaña del agente ──

test('Solo/Starter: candado, explicación y botón a Plan y facturación', async () => {
  const html = await tab({ data: { config: CONFIG, planAllows: false, globalEnabled: true } });
  assert.ok(html.includes('lucide-lock'));
  assert.ok(html.includes(esc(p.lockedText)));
  assert.ok(html.includes('href="/dashboard/billing"'));
  assert.ok(!html.includes(esc(p.toggle)), 'sin controles');
  const htmlEs = await tab({ data: { config: CONFIG, planAllows: false, globalEnabled: true } }, false, 'es');
  assert.ok(htmlEs.includes(esc('El agente retoma por su cuenta las conversaciones que quedaron sin respuesta. Disponible en Pro y Enterprise.')));
});

test('miembros: aviso, sin configuración', async () => {
  const html = await tab(undefined, true);
  assert.ok(html.includes(esc(p.membersOnly)));
});

test('Pro: interruptor, objetivo con sugerir, cadencia de 3 intentos, horario y zona; aviso de global apagado', async () => {
  const on = await tab({ data: { config: CONFIG, planAllows: true, globalEnabled: true, timezone: 'America/Bogota', whatsappConnected: false } });
  assert.ok(on.includes(esc(p.toggle)));
  assert.ok(on.includes('role="switch"') && on.includes('aria-checked="true"'));
  assert.ok(on.includes(esc(p.suggest)));
  for (const o of Object.values(p.objectives)) assert.ok(on.includes(esc(o)), o);
  assert.ok(on.includes('45 minutes after the agent'));
  assert.ok(on.includes('20 hours after the customer'));
  assert.ok(on.includes('2 days after the customer'));
  assert.ok(on.includes('value="20:00"') && on.includes('value="08:00"'));
  assert.ok(on.includes('America/Bogota'));
  assert.ok(!on.includes(esc(p.globalOff)));
  // sin WhatsApp: el tercer intento no aplica
  assert.ok(on.includes(esc(p.templateNoWhatsApp)));

  const off = await tab({ data: { config: CONFIG, planAllows: true, globalEnabled: false, whatsappConnected: false } });
  assert.ok(off.includes(esc(p.globalOff)));
  assert.ok(es.agentEditor.proactive.globalOff === 'El seguimiento proactivo está en pausa en GenSmart. Tu configuración se guarda.');
});

test('plantilla del tercer intento: selector con las aprobadas, "Crear la sugerida" sin ninguna, avisos de pago y Marketing', async () => {
  const base = { config: CONFIG, planAllows: true, globalEnabled: true, whatsappConnected: true };
  const none = await tab({ data: base, templates: { templates: [tpl({ status: 'PENDING' })], paymentWarning: null } });
  assert.ok(none.includes(esc(p.createSuggested)));
  const list = await tab({
    data: { ...base, config: { ...CONFIG, template_id: 't1' } },
    templates: { templates: [tpl({ category: 'MARKETING' }), tpl({ id: 't2', name: 'otra', title: null, status: 'REJECTED' })], paymentWarning: 'missing' },
  });
  assert.ok(list.includes('Retomar la conversación (es)'));
  assert.ok(!list.includes('otra (es)'), 'la rechazada no se ofrece');
  assert.ok(list.includes(esc(p.templateMarketing)));
  assert.ok(list.includes(esc(p.paymentMissing)));
});

test('simulador y métricas', async () => {
  const html = await tab({
    data: { config: CONFIG, planAllows: true, globalEnabled: true, whatsappConnected: false },
    conversations: [{ id: 'c1', channel: 'whatsapp', status: 'active', contactName: 'Laura', lastMessageAt: null }],
    metrics: { sent: 7, replied: 3, skippedByAi: 2, optedOut: 1, goalReached: 1, requestedOutside: 1, withData: 1 },
  });
  assert.ok(html.includes(esc(p.simTitle)));
  assert.ok(html.includes('Laura · whatsapp'));
  assert.ok(html.includes(esc(p.simRun)));
  for (const label of Object.values(p.metrics)) assert.ok(html.includes(esc(label)), label);
  assert.ok(html.includes('>7<') && html.includes('>3<'));
});

// ── Bandeja ──

test('línea de seguimiento programado con "Cancelar seguimiento" (solo quien puede tomar el control)', async () => {
  const Notice = (await import('./Inbox/ProactiveFollowupNotice')).default;
  const can = wrap(<Notice conversationId="c1" scheduledFor="2026-12-22T15:00:00Z" attempt={2} canCancel onCancelled={noop} onFailed={noop} />);
  assert.ok(can.includes('Follow-up scheduled for'));
  assert.ok(can.includes('(attempt 2 of 3)'));
  assert.ok(can.includes(esc(en.inbox.proactive.cancel)));
  const cannot = wrap(<Notice conversationId="c1" scheduledFor="2026-12-22T15:00:00Z" attempt={1} canCancel={false} onCancelled={noop} onFailed={noop} />);
  assert.ok(!cannot.includes(esc(en.inbox.proactive.cancel)));
  const esHtml = wrap(<Notice conversationId="c1" scheduledFor="2026-12-22T15:00:00Z" attempt={3} canCancel onCancelled={noop} onFailed={noop} />, 'es');
  assert.ok(esHtml.includes('Seguimiento programado para') && esHtml.includes('(intento 3 de 3)'));
});

test('burbuja: marca "Seguimiento automático" en los mensajes del seguimiento', async () => {
  const ThreadBubble = (await import('./Inbox/ThreadBubble')).default;
  const m = (metadata: ThreadMessage['metadata']): ThreadMessage => ({ id: 'm1', role: 'assistant', content: 'Hola, ¿seguimos?', metadata, createdAt: '2026-12-21T15:04:00Z' });
  const pro = m({ proactive: { attempt: 1, followupId: 'f1' } });
  assert.ok(isProactiveMessage(pro.metadata));
  const html = wrap(<ThreadBubble message={pro} authorName={null} continued={false} onRetry={noop} onDiscard={noop} channel="whatsapp" />);
  assert.ok(html.includes(esc(en.inbox.proactive.bubbleTag)));
  assert.ok(html.includes('lucide-rotate-ccw'));
  const normal = wrap(<ThreadBubble message={m({})} authorName={null} continued={false} onRetry={noop} onDiscard={noop} channel="whatsapp" />);
  assert.ok(!normal.includes(esc(en.inbox.proactive.bubbleTag)));
  // con plantilla: las dos marcas
  const both = wrap(
    <ThreadBubble
      message={m({ proactive: { attempt: 3, followupId: 'f1' }, template: { id: 't', name: 'retomar_conversacion', language: 'es', category: 'UTILITY', params: {} } })}
      authorName={null}
      continued={false}
      onRetry={noop}
      onDiscard={noop}
      channel="whatsapp"
    />
  );
  assert.ok(both.includes(esc(en.inbox.proactive.bubbleTag)) && both.includes('lucide-layout-template'));
});

// ── Textos ──

function keys(o: unknown, prefix = ''): string[] {
  if (!o || typeof o !== 'object') return [prefix];
  return Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => keys(v, prefix ? `${prefix}.${k}` : k));
}

test('textos ES y EN juntos, sin voseo', () => {
  const blocks: Array<[unknown, unknown]> = [
    [es.agentEditor.proactive, en.agentEditor.proactive],
    [es.inbox.proactive, en.inbox.proactive],
    [es.admin.settings.categories, en.admin.settings.categories],
  ];
  for (const [a, b] of blocks) assert.deepEqual(keys(a).sort(), keys(b).sort());
  for (const k of ['proactiveLabel', 'proactiveHelp', 'proactiveOffTitle', 'proactiveOffText', 'proactiveOffConfirm'] as const) {
    assert.ok(es.admin.settings[k] && en.admin.settings[k], k);
  }
  assert.equal(es.admin.settings.proactiveLabel, 'Seguimiento proactivo (global)');
  assert.equal(es.admin.settings.proactiveHelp, 'Apagado: ningún agente envía seguimientos, aunque lo tenga activado.');
  assert.equal(es.agentEditor.tabs.proactive, 'Seguimiento proactivo');
  const allEs = JSON.stringify([es.agentEditor.proactive, es.inbox.proactive, es.admin.settings]);
  assert.equal(/\b(querés|podés|tenés|elegí|guardá|probá|mirá|vos)\b/i.test(allEs), false);
});

// ── web-99b: tiempos personalizados y presets de Admin ──

const H = 60;
const custom = (a1: number, a2: number | null, a3: number | null) => ({
  attempt1: { afterAgentReplyMin: a1 },
  attempt2: a2 === null ? null : { afterCustomerMin: a2 },
  attempt3: a3 === null ? null : { afterCustomerMin: a3 },
});

test('99b: unidades por intento y conversión', async () => {
  const f = await import('./AgentEditor/proactiveFormat');
  assert.deepEqual(f.minutesToUnit(30, 1), { value: 30, unit: 'minutes' });
  assert.deepEqual(f.minutesToUnit(120, 1), { value: 2, unit: 'hours' });
  assert.deepEqual(f.minutesToUnit(20 * H, 2), { value: 20, unit: 'hours' });
  assert.deepEqual(f.minutesToUnit(3 * 24 * H, 3), { value: 3, unit: 'days' });
  assert.deepEqual(f.minutesToUnit(30 * H, 3), { value: 30, unit: 'hours' });
  assert.equal(f.unitToMinutes('1,5', 'hours'), 90);
  assert.ok(Number.isNaN(f.unitToMinutes('', 'hours')));
  assert.ok(Number.isNaN(f.unitToMinutes('abc', 'minutes')));
  assert.equal(f.formatClock('20:00', 'en'), '8:00 PM');
});

test('99b: selector Recomendados/Personalizados, resumen en lenguaje claro y valores de Admin', async () => {
  const presets = { scheduling: custom(30, 20 * H, 3 * 24 * H), sales: custom(60, 10 * H, null), dropshipping: custom(25, 18 * H, 2 * 24 * H), leads: custom(240, 22 * H, 5 * 24 * H), other: custom(120, 22 * H, 3 * 24 * H) };
  const html = await tab({ data: { config: CONFIG, planAllows: true, globalEnabled: true, whatsappConnected: true, presets } });
  assert.ok(html.includes('Recommended for Sales'));
  assert.ok(html.includes(esc(p.mode.custom)));
  // la tabla usa los valores de Admin (60 min = 1 h; el 3 desactivado)
  assert.ok(html.includes('1 hour after the agent'));
  assert.ok(html.includes('10 hours after the customer'));
  assert.ok(html.includes(esc(p.attemptOff)));
  assert.ok(html.includes('If the customer doesn’t reply: first message after 1 h and second after 10 h. Never between 8:00 PM and 8:00 AM.'), html.match(/If the customer[^<]*/)?.[0]);

  const es1 = await tab(
    { data: { config: { ...CONFIG, objective: 'scheduling', preset: 'scheduling', cadence_mode: 'custom', custom_cadence: custom(30, 20 * H, 3 * 24 * H) }, planAllows: true, globalEnabled: true, whatsappConnected: true } },
    false,
    'es'
  );
  assert.match(es1, /Si el cliente no responde: primer mensaje a los 30 min, segundo a las 20 h y una plantilla a los 3 días\. Nunca entre 8:00\Wp\.\Wm\. y 8:00\Wa\.\Wm\./);
});

test('99b: personalizados con errores en vivo, límites explicados, Guardar desactivado, Instagram/Messenger sin intento 3', async () => {
  const html = await tab({
    data: { config: { ...CONFIG, cadence_mode: 'custom', custom_cadence: custom(5, 30 * H, 3 * 24 * H) }, planAllows: true, globalEnabled: true, whatsappConnected: true },
  });
  assert.ok(html.includes(esc(p.cadenceErrors.attempt1_min)));
  assert.ok(html.includes(esc(p.cadenceErrors.attempt2_max)));
  assert.ok(html.includes('aria-invalid="true"'));
  for (const k of ['limit1', 'limit2', 'limit3', 'noThirdOnMeta'] as const) assert.ok(html.includes(esc(p.custom[k])), k);
  const saveBtn = html.match(/<button[^>]*>(?:(?!<\/button>).)*Save(?:(?!<\/button>).)*<\/button>/)?.[0] ?? '';
  assert.ok(saveBtn.includes('disabled'), saveBtn);
  assert.equal(
    es.agentEditor.proactive.cadenceErrors.attempt2_max,
    'El segundo intento debe ser antes de 23 horas desde el último mensaje del cliente: después, Meta solo permite plantillas.'
  );
  // sin errores: sin mensajes de error
  const ok = await tab({
    data: { config: { ...CONFIG, cadence_mode: 'custom', custom_cadence: custom(30, 20 * H, null) }, planAllows: true, globalEnabled: true, whatsappConnected: true },
  });
  assert.ok(!ok.includes('role="alert"'));
  // Solo/Starter: sin controles
  const locked = await tab({ data: { config: { ...CONFIG, cadence_mode: 'custom', custom_cadence: custom(30, 20 * H, null) }, planAllows: false, globalEnabled: true } });
  assert.ok(!locked.includes(esc(p.mode.custom)));
});

test('99b: Admin, tiempos por objetivo con el mismo editor', async () => {
  const CadenceEditor = (await import('./AgentEditor/CadenceEditor')).default;
  const html = wrap(<CadenceEditor compact value={custom(30, 23 * H + 30, null)} onChange={noop} idPrefix="preset-sales" />);
  assert.ok(html.includes(esc(p.cadenceErrors.attempt2_max)));
  assert.ok(!html.includes(esc(p.custom.limit1)), 'compacto: sin la explicación');
  for (const k of ['presetsLabel', 'presetsHelp', 'presetsSave', 'presetsRestore', 'presetsInvalid'] as const) {
    assert.ok(en.admin.settings[k] && es.admin.settings[k], k);
  }
  assert.equal(es.admin.settings.presetsRestore, 'Restaurar valores por defecto');
});

// ── web-99e: el resumen no duplica el punto después de "a. m." / "p. m." ──

test('99e: resumen sin "a. m.." (es) ni "AM.." (en)', async () => {
  const f = await import('./AgentEditor/proactiveFormat');
  assert.equal(f.noDoubleDot('Nunca entre 8:00 p. m. y 8:00 a. m..'), 'Nunca entre 8:00 p. m. y 8:00 a. m.');
  assert.equal(f.noDoubleDot('Never between 8:00 PM and 8:00 AM.'), 'Never between 8:00 PM and 8:00 AM.');
  const es1 = await tab(
    { data: { config: { ...CONFIG, cadence_mode: 'custom', custom_cadence: custom(30, 20 * H, 3 * 24 * H) }, planAllows: true, globalEnabled: true, whatsappConnected: true } },
    false,
    'es'
  );
  const line = es1.match(/Si el cliente no responde:[^<]*/)?.[0] ?? '';
  assert.match(line, /y 8:00\Wa\.\Wm\.$/, line);
  assert.ok(!line.endsWith('..'), line);
  const enHtml = await tab({ data: { config: CONFIG, planAllows: true, globalEnabled: true, whatsappConnected: true } });
  assert.ok(!(enHtml.match(/If the customer[^<]*/)?.[0] ?? '').endsWith('..'));
});

test('99e: el simulador muestra el mensaje bloqueado, el motivo y la segunda redacción', async () => {
  const base = { config: CONFIG, planAllows: true, globalEnabled: true, whatsappConnected: false };
  const ProactiveTab = (await import('./AgentEditor/ProactiveTab')).default;
  void ProactiveTab;
  const f = await import('./AgentEditor/proactiveFormat');
  assert.equal(f.metricsList({ sent: 1, replied: 0, skippedByAi: 0, optedOut: 0 }).at(-1)?.key, 'retried');
  for (const k of ['simBlocked', 'simBlockedWhy', 'simSecondBlocked'] as const) assert.ok(en.agentEditor.proactive[k] && es.agentEditor.proactive[k], k);
  assert.equal(es.agentEditor.proactive.metrics.retried, 'Reescritos para no repetir');
  // las métricas incluyen los reescritos
  const html = await tab({ data: base, metrics: { sent: 2, replied: 1, skippedByAi: 0, optedOut: 0, retried: 4 } });
  assert.ok(html.includes(esc(p.metrics.retried)) && html.includes('>4<'));
  const sim = (over: Record<string, unknown>) => ({
    attempt: 2, cycle: 1, scheduledFor: null, step: 'decided', switchesOff: [], rule: null, kind: 'text' as const, template: null,
    decision: { should_send: true, message: '¿Qué te impide decidir?', reason: 'retry: otro ángulo', stage: 'booking', opted_out: false, customer_said_when: null },
    retry: { blockedMessage: '¿Jueves 10 o viernes 4?', blockedReason: 'it repeats the same time slots already offered: jueves 10:00 a. m. / viernes 4:00 p. m.' },
    ...over,
  });
  const ok = await tab({ data: base, conversations: [{ id: 'c1', channel: 'web', status: 'active', contactName: 'Laura', lastMessageAt: null }], simulation: sim({}) }, false, 'es');
  assert.ok(ok.includes(esc(es.agentEditor.proactive.simBlocked)) && ok.includes('¿Jueves 10 o viernes 4?'));
  assert.ok(ok.includes('jueves 10:00 a. m. / viernes 4:00 p. m.'));
  assert.ok(ok.includes('¿Qué te impide decidir?') && ok.includes('retry: otro ángulo'), 'la segunda redacción, la que se enviaría');
  const twice = await tab(
    { data: base, simulation: sim({ step: 'too_similar', rule: 'too_similar', retry: { blockedMessage: 'Uno', blockedReason: 'r', secondMessage: 'Dos' } }) },
    false,
    'es'
  );
  assert.ok(twice.includes(esc(es.agentEditor.proactive.simSecondBlocked)) && twice.includes('>Dos<'));
  assert.ok(twice.includes(esc(es.agentEditor.proactive.rules.too_similar)));
});
