/** web-100: coexistencia y seguimiento proactivo resaltados en la comparativa y en las listas de planes. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PLAN_LIMITS } from '@gensmart/shared';
import es from '@/i18n/site/es.json';
import en from '@/i18n/site/en.json';
import { makeSiteT } from '@/lib/site-t';
import { includesList } from '@/components/app/Billing/billingFormat';
import SiteDictEs from '../SiteDict/SiteDictEs';
import SiteDictEn from '../SiteDict/SiteDictEn';
import { LanguageContext } from '@/contexts/LanguageContext';
import CompareTable from './CompareTable';
import { PLAN_IDS, compareGroups, planFeatures } from './pricingData';

const t = { es: makeSiteT(es), en: makeSiteT(en) };

test('comparativa: dos filas resaltadas, en su sitio, con sí solo en Pro y Enterprise', () => {
  for (const lang of ['es', 'en'] as const) {
    const groups = compareGroups(t[lang], lang);
    const rows = groups.flatMap((g) => g.rows);
    const hot = rows.filter((r) => r.highlight);
    assert.deepEqual(hot.map((r) => r.id), ['coexistence', 'proactive']);
    for (const r of hot) {
      assert.deepEqual(r.cells.map((c) => c.kind), ['no', 'no', 'yes', 'yes'], r.id);
      assert.equal(r.highlight?.badge, lang === 'es' ? 'Nuevo' : 'New');
      assert.ok(r.highlight!.help.length > 20 && !r.highlight!.help.startsWith('site.'));
      assert.ok(!r.label.startsWith('site.'));
    }
    const channels = groups.find((g) => g.id === 'channels')!.rows.map((r) => r.id);
    assert.equal(channels.indexOf('coexistence'), channels.indexOf('whatsapp') + 1);
    assert.deepEqual(rows.find((r) => r.id === 'whatsapp')!.cells.map((c) => c.kind), ['yes', 'yes', 'yes', 'yes']);
    assert.equal(groups.find((g) => g.id === 'crm')!.rows[0]!.id, 'proactive');
    assert.equal(rows.filter((r) => r.id === 'proactive').length, 1);
  }
});

test('HTML: la etiqueta y la ayuda son texto (lectores de pantalla) y cada celda dice incluido o no', () => {
  for (const lang of ['es', 'en'] as const) {
    const Dict = lang === 'es' ? SiteDictEs : SiteDictEn;
    const html = renderToStaticMarkup(
      <LanguageContext.Provider value={{ language: lang, setLanguage: () => undefined, isLanguageResolved: true }}>
        <Dict>
          <CompareTable />
        </Dict>
      </LanguageContext.Provider>,
    );
    const c = (lang === 'es' ? es : en).site.pricing.compare;
    for (const id of ['coexistence', 'proactive'] as const) {
      const row = html.split('<tr').find((r) => r.includes(c.help[id]))!;
      assert.ok(row.includes(`abbr="${c.rows[id]}"`), id);
      assert.match(row, new RegExp(`<span[^>]*>${c.newBadge}</span>`));
      assert.ok(!/<span[^>]*aria-hidden[^>]*>(Nuevo|New)</.test(row));
      assert.equal(row.split(`>${c.included}<`).length - 1, 2);
      assert.equal(row.split(`>${c.notIncluded}<`).length - 1, 2);
    }
  }
});

test('contraste AA de los colores del resaltado (tokens del sitio)', () => {
  const css = readFileSync(path.join(process.cwd(), 'components/site/SiteRoot/SiteRoot.module.css'), 'utf8');
  const hex = (name: string) => {
    const m = new RegExp(`--gs-${name}: (#[0-9a-f]{6})`, 'i').exec(css);
    assert.ok(m, name);
    return [1, 3, 5].map((i) => parseInt(m[1]!.slice(i, i + 2), 16));
  };
  const mix = (a: number[], b: number[], k: number) => a.map((v, i) => v * k + b[i]! * (1 - k));
  const lum = (c: number[]) => {
    const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const ratio = (a: number[], b: number[]) => {
    const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
    return (x! + 0.05) / (y! + 0.05);
  };
  const bright = hex('brand-bright');
  const rowBg = mix(bright, hex('ground'), 0.06);
  assert.ok(ratio(hex('ink-300'), rowBg) >= 4.5, 'ayuda');
  assert.ok(ratio(bright, mix(bright, rowBg, 0.12)) >= 4.5, 'etiqueta');
  assert.ok(ratio(bright, mix(bright, hex('ink-800'), 0.12)) >= 4.5, 'etiqueta en el grupo cerrado');
  assert.ok(ratio(hex('brand-ink'), bright) >= 4.5, 'marca de incluido');
  assert.ok(ratio(hex('ink-300'), mix(bright, rowBg, 0.07)) >= 4.5, 'no incluido en la columna Pro');
});

test('tarjetas y Plan y facturación: las dos funciones entre las primeras, solo donde el plan las trae', () => {
  const f = es.site.pricing.feat;
  for (const id of PLAN_IDS) {
    const list = planFeatures(id, t.es, 'es');
    const app = includesList(id, (k) => k, 'es');
    assert.equal(list.includes(f.coexistence), PLAN_LIMITS[id].whatsappCoexistence, id);
    assert.equal(list.includes(f.proactive), PLAN_LIMITS[id].proactiveFollowups, id);
    assert.equal(app.includes('billing.includes.coexistence'), PLAN_LIMITS[id].whatsappCoexistence, id);
    assert.equal(app.includes('billing.includes.proactive'), PLAN_LIMITS[id].proactiveFollowups, id);
    // EcommercePlans usa las tres primeras: agentes, mensajes y contactos
    assert.match(list[0]!, /agente/i);
    assert.match(list[1]!, /mensajes/);
    assert.match(list[2]!, /contactos/i);
  }
  assert.deepEqual(planFeatures('pro', t.es, 'es').slice(3, 5), [f.coexistence, f.proactive]);
});
