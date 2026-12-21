import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  webConfigOf,
  capturedInTest,
  firstModelFor,
  formFromAgent,
  formSignature,
  formatDecimal,
  handoffErrors,
  handoffToForm,
  hasHandoffErrors,
  injectionPreview,
  ALL_MODELS,
  allowedModels,
  editorModel,
  RECOMMENDED_MODEL,
  mergeVariables,
  moveItem,
  readTab,
  savePayload,
  savedIsPublished,
  statusInfo,
  visibleTabs,
  type EditorAgent,
} from './editorFormat';

const agent: EditorAgent = {
  id: 'a',
  name: 'Ventas',
  systemPrompt: 'Hola',
  llmProvider: 'openai',
  llmModel: 'gpt-4o-mini',
  temperature: 0.4,
  maxTokens: 4000,
  contextWindowMessages: 40,
  status: 'active',
  channels: ['web'],
  messageBufferSeconds: 6,
  variables: [],
};

test('readTab: valores de hoy y desconocidos', () => {
  assert.equal(readTab('channels'), 'channels');
  assert.equal(readTab('tools'), 'tools');
  assert.equal(readTab('data'), 'variables');
  assert.equal(readTab('otra'), 'prompt');
  assert.equal(readTab(null), 'prompt');
});

test('visibleTabs: Configuración siempre, Precios solo con Mastershop', () => {
  assert.deepEqual(visibleTabs({ hasPricing: false }), ['prompt', 'configuration', 'variables', 'tools', 'settings', 'channels', 'proactive', 'versions']);
  assert.deepEqual(visibleTabs({ hasPricing: true }), [
    'prompt', 'configuration', 'variables', 'tools', 'settings', 'channels', 'proactive', 'pricing', 'versions',
  ]);
});

test('statusInfo: publicado, pausado y borrador con la última versión', () => {
  const versions = [{ version: 6 }, { version: 7 }, { version: 5 }];
  assert.deepEqual(statusInfo({ status: 'active' }, versions), { state: 'published', version: 7 });
  assert.deepEqual(statusInfo({ status: 'active', inboxPausedAt: '2026-01-01' }, versions), { state: 'paused', version: 7 });
  assert.deepEqual(statusInfo({ status: 'draft' }, []), { state: 'draft', version: null });
});

test('savedIsPublished: compara lo guardado con la última publicación', () => {
  assert.equal(savedIsPublished('2026-12-01T10:00:00Z', null), false);
  assert.equal(savedIsPublished('2026-12-01T10:00:00.500Z', '2026-12-01T10:00:00Z'), true);
  assert.equal(savedIsPublished('2026-12-01T10:05:00Z', '2026-12-01T10:00:00Z'), false);
});

test('web-80: el selector muestra solo los modelos permitidos, los mismos en todos los planes, con Haiku 5.5 recomendado', () => {
  const values = ALL_MODELS.map((m) => m.value);
  assert.deepEqual([...values].sort(), ['claude-haiku-5-5', 'deepseek/deepseek-v3.2', 'gpt-4o-mini', 'z-ai/glm-4.6']);
  for (const plan of ['solo', 'starter', 'pro', 'enterprise'] as const) {
    assert.deepEqual([...allowedModels(plan)].sort(), [...values].sort(), plan);
  }
  assert.equal(RECOMMENDED_MODEL, 'claude-haiku-5-5');
  assert.equal(values[0], 'claude-haiku-5-5');
});

test('web-80: un modelo retirado se muestra (y se guarda) como Haiku 5.5', () => {
  for (const [p, m] of [['anthropic', 'claude-sonnet-5'], ['anthropic', 'claude-haiku-4-5-20251001'], ['openai', 'gpt-4o'], ['anthropic', 'claude-sonnet-4-20250514']]) {
    assert.deepEqual(editorModel(p!, m!), { llmProvider: 'anthropic', llmModel: 'claude-haiku-5-5' });
  }
  assert.deepEqual(editorModel('openai', 'gpt-4o-mini'), { llmProvider: 'openai', llmModel: 'gpt-4o-mini' });
  const f = formFromAgent({ ...agent, llmProvider: 'anthropic', llmModel: 'claude-sonnet-5' }, 'pro');
  assert.equal(f.llmProvider, 'anthropic');
  assert.equal(f.llmModel, 'claude-haiku-5-5');
});

test('firstModelFor: el modelo al cambiar de proveedor', () => {
  // web-76b: Haiku 5.5 está en todos los planes, así que es el primero de Anthropic que Solo puede usar
  assert.equal(firstModelFor('anthropic', 'solo'), 'claude-haiku-5-5');
  // web-76c: al elegir Anthropic se propone Haiku 5.5 en todos los planes; los otros proveedores, igual
  for (const plan of ['solo', 'starter', 'pro', 'enterprise'] as const) {
    assert.equal(firstModelFor('anthropic', plan), 'claude-haiku-5-5', plan);
  }
  assert.equal(firstModelFor('openai', 'pro'), 'gpt-4o-mini');
  assert.equal(firstModelFor('openrouter', 'solo'), 'z-ai/glm-4.6');
});

test('formatDecimal: coma en español', () => {
  assert.equal(formatDecimal(0.4, 'es'), '0,4');
  assert.equal(formatDecimal(0.4, 'en'), '0.4');
});

test('formFromAgent recorta a los límites del plan', () => {
  const f = formFromAgent(agent, 'starter');
  assert.equal(f.maxTokens, 1024);
  assert.equal(f.contextWindow, 15);
  assert.equal(formSignature(f), formSignature(formFromAgent(agent, 'starter')));
});

test('savePayload: el traspaso solo si cambió', () => {
  const f = formFromAgent(agent, 'pro');
  assert.equal('handoffConfig' in savePayload(f, ['web'], 'pro', false), false);
  const p = savePayload(f, ['web'], 'pro', true);
  assert.equal(p.handoffConfig?.enabled, false);
  assert.equal(p.maxTokens, 2048);
});

test('mergeVariables no duplica por nombre', () => {
  const merged = mergeVariables(
    [{ name: 'nombre', type: 'string', required: false, description: 'a' }],
    [
      { name: 'nombre', type: 'string', required: true, description: 'b' },
      { name: 'barrio', type: 'string', required: false, description: '' },
    ]
  );
  assert.deepEqual(merged.map((v) => [v.name, v.required, v.description]), [['nombre', true, 'b'], ['barrio', false, '']]);
});

test('moveItem y la vista previa de lo inyectado', () => {
  assert.deepEqual(moveItem(['a', 'b', 'c'], 0, 1), ['b', 'a', 'c']);
  assert.deepEqual(moveItem(['a', 'b'], 1, 2), ['a', 'b']);
  assert.equal(injectionPreview([]), '');
  assert.match(injectionPreview([{ name: 'ocasion', type: 'enum', options: ['boda', 'otra'], required: true, description: 'Para qué' }]), /ocasion \(enum: boda\/otra, REQUIRED\): Para qué/);
});

test('handoffErrors: mismas reglas que el servidor', () => {
  const form = handoffToForm({ enabled: true, buttonText: '', cooldownMinutes: 0, labelTtlHours: 24, contacts: [] });
  const e = handoffErrors(form, 20);
  assert.equal(e.needContact, 'needContact');
  assert.equal(e.buttonText, 'buttonText');
  assert.equal(e.cooldown, 'cooldownRange');
  assert.ok(hasHandoffErrors(e));
  const ok = handoffToForm({
    enabled: true,
    buttonText: 'Hablar',
    cooldownMinutes: 10,
    labelTtlHours: 24,
    contacts: [{ id: '1', name: 'Ana', phone: '+57 300 555 1020', calendarIds: [] }],
  });
  assert.equal(hasHandoffErrors(handoffErrors(ok, 20)), false);
});

test('capturedInTest: el último valor de cada dato', () => {
  assert.deepEqual(
    capturedInTest([{ metadata: { capturedVariables: { a: '1' } } }, {}, { metadata: { capturedVariables: { a: '2', b: 'x' } } }]),
    [['a', '2'], ['b', 'x']]
  );
});

test('webConfigOf: «Funciona con GenSmart» encendido salvo que se haya apagado', () => {
  assert.equal(webConfigOf(null).show_powered_by, true);
  assert.equal(webConfigOf({ primary_color: '#000' }).show_powered_by, true);
  assert.equal(webConfigOf({ show_powered_by: false }).show_powered_by, false);
});

// ── web-70: enlace y contacto del aviso de IA ────────────────────────────────
import { isValidPrivacyUrl } from './editorFormat';

test('webConfigOf conserva privacy_url y privacy_contact', () => {
  const w = webConfigOf({ privacy_url: 'https://acme.co/p', privacy_contact: 'hola@acme.co' });
  assert.equal(w.privacy_url, 'https://acme.co/p');
  assert.equal(w.privacy_contact, 'hola@acme.co');
  assert.equal(webConfigOf(null).privacy_url, '');
  assert.equal(webConfigOf(null).privacy_contact, '');
});

test('abrir y guardar un agente no borra los campos del aviso', () => {
  const a: EditorAgent = { ...agent, webConfig: { show_powered_by: false, privacy_url: 'https://acme.co/p', privacy_contact: '+57 300' } };
  const body = savePayload(formFromAgent(a, 'pro'), ['web'], 'pro', false);
  assert.equal(body.webConfig.privacy_url, 'https://acme.co/p');
  assert.equal(body.webConfig.privacy_contact, '+57 300');
});

test('isValidPrivacyUrl: vacío o http(s) de hasta 500', () => {
  assert.equal(isValidPrivacyUrl(''), true);
  assert.equal(isValidPrivacyUrl('https://acme.co/p'), true);
  assert.equal(isValidPrivacyUrl('http://acme.co'), true);
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'acme.co', 'ftp://a.co', `https://a.co/${'x'.repeat(500)}`]) {
    assert.equal(isValidPrivacyUrl(bad), false, bad);
  }
});
