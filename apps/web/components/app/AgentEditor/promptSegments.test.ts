import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editSegment, hasMarkers, joinPrompt, showTextSegment, splitPrompt, type PromptSegment } from './promptSegments';

// Copia de BLOCK_RE de apps/api/src/services/training.service.ts: Entrenamiento encuentra su bloque con esto.
const TRAINING_BLOCK_RE = /<!-- gensmart:training(?: ([0-9a-f]{8}))? -->\n?([\s\S]*?)\n?<!-- \/gensmart:training -->/;
const WIZARD_RE = /<!-- gensmart:wizard ([0-9a-f]{8}) -->[\s\S]*<!-- \/gensmart:wizard -->/;

const BASE = 'Eres Ana, la asistente de la floristería.';
const WIZARD = '<!-- gensmart:wizard 1a2b3c4d -->\n## Objetivo\nVender.\n## Tono\nHabla de tú.\n<!-- /gensmart:wizard -->';
const TRAINING = '<!-- gensmart:training 9f8e7d6c -->\n## Lo que aprendiste\n- **Descuentos:** Ofrece el 10 %.\n<!-- /gensmart:training -->';
const FULL = `${BASE}\n\n${WIZARD}\n\n${TRAINING}`;

const texts = (s: PromptSegment[]) => s.filter((x) => x.kind === 'text').map((x) => (x.kind === 'text' ? x.text : ''));
const textIndex = (s: PromptSegment[], section: 'wizard' | 'training' | null, nth = 0) =>
  s.map((x, i) => (x.kind === 'text' && x.section === section ? i : -1)).filter((i) => i >= 0)[nth]!;

test('split/join: el prompt vuelve exacto, con y sin marcas', () => {
  for (const p of [FULL, '', BASE, WIZARD, TRAINING, `${WIZARD}${TRAINING}`, `${FULL}\n\nNota final.`, '\n\n<!-- gensmart:training -->\nX\n<!-- /gensmart:training -->\n\n']) {
    assert.equal(joinPrompt(splitPrompt(p)), p);
  }
});

test('el texto que se muestra no tiene marcas', () => {
  const seg = splitPrompt(FULL);
  for (const t of texts(seg)) assert.ok(!t.includes('gensmart:'), t);
  assert.deepEqual(texts(seg), [BASE, '## Objetivo\nVender.\n## Tono\nHabla de tú.', '', '## Lo que aprendiste\n- **Descuentos:** Ofrece el 10 %.', '']);
  const markers = seg.filter((x) => x.kind === 'marker');
  assert.deepEqual(
    markers.map((m) => (m.kind === 'marker' ? `${m.section}:${m.edge}` : '')),
    ['wizard:open', 'wizard:close', 'training:open', 'training:close']
  );
  assert.ok(hasMarkers(FULL));
  assert.ok(!hasMarkers(BASE));
  assert.ok(hasMarkers(FULL), 'hasMarkers no depende de llamadas anteriores');
});

test('el cuadro vacío entre dos secciones no se muestra; el primero, el último y los de dentro sí', () => {
  const seg = splitPrompt(FULL);
  const shown = seg.map((_, i) => showTextSegment(seg, i));
  assert.deepEqual(shown, [true, false, true, false, false, false, true, false, true]);
});

test('editar, guardar, publicar y volver a una versión conservan las marcas; Entrenamiento encuentra su bloque', () => {
  // editar la base y una regla del bloque de Entrenamiento, y agregar una nota al final
  let seg = splitPrompt(FULL);
  let saved = editSegment(seg, textIndex(seg, null, 0), `${BASE} Atiende de 8 a 6.`);
  seg = splitPrompt(saved);
  saved = editSegment(seg, textIndex(seg, 'training'), '## Lo que aprendiste\n- **Descuentos:** Ofrece el 12 %.');
  seg = splitPrompt(saved);
  saved = editSegment(seg, seg.length - 1, '\n\nNota final.');

  // guardar = el texto unido tal cual (savePayload envía form.systemPrompt); publicar y "Volver a esta"
  // copian system_prompt sin tocarlo en el servidor
  const published = saved;
  const restored = published;
  for (const p of [saved, published, restored]) {
    assert.equal(p.match(/<!-- gensmart:wizard 1a2b3c4d -->/g)?.length, 1);
    assert.equal(p.match(/<!-- \/gensmart:wizard -->/g)?.length, 1);
    assert.equal(p.match(/<!-- gensmart:training 9f8e7d6c -->/g)?.length, 1);
    assert.equal(p.match(/<!-- \/gensmart:training -->/g)?.length, 1);
    assert.ok(WIZARD_RE.test(p));
    const m = TRAINING_BLOCK_RE.exec(p);
    assert.ok(m, 'Entrenamiento encuentra su sección');
    assert.equal(m[1], '9f8e7d6c');
    assert.equal(m[2], '## Lo que aprendiste\n- **Descuentos:** Ofrece el 12 %.');
    assert.ok(p.startsWith(`${BASE} Atiende de 8 a 6.\n\n<!-- gensmart:wizard`));
    assert.ok(p.endsWith('<!-- /gensmart:training -->\n\nNota final.'));
  }
  // volver a abrir lo guardado muestra lo mismo que se editó
  assert.equal(joinPrompt(splitPrompt(restored)), restored);
});

test('borrar todo el texto de una sección no borra sus marcas', () => {
  const seg = splitPrompt(FULL);
  const out = editSegment(seg, textIndex(seg, 'training'), '');
  assert.ok(TRAINING_BLOCK_RE.test(out));
  assert.ok(out.includes('<!-- gensmart:training 9f8e7d6c -->\n\n<!-- /gensmart:training -->'));
  assert.equal(TRAINING_BLOCK_RE.exec(out)?.[2], '');
});

test('editSegment no cambia una marca aunque se le pase su índice', () => {
  const seg = splitPrompt(FULL);
  const markerAt = seg.findIndex((x) => x.kind === 'marker');
  assert.equal(editSegment(seg, markerAt, 'hack'), FULL);
});
