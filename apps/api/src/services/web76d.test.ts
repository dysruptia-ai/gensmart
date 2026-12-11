/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
// web-76d: herramientas + system estable idénticos entre conversaciones del mismo agente; lo que cambia
// entre conversaciones (variables de contacto, anuncio) va en un bloque aparte, sin marca de caché.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONTACT_VALUE_UNAVAILABLE, CONTACT_VALUES_HEADING, PREVIEW_CONTACT_PHONE } from '@gensmart/shared';
import { buildSystemParts, joinSystemParts } from './prompt-assembly.service';
import { buildAnthropicSystem } from './llm.service';
import { PLATFORM_RULES } from './platform-rules.service';

const PROMPT =
  'Eres el asistente de El Baulito. Cupón: NOMBRE-{{contacto.telefono_ultimos4}}. Teléfono: {{contact.phone}}.';
const CAPTURE = '## Variables\n- nombre';
const SCHEDULING = "Today's date is 2026-12-11 (Friday).";
const AD_A = 'Contexto del anuncio (Click-to-WhatsApp Ad)\n\nTítulo: Botas';
const AD_B = 'Contexto del anuncio (Click-to-WhatsApp Ad)\n\nTítulo: Bolsos';
const PHONE_A = '573001112233';
const PHONE_B = '573009998877';

const convA = () => buildSystemParts({ stableBlocks: [PROMPT, CAPTURE, SCHEDULING], contactPhone: PHONE_A, conversationBlocks: [AD_A] });
const convB = () => buildSystemParts({ stableBlocks: [PROMPT, CAPTURE, SCHEDULING], contactPhone: PHONE_B, conversationBlocks: [AD_B] });

test('dos conversaciones: system estable idéntico byte a byte, bloques por conversación distintos', () => {
  const a = convA();
  const b = convB();
  assert.ok(Buffer.from(a.system).equals(Buffer.from(b.system)));
  assert.notEqual(a.conversationSystem, b.conversationSystem);
  assert.ok(a.system.endsWith(PLATFORM_RULES));
  // las variables quedan escritas tal cual en el estable
  assert.ok(a.system.includes('{{contacto.telefono_ultimos4}}') && a.system.includes('{{contact.phone}}'));
  // el bloque por conversación: valores con el nombre que usó el prompt, y el anuncio
  assert.ok(a.conversationSystem!.startsWith(CONTACT_VALUES_HEADING));
  assert.ok(a.conversationSystem!.includes('- {{contacto.telefono_ultimos4}} = 2233'));
  assert.ok(a.conversationSystem!.includes(`- {{contact.phone}} = ${PHONE_A}`));
  assert.ok(a.conversationSystem!.includes(AD_A) && !a.conversationSystem!.includes(AD_B));
});

test('el system estable no lleva el teléfono ni los últimos 4 de ninguna conversación, ni el anuncio', () => {
  for (const s of [convA().system, convB().system]) {
    for (const v of [PHONE_A, PHONE_B, PHONE_A.slice(-4), PHONE_B.slice(-4), AD_A, AD_B]) assert.ok(!s.includes(v), v);
  }
});

test('sin variables de contacto ni anuncio no hay bloque por conversación (ni bloque vacío a Anthropic)', () => {
  const p = buildSystemParts({ stableBlocks: ['Eres un asistente.'], contactPhone: PHONE_A, conversationBlocks: [null, ''] });
  assert.equal(p.conversationSystem, undefined);
  const sys = buildAnthropicSystem({ system: p.system, cacheSystem: true, conversationSystem: p.conversationSystem });
  assert.ok(Array.isArray(sys) && sys.length === 1);
});

test('canales sin WhatsApp: "no disponible"; vista previa: número de ejemplo', () => {
  const web = buildSystemParts({ stableBlocks: [PROMPT], contactPhone: null });
  assert.ok(web.conversationSystem!.includes(`- {{contacto.telefono_ultimos4}} = ${CONTACT_VALUE_UNAVAILABLE}`));
  const preview = buildSystemParts({ stableBlocks: [PROMPT], contactPhone: PREVIEW_CONTACT_PHONE });
  assert.ok(preview.conversationSystem!.includes(`= ${PREVIEW_CONTACT_PHONE.slice(-4)}`));
});

test('Anthropic: estable con marca de 1 h y bloque por conversación aparte sin marca; otros: concatenado', () => {
  const a = convA();
  const sys = buildAnthropicSystem({ system: a.system, cacheSystem: true, conversationSystem: a.conversationSystem });
  assert.ok(Array.isArray(sys));
  assert.equal(sys.length, 2);
  assert.deepEqual(sys[0], { type: 'text', text: a.system, cache_control: { type: 'ephemeral', ttl: '1h' } });
  assert.deepEqual(sys[1], { type: 'text', text: a.conversationSystem });
  // sin caché (o proveedores OpenAI-compatibles): un solo texto, estable + "\n\n" + por conversación
  assert.equal(buildAnthropicSystem({ system: a.system, conversationSystem: a.conversationSystem }), `${a.system}\n\n${a.conversationSystem}`);
  assert.equal(joinSystemParts(a.system, a.conversationSystem), `${a.system}\n\n${a.conversationSystem}`);
  assert.equal(joinSystemParts(a.system, undefined), a.system);
});

test('worker y vista previa: herramientas sin teléfono ni anuncio; el anuncio va por conversación', () => {
  for (const file of ['../workers/message.worker.ts', '../routes/agents.ts']) {
    const src = readFileSync(join(__dirname, file), 'utf8');
    // ninguna definición de herramienta usa el teléfono o el anuncio
    for (const m of src.matchAll(/llmTools\.push\(([\s\S]*?)\);/g)) {
      assert.ok(!/contactPhone|PREVIEW_CONTACT_PHONE|wa_from|referral/i.test(m[1]!), `${file}: ${m[1]!.slice(0, 60)}`);
    }
    assert.ok(!/stableBlocks\.push\((referralContext|previewReferralContext)\)/.test(src), file);
    assert.match(src, /fitMessagesToBudget\(joinSystemParts\(fullSystemPrompt, conversationSystem\)/, file);
  }
});
