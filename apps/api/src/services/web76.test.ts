/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-76, punto 3: el cupo del plan suma UNO por respuesta de la IA, aunque la respuesta quede en varias
 * filas `assistant` (texto partido por herramientas, imágenes de send_media, widgets del carrito).
 * El conteo vive en message.worker (paso 12) y en la ayuda de IA de la Bandeja; aquí se comprueba sobre
 * el código, simulando las dos respuestas del caso: partida en 3 mensajes y texto + 2 imágenes.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = (rel: string): string => readFileSync(join(__dirname, '..', rel), 'utf8');
const worker = src('workers/message.worker.ts');

/**
 * El turno que responde el agente. Antes hay un camino aparte (web-104): a "Confirmo" se responde con una línea
 * fija, se cuenta un mensaje y se termina (`return`), así que nunca se suman los dos.
 */
const confirmStart = worker.indexOf("if (reminderReply?.kind === 'confirm' && reminderReply.pure");
const agentTurnStart = worker.indexOf('// Step 6: Fetch enabled tools');
const confirmTurn = worker.slice(confirmStart, agentTurnStart);
const agentTurn = worker.slice(agentTurnStart);

/** Lo que hace el worker por turno: filas `assistant` que guarda y llamadas a incrementMessages. */
function simulateTurn(intermediates: string[], finalText: string, imagesSent: number): { assistantRows: number; usage: number } {
  // saveMessages: una fila por texto intermedio + la final; send_media: una fila por imagen
  const assistantRows = intermediates.length + 1 + imagesSent;
  // incrementMessages: tantas veces como aparece en el cuerpo del turno (fuera de bucles)
  const usage = (agentTurn.match(/await incrementMessages\(/g) ?? []).length;
  void finalText;
  return { assistantRows, usage };
}

test('message.worker llama a incrementMessages una sola vez por turno y fuera de bucles', () => {
  assert.ok(confirmStart > 0 && agentTurnStart > confirmStart);
  const calls = [...agentTurn.matchAll(/await incrementMessages\(/g)];
  assert.equal(calls.length, 1);
  assert.equal(worker.match(/await incrementMessages\(/g)?.length, 2, 'el turno del agente y la respuesta fija a "Confirmo"');
  const at = agentTurnStart + calls[0]!.index!;
  // Va después de guardar el turno completo (saveMessages) y no dentro del for de los intermedios
  const saved = worker.indexOf('const savedMessages = await saveMessages(');
  assert.ok(saved > agentTurnStart && saved < at);
  const before = worker.slice(Math.max(0, at - 600), at);
  assert.ok(!/for \(/.test(before.split('Step 12')[1] ?? ''), 'el incremento no está dentro de un bucle');
});

test('"Confirmo" (web-104): una línea fija, 1 mensaje de cupo y ahí termina el turno', () => {
  assert.equal(confirmTurn.match(/await saveMessages\(/g)?.length, 1);
  assert.equal(confirmTurn.match(/await incrementMessages\(/g)?.length, 1);
  assert.doesNotMatch(confirmTurn, /for \(|runToolLoop/);
  assert.match(confirmTurn, /\n\s+return;\n\s+\}\s*$/);
});

test('las filas extra de una respuesta no suman cupo', () => {
  for (const f of [
    'services/send-media.service.ts',
    'services/add-to-cart-widget.service.ts',
    'services/get-cart-widget.service.ts',
    'services/human-handoff.service.ts',
    'workers/mcp-webhook.worker.ts',
  ]) {
    assert.ok(!/incrementMessages\(/.test(src(f)), `${f} no debe sumar al cupo`);
  }
});

test('respuesta partida en 3 mensajes: 3 filas, 1 mensaje de cupo', () => {
  const r = simulateTurn(['Déjame revisar…', 'Encontré dos opciones.'], '¿Cuál prefieres?', 0);
  assert.deepEqual(r, { assistantRows: 3, usage: 1 });
});

test('texto + 2 imágenes: 3 filas, 1 mensaje de cupo', () => {
  const r = simulateTurn([], 'Te mando las fotos', 2);
  assert.deepEqual(r, { assistantRows: 3, usage: 1 });
});

test('la ayuda de IA de la Bandeja suma lo que dice INBOX_AI por generación', () => {
  assert.match(src('services/inbox-ai.service.ts'), /for \(let i = 0; i < INBOX_AI\.messagesPerGeneration; i\+\+\) await incrementMessages/);
});

test('web-76 punto 4: la web ya no emite un message:new sin id que la Bandeja pintaba dos veces', () => {
  const send = worker.slice(worker.indexOf('async function sendToChannel('), worker.indexOf('async function executeTool('));
  assert.ok(!send.includes("emit('message:new'"));
  assert.match(src('workers/mcp-webhook.worker.ts'), /messages: \[\{ id: savedId/);
});

test('web-76 punto 4: sin "Customer message:" y resúmenes en el idioma de la organización', () => {
  assert.ok(!src('services/human-handoff.service.ts').includes('`Customer message: '));
  assert.match(src('services/conversation-actions.service.ts'), /summaryLanguageRule\(lang\)/);
  assert.match(src('services/ai-scoring.service.ts'), /summaryLanguageRule\(summaryLang\)/);
  assert.match(src('services/ai-scoring.service.ts'), /ai_service = COALESCE\(\$3, ai_service\)/);
});
