import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  composeFaq,
  composePrompt,
  incompleteFaq,
  parseFaq,
  parsePrompt,
  readSections,
  rewritePrompt,
  scratchBase,
  TONE_LINES,
} from './wizardPrompt';
import { allowedStep, joinRules, otherLanguageTemplates, promptLanguageFor, ruleGroup, splitRules, stepsFor, storeProviderOf, visibleTemplates, genericNameKey } from './wizardFormat';

const BASE = 'Eres el asistente de la tienda.';

test('composePrompt: base, objetivo, tono y reglas en español', () => {
  const p = composePrompt(BASE, 'es', { goal: 'Vender más.', tone: 'friendly', rules: ['Pide descuentos por volumen'] });
  assert.ok(p.startsWith(`${BASE}\n\n<!-- gensmart:wizard `));
  assert.ok(p.includes('## Objetivo\nVender más.'));
  assert.ok(p.includes(`## Tono\n${TONE_LINES.es.friendly}`));
  assert.ok(p.includes('## Cuándo pedir ayuda a una persona\n- Pide descuentos por volumen\n- Cuando el cliente pide hablar con una persona.'));
  assert.ok(p.endsWith('<!-- /gensmart:wizard -->'));
});

test('composePrompt: sin objetivo ni traspaso no escribe esas secciones; en inglés', () => {
  const p = composePrompt(BASE, 'en', { goal: '  ', tone: 'formal', rules: null });
  assert.ok(!p.includes('## Goal'));
  assert.ok(p.includes(`## Tone\n${TONE_LINES.en.formal}`));
  assert.ok(!p.includes('## When to ask'));
});

test('composePrompt: con traspaso y sin reglas queda la regla fija', () => {
  const p = composePrompt(BASE, 'es', { goal: '', tone: 'direct', rules: [] });
  assert.ok(p.includes('## Cuándo pedir ayuda a una persona\n- Cuando el cliente pide hablar con una persona.'));
});

test('rewritePrompt: reemplaza el bloque y conserva la base', () => {
  const p1 = composePrompt(BASE, 'es', { goal: 'A', tone: 'friendly', rules: null });
  const p2 = rewritePrompt(p1, 'es', { goal: 'B', tone: 'formal', rules: ['X'] });
  assert.ok(p2);
  assert.ok(p2.startsWith(BASE));
  assert.ok(p2.includes('## Objetivo\nB'));
  assert.ok(!p2.includes('## Objetivo\nA'));
  assert.equal(p2.match(/gensmart:wizard [0-9a-f]{8}/g)?.length, 1);
  assert.equal(parsePrompt(p2).owned, true);
});

test('rewritePrompt: si se editó a mano (base o bloque) no lo pisa', () => {
  const p1 = composePrompt(BASE, 'es', { goal: 'A', tone: 'friendly', rules: null });
  assert.equal(rewritePrompt(p1.replace(BASE, 'Otra base'), 'es', { goal: 'B', tone: 'friendly', rules: null }), null);
  assert.equal(rewritePrompt(p1.replace('## Objetivo\nA', '## Objetivo\nA editado'), 'es', { goal: 'B', tone: 'friendly', rules: null }), null);
  assert.equal(rewritePrompt(`${p1}\nmás texto`, 'es', { goal: 'B', tone: 'friendly', rules: null }), null);
});

test('rewritePrompt: un prompt sin bloque (agente de antes) no se toca', () => {
  assert.equal(rewritePrompt('You are a helpful assistant.', 'es', { goal: 'B', tone: 'friendly', rules: null }), null);
  assert.deepEqual(parsePrompt('Hola'), { base: 'Hola', owned: false, hasBlock: false });
});

test('readSections: devuelve objetivo, tono, reglas e idioma', () => {
  const p = composePrompt(BASE, 'es', { goal: 'Vender\nmás', tone: 'enthusiastic', rules: ['Uno', 'Dos'] });
  assert.deepEqual(readSections(p), { rules: ['Uno', 'Dos'], lang: 'es', goal: 'Vender\nmás', tone: 'enthusiastic' });
  const en = composePrompt(BASE, 'en', { goal: '', tone: 'direct', rules: null });
  assert.deepEqual(readSections(en), { rules: null, lang: 'en', tone: 'direct' });
  assert.deepEqual(readSections('sin bloque'), {});
});

test('composePrompt: las reglas con saltos de línea quedan en una línea', () => {
  const p = composePrompt('', 'es', { goal: '', tone: 'friendly', rules: ['a\nb'] });
  assert.ok(p.includes('- a b\n'));
  assert.ok(p.startsWith('<!-- gensmart:wizard '));
});

test('scratchBase: en el idioma de la interfaz, con el nombre', () => {
  assert.ok(scratchBase('es', 'Ana').startsWith('Eres Ana,'));
  assert.ok(scratchBase('en', '').startsWith('You are a virtual assistant,'));
});

test('composeFaq / parseFaq: ida y vuelta', () => {
  const pairs = [
    { question: '¿Horario?', answer: 'De 8 a 6.' },
    { question: '¿Envíos?\n', answer: 'Sí.\n## no es pregunta' },
    { question: '', answer: '' },
  ];
  const md = composeFaq(pairs);
  assert.equal(md, '## ¿Horario?\nDe 8 a 6.\n\n## ¿Envíos?\nSí.\nno es pregunta\n');
  assert.deepEqual(parseFaq(md), [
    { question: '¿Horario?', answer: 'De 8 a 6.' },
    { question: '¿Envíos?', answer: 'Sí.\nno es pregunta' },
  ]);
  assert.equal(composeFaq([]), '');
  assert.deepEqual(parseFaq('texto suelto\r\n## P\r\nR'), [{ question: 'P', answer: 'R' }]);
});

test('incompleteFaq: pares con una sola parte', () => {
  assert.deepEqual(incompleteFaq([{ question: 'a', answer: '' }, { question: '', answer: '' }, { question: 'b', answer: 'c' }, { question: '', answer: 'd' }]), [0, 3]);
});

// ── wizardFormat ─────────────────────────────────────────────────────────────

const tpl = (over: Partial<{ id: string; name: string; category: string; language: string; tools: unknown[] }>) => ({
  id: over.id ?? 'x',
  name: over.name ?? 'Customer Service Agent',
  description: null,
  category: over.category ?? 'customer-service',
  language: over.language ?? 'es',
  tools: over.tools ?? [],
});

test('storeProviderOf: lee la tienda de la herramienta mcp de la plantilla', () => {
  assert.equal(storeProviderOf(tpl({ tools: [{ type: 'mcp', name: 'Mastershop MCP' }] })), 'mastershop');
  assert.equal(storeProviderOf(tpl({ tools: [{ type: 'mcp', name: 'Dropi', description: 'x' }] })), 'dropi');
  assert.equal(storeProviderOf(tpl({ tools: [{ type: 'scheduling', name: 'Dropi' }] })), null);
  assert.equal(storeProviderOf(tpl({ tools: [{ type: 'mcp', name: 'Otro' }] })), null);
  assert.equal(storeProviderOf(null), null);
});

test('visibleTemplates: idioma pedido (web-71c: el de la interfaz) más tiendas; otro idioma sin tiendas', () => {
  const all = [
    tpl({ id: 'es1' }),
    tpl({ id: 'en1', language: 'en' }),
    tpl({ id: 'shop', language: 'es', tools: [{ type: 'mcp', name: 'Venndelo MCP' }] }),
  ];
  assert.deepEqual(visibleTemplates(all, 'en').map((t) => t.id), ['en1', 'shop']);
  assert.deepEqual(otherLanguageTemplates(all, 'en').map((t) => t.id), ['es1']);
  assert.deepEqual(visibleTemplates(all, 'es').map((t) => t.id), ['es1', 'shop']);
});

test('genericNameKey: solo las genéricas sembradas', () => {
  assert.equal(genericNameKey({ name: 'Lead Capture Agent', category: 'sales' }), 'sales');
  assert.equal(genericNameKey({ name: 'Sales Lead Qualifier', category: 'sales' }), null);
});

test('stepsFor / allowedStep', () => {
  assert.deepEqual(stepsFor(false), ['template', 'identity', 'knowledge', 'channels', 'rules', 'test']);
  assert.equal(stepsFor(true).length, 7);
  assert.equal(allowedStep('rules', { hasAgent: false, hasStore: false }), 'template');
  assert.equal(allowedStep('identity', { hasAgent: false, hasStore: false }), 'identity');
  assert.equal(allowedStep('store', { hasAgent: true, hasStore: false }), 'knowledge');
  assert.equal(allowedStep('store', { hasAgent: true, hasStore: true }), 'store');
});

test('ruleGroup, splitRules y joinRules', () => {
  assert.equal(ruleGroup('sales', false), 'sales');
  assert.equal(ruleGroup('dropshipping', true), 'store');
  assert.equal(ruleGroup('support', false), 'general');
  assert.equal(ruleGroup(null, false), 'general');
  const sug = ['A', 'B', 'C'];
  assert.deepEqual(splitRules(['B', 'Mía'], sug), { on: [false, true, false], custom: ['Mía'] });
  assert.deepEqual(joinRules(sug, [true, false, true], ['  x  ', '', 'A', 'y'.repeat(130)]), ['A', 'C', 'x', 'y'.repeat(120)]);
});

test('web-71c: objetivo, tono y reglas en el idioma de la plantilla, no en el de la interfaz', () => {
  assert.equal(promptLanguageFor({ language: 'en' }, 'es'), 'en');
  assert.equal(promptLanguageFor({ language: 'es' }, 'en'), 'es');
  assert.equal(promptLanguageFor(null, 'en'), 'en'); // desde cero: el de la interfaz
  assert.equal(promptLanguageFor({ language: 'pt' }, 'es'), 'es');
  // un bloque ya escrito conserva su idioma
  assert.equal(promptLanguageFor({ language: 'en' }, 'es', 'es'), 'es');
});
