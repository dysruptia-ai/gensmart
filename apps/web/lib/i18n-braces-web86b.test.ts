/**
 * web-86b: `interpolate` usa una sola llave (`{name}`). Una clave con `{{x}}` se ve con llaves en
 * pantalla, salvo que las dobles llaves sean texto que el usuario debe ver tal cual (sintaxis de
 * variables de plantillas de WhatsApp, herramientas y configuración del agente).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { translate, type InterpolationValues } from './translate';

const ROOT = path.join(__dirname, '..');
const LANGS = ['es', 'en'] as const;
const DICTS = Object.fromEntries(
  LANGS.map((l) => [l, JSON.parse(readFileSync(path.join(ROOT, `i18n/app/${l}.json`), 'utf-8')) as Record<string, unknown>]),
) as Record<(typeof LANGS)[number], Record<string, unknown>>;

/** Dobles llaves intencionales: se muestran tal cual como ejemplo de sintaxis. */
const INTENTIONAL_DOUBLE_BRACES = new Set([
  'inbox.waTemplates.errors.param_name',
  'inbox.waTemplates.errors.duplicate_param',
  'inbox.waTemplates.errors.dangling_end',
  'inbox.waTemplates.errors.dangling_start',
  'agentEditor.config.empty',
  'agentEditor.tools.cf.bodyHint',
  'agentEditor.tools.email.subjectPlaceholder',
  'agentEditor.tools.email.subjectHint',
  'agentEditor.tools.email.bodyHint',
]);

function* strings(node: unknown, prefix = ''): Generator<[string, string]> {
  if (!node || typeof node !== 'object') return;
  for (const [k, v] of Object.entries(node)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') yield [key, v];
    else yield* strings(v, key);
  }
}

test('ninguna clave usa {{x}} salvo las excepciones intencionales', () => {
  for (const lang of LANGS) {
    const bad = [...strings(DICTS[lang])].filter(([k, v]) => /\{\{\w/.test(v) && !INTENTIONAL_DOUBLE_BRACES.has(k)).map(([k]) => k);
    assert.deepEqual(bad, [], `${lang}: ${bad.join(', ')}`);
  }
});

test('las excepciones siguen existiendo (si se borran, se quitan de la lista)', () => {
  for (const lang of LANGS) {
    const keys = new Map(strings(DICTS[lang]));
    for (const k of INTENTIONAL_DOUBLE_BRACES) assert.ok(keys.get(k)?.includes('{{'), `${lang}: ${k}`);
  }
});

const SAMPLES: Array<[string, InterpolationValues]> = [
  ['admin.partners.cut.via', { method: 'Wise' }],
  ['admin.partners.cut.excludedNotice', { count: 1 }],
  ['admin.partners.cut.excludedNotice', { count: 3 }],
  ['admin.partners.payoutSetup.reviewedBy', { name: 'Ana', date: '14 dic. 2026' }],
  ['admin.partners.payoutSetup.reason', { reason: 'Falta la firma' }],
  ['admin.partners.payoutSetup.rejectTitle', { doc: 'W-8BEN' }],
  ['admin.partners.payoutSetup.older', { n: 2 }],
  ['admin.partners.payoutSetup.since', { date: '14 dic. 2026' }],
  ['admin.partners.payoutSetup.revealLogged', { date: '14 dic. 2026' }],
  ['admin.partners.payoutSetup.history', { n: 1 }],
  ['admin.partners.payoutSetup.reveals', { n: 4 }],
  ['partners.payout.home.more', { count: 1 }],
  ['partners.payout.home.more', { count: 2 }],
  ['partners.payout.tax.yourForm', { form: 'W-8BEN' }],
  ['partners.payout.tax.download', { form: 'W-8BEN' }],
  ['partners.payout.tax.choose', { form: 'W-8BEN' }],
  ['partners.payout.tax.reason', { reason: 'Ilegible' }],
  ['partners.payout.history.current', { from: '1 dic. 2026' }],
  ['partners.payout.history.range', { from: '1 dic. 2026', to: '14 dic. 2026' }],
];

test('los textos de Socios quedan sin llaves y con los valores puestos', () => {
  for (const lang of LANGS) {
    for (const [key, values] of SAMPLES) {
      const out = translate({ current: DICTS[lang], fallback: DICTS.en }, lang, key, values);
      assert.notEqual(out, key, `${lang}: falta ${key}`);
      assert.doesNotMatch(out, /[{}]/, `${lang} ${key}: ${out}`);
      for (const v of Object.values(values)) assert.ok(out.includes(String(v)), `${lang} ${key}: ${out}`);
    }
  }
});

test('plurales: 1 cosa / 2 cosas, 1 socio / 3 socios', () => {
  const es = (key: string, count: number) => translate({ current: DICTS.es, fallback: DICTS.en }, 'es', key, { count });
  const en = (key: string, count: number) => translate({ current: DICTS.en, fallback: DICTS.en }, 'en', key, { count });
  assert.equal(es('partners.payout.home.more', 1), 'Y 1 cosa más en Pagos.');
  assert.equal(es('partners.payout.home.more', 2), 'Y 2 cosas más en Pagos.');
  assert.equal(en('partners.payout.home.more', 2), 'Plus 2 more things in Payouts.');
  assert.match(es('admin.partners.cut.excludedNotice', 1), /^1 socio con saldo queda fuera/);
  assert.match(es('admin.partners.cut.excludedNotice', 3), /^3 socios con saldo quedan fuera/);
  assert.match(en('admin.partners.cut.excludedNotice', 1), /^1 partner with a balance is left out/);
});
