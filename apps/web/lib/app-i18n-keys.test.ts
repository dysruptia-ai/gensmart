/**
 * web-79: ninguna clave de la plataforma se ve cruda. `scripts/check-i18n-keys.mjs` ya compara es y en;
 * aquí se comprueba que existan las claves que usa el código:
 * - las literales `t('a.b.c')` de components/app (con plural `_one`/`_other` si lo hay);
 * - las que se arman con el tipo de herramienta (`form.namePlaceholder.${type}`, `types.${type}`), para
 *   todos los tipos (faltaba `namePlaceholder.link_button`, web-78).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import type { ToolType } from '../components/app/AgentEditor/tools/toolFormat';

const ROOT = path.join(__dirname, '..');
const DICTS = {
  es: JSON.parse(readFileSync(path.join(ROOT, 'i18n/app/es.json'), 'utf-8')) as unknown,
  en: JSON.parse(readFileSync(path.join(ROOT, 'i18n/app/en.json'), 'utf-8')) as unknown,
};

function get(dict: unknown, key: string): unknown {
  let cur: unknown = dict;
  for (const part of key.split('.')) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function has(dict: unknown, key: string): boolean {
  return ['', '_one', '_other'].some((s) => typeof get(dict, `${key}${s}`) === 'string');
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return files(full);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

test('claves literales t("…") de components/app: existen en es y en', () => {
  const missing: string[] = [];
  for (const file of files(path.join(ROOT, 'components/app'))) {
    for (const m of readFileSync(file, 'utf-8').matchAll(/\bt\('([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+)'/g)) {
      for (const [lang, dict] of Object.entries(DICTS)) {
        if (!has(dict, m[1]!)) missing.push(`${lang}: ${m[1]} (${path.relative(ROOT, file)})`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

// Todos los tipos: si se agrega uno a ToolType, el `satisfies` obliga a listarlo aquí
const TOOL_TYPES = Object.keys({
  scheduling: true,
  rag: true,
  web_scraping: true,
  custom_function: true,
  mcp: true,
  email_notification: true,
  link_button: true,
} satisfies Record<ToolType, true>);

test('herramientas: nombre sugerido y tipo para cada tipo (link_button incluido)', () => {
  for (const type of TOOL_TYPES) {
    for (const [lang, dict] of Object.entries(DICTS)) {
      for (const key of [`agentEditor.tools.form.namePlaceholder.${type}`, `agentEditor.tools.types.${type}`]) {
        assert.ok(has(dict, key), `${lang}: falta ${key}`);
      }
    }
  }
  assert.equal(get(DICTS.es, 'agentEditor.tools.form.namePlaceholder.link_button'), 'Botón de pago');
  assert.equal(get(DICTS.en, 'agentEditor.tools.form.namePlaceholder.link_button'), 'Checkout button');
});
