import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CONTACT_VARIABLE_NAMES, contactVariablePattern, findUnknownPromptVariables } from '@gensmart/shared';
import { configVariableItems, contactVariableItems, insertVariable } from './promptVariables';
import { joinPrompt, splitPrompt } from './promptSegments';
import PromptVariablesPanel from './PromptVariablesPanel';
import es from '../../../i18n/app/es.json';
import { translate } from '../../../lib/translate';

const t = (key: string, values?: Record<string, string | number>) =>
  translate({ current: es as Record<string, unknown>, fallback: es as Record<string, unknown> }, 'es', key, values);

const W_OPEN = '<!-- gensmart:wizard 0a1b2c3d -->';
const W_CLOSE = '<!-- /gensmart:wizard -->';
const T_OPEN = '<!-- gensmart:training 1a2b3c4d -->';
const T_CLOSE = '<!-- /gensmart:training -->';
const MARKED = `Intro\n\n${W_OPEN}\nDel asistente\n${W_CLOSE}\n\n${T_OPEN}\nRespuestas\n${T_CLOSE}\nFinal`;

function markers(p: string): string[] {
  return splitPrompt(p).filter((s) => s.kind === 'marker').map((s) => (s.kind === 'marker' ? s.raw : ''));
}

test('sin marcas: inserta en el cursor y reemplaza la selección', () => {
  assert.deepEqual(insertVariable('Hola mundo', { segment: null, start: 5, end: 5 }, '{{x}}'), {
    prompt: 'Hola {{x}}mundo',
    segment: null,
    caret: 10,
  });
  assert.equal(insertVariable('Hola mundo', { segment: null, start: 5, end: 10 }, '{{x}}').prompt, 'Hola {{x}}');
  // sin foco previo → al final
  assert.equal(insertVariable('Hola', null, '{{x}}').prompt, 'Hola{{x}}');
});

test('con marcas: inserta en el bloque con foco y las marcas quedan byte a byte', () => {
  const segs = splitPrompt(MARKED);
  const inside = segs.findIndex((s) => s.kind === 'text' && s.text.includes('Respuestas'));
  const r = insertVariable(MARKED, { segment: inside, start: 0, end: 0 }, '{{contacto.telefono}}');
  assert.equal(r.segment, inside);
  assert.ok(r.prompt.includes('{{contacto.telefono}}Respuestas'));
  assert.deepEqual(markers(r.prompt), markers(MARKED));
  // quitando la variable vuelve a ser el prompt exacto
  assert.equal(r.prompt.replace('{{contacto.telefono}}', ''), MARKED);
  assert.equal(joinPrompt(splitPrompt(r.prompt)), r.prompt);
});

test('con marcas y sin foco: al final del último bloque editable, nunca dentro de una marca', () => {
  const r = insertVariable(MARKED, null, '{{config.tienda}}');
  assert.equal(r.prompt, `${MARKED}{{config.tienda}}`);
  assert.deepEqual(markers(r.prompt), markers(MARKED));
  // un índice que apunta a una marca no se usa
  const markerIdx = splitPrompt(MARKED).findIndex((s) => s.kind === 'marker');
  const r2 = insertVariable(MARKED, { segment: markerIdx, start: 3, end: 3 }, '{{x}}');
  assert.equal(r2.prompt, `${MARKED}{{x}}`);
  assert.deepEqual(markers(r2.prompt), markers(MARKED));
});

test('la lista de la web sale de shared y coincide con el patrón del servidor', () => {
  for (const lang of ['es', 'en'] as const) {
    const { items } = contactVariableItems(lang);
    assert.equal(items.length, 2);
    for (const it of items) {
      assert.ok(contactVariablePattern().test(it.token), it.token);
      assert.ok(CONTACT_VARIABLE_NAMES.includes(it.token.slice(2, -2)));
    }
  }
  assert.deepEqual(contactVariableItems('es').items.map((i) => i.token), ['{{contacto.telefono}}', '{{contacto.telefono_ultimos4}}']);
  assert.deepEqual(contactVariableItems('en').items.map((i) => i.token), ['{{contact.phone}}', '{{contact.phone_last4}}']);
});

test('panel renderizado: grupos, ejemplos, config y modo solo lectura', () => {
  const config = configVariableItems(
    [
      { key: 'tienda', label_es: 'Tienda', label_en: 'Store', default: null },
      { key: 'tono', label_es: 'Tono', label_en: 'Tone', default: 'cercano' },
    ],
    { tienda: 'Una tienda con un nombre larguísimo que no cabe en el panel' },
    'es'
  );
  const props = {
    id: 'p1',
    t,
    contact: contactVariableItems('es'),
    config,
    copied: null,
    onInsert: () => undefined,
    onCopy: () => undefined,
    onClose: () => undefined,
    onOpenConfiguration: () => undefined,
  };
  const html = renderToStaticMarkup(<PromptVariablesPanel {...props} readOnly={false} />);
  assert.match(html, /role="dialog"/);
  assert.match(html, /Del contacto/);
  assert.match(html, /\{\{contacto\.telefono\}\}/);
  assert.match(html, /Teléfono de WhatsApp del cliente/);
  assert.match(html, /ej\.: 573001234567/);
  assert.match(html, /ej\.: 4567/);
  assert.match(html, /Solo en WhatsApp; en otros canales el agente recibe «no disponible»\./);
  assert.match(html, /\{\{config\.tienda\}\}/);
  assert.match(html, /Una tienda con un nombre larguísimo que …/);
  assert.match(html, /cercano/);
  assert.match(html, /aria-label="Insertar \{\{config\.tono\}\}"/);
  const ro = renderToStaticMarkup(<PromptVariablesPanel {...props} readOnly />);
  assert.doesNotMatch(ro, /Insertar/);
  assert.match(ro, /aria-label="Copiar \{\{contacto\.telefono\}\}"/);
  const empty = renderToStaticMarkup(<PromptVariablesPanel {...props} config={[]} readOnly={false} />);
  assert.match(empty, /Crea variables en la pestaña Configuración/);
});

test('aviso de variable inexistente', () => {
  assert.deepEqual(findUnknownPromptVariables('Hola {{contacto.nombre}} {{config.borrada}} {{contact.phone}}', ['tienda']), [
    '{{contacto.nombre}}',
    '{{config.borrada}}',
  ]);
  assert.match(t('agentEditor.prompt.vars.unknown'), /^Esta variable no existe y el agente la verá tal cual:/);
});
