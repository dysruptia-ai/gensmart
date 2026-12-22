/**
 * web-68: Guías de marca y logotipo.
 * - La página se pinta en el servidor con todas sus secciones y un solo `h1` (ES y EN).
 * - Cada archivo que la página enlaza o muestra existe en `public/brand` (los de todas las
 *   combinaciones del selector de insignias, no solo las de la carga inicial).
 * - El selector de insignias cambia la imagen y la descarga de las 5 fichas.
 * - Ruta, enlace del pie y JSON-LD.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { makeSiteT } from '@/lib/site-t';
import es from '@/i18n/site/es.json';
import en from '@/i18n/site/en.json';
import { LanguageContext } from '@/contexts/LanguageContext';
import { matchPublicPath, publicPath } from '@/lib/site-routes';
import { resolveSiteHref } from '@/lib/site-links';
import SiteDictEn from '../SiteDict/SiteDictEn';
import SiteDictEs from '../SiteDict/SiteDictEs';
import { readFileSync } from 'node:fs';
import BrandPage from './BrandPage';
import {
  BADGE_STYLES,
  INITIAL_BADGE,
  SECTION_IDS,
  allBrandFiles,
  badgeCards,
  badgeVersions,
  brandJsonLd,
  selectBadge,
} from './brandData';

const PUBLIC = path.join(__dirname, '..', '..', '..', 'public');

function render(lang: 'es' | 'en', node: React.ReactNode): string {
  const Dict = lang === 'es' ? SiteDictEs : SiteDictEn;
  return renderToStaticMarkup(
    <LanguageContext.Provider value={{ language: lang, setLanguage: () => undefined, isLanguageResolved: true }}>
      <Dict>{node}</Dict>
    </LanguageContext.Provider>
  );
}

const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

for (const lang of ['es', 'en'] as const) {
  test(`marca (${lang}): el HTML del servidor trae las secciones, los textos y un solo h1`, () => {
    const html = render(lang, <BrandPage />);
    const dict = lang === 'es' ? es : en;
    const b = dict.site.brand;
    assert.equal(count(html, /<h1[\s>]/g), 1);
    for (const id of Object.values(SECTION_IDS)) assert.match(html, new RegExp(`id="${id}"`), `sección #${id}`);
    for (const text of [b.hero.title, b.logo.title, b.iso.title, b.color.title, b.type.title, b.badges.title, b.usage.title, b.kit.title]) {
      assert.ok(html.includes(text.replace(/&/g, '&amp;')), `texto "${text}"`);
    }
    // 5 muestras de color como botones; 5 insignias; aviso con role="status"
    assert.equal(count(html, /<button type="button" class="sw /g), 5);
    assert.equal(count(html, /data-tier="/g), 5);
    assert.match(html, /role="status"/);
    // Selectores: 4 estilos + 4 versiones, solo uno presionado en cada grupo
    assert.equal(count(html, /aria-pressed="true"/g), 2);
    assert.equal(count(html, /aria-pressed="false"/g), 6);
    // Sin JS el contenido se ve: el estado oculto de la animación no viene del servidor
    assert.doesNotMatch(html, /data-rv="out"/);
    // Imágenes con alt, width y height (CLS 0)
    for (const img of html.match(/<img [^>]+>/g) ?? []) {
      assert.match(img, / alt="/, img);
      assert.match(img, / width="\d+"/, img);
      assert.match(img, / height="\d+"/, img);
    }
  });
}

test('marca: cada enlace y cada imagen del HTML apunta a un archivo de public/brand', () => {
  const html = render('es', <BrandPage />);
  const urls = new Set([...html.matchAll(/(?:href|src)="(\/brand\/[^"]+)"/g)].map((m) => m[1] ?? ''));
  // zip + 10 logos + 10 isotipos (svg y png) + 5 insignias de la carga inicial = 26
  assert.equal(urls.size, 26);
  for (const url of urls) assert.ok(existsSync(path.join(PUBLIC, url)), `falta public${url}`);
  // Las descargas llevan `download`
  for (const a of html.match(/<a [^>]*href="\/brand\/[^"]+"[^>]*>/g) ?? []) assert.match(a, / download=""/, a);
});

test('marca: existen todos los archivos del kit, incluidas todas las combinaciones de insignias', () => {
  const files = allBrandFiles();
  // zip + 5 logos × 2 + 5 isotipos × 2 + (3 estilos × 4 versiones + 6 de la Clásica) × 5 niveles
  assert.equal(files.length, 1 + 10 + 10 + (3 * 4 + 6) * 5);
  const missing = files.filter((f) => !existsSync(path.join(PUBLIC, f)));
  assert.deepEqual(missing, []);
});

test('marca: el selector de insignias cambia la imagen y la descarga', () => {
  const start = badgeCards(INITIAL_BADGE);
  assert.equal(start[0]?.src, '/brand/assets/insignias/ondas-premium/gensmart-ondas-premium-authorized-transparente.png');

  const dark = selectBadge(INITIAL_BADGE, { version: 'fondo-oscuro' });
  assert.deepEqual(dark, { style: 'ondas-premium', version: 'fondo-oscuro' });
  assert.equal(badgeCards(dark)[2]?.src, '/brand/assets/insignias/ondas-premium/gensmart-ondas-premium-gold-fondo-oscuro.png');

  // Cambiar de estilo vuelve a su primera versión (la Clásica tiene las suyas)
  const classic = selectBadge(dark, { style: 'clasica' });
  assert.deepEqual(classic, { style: 'clasica', version: 'escudo-negativo' });
  // Una versión de otro estilo no cambia nada
  assert.deepEqual(selectBadge(classic, { version: 'fondo-claro' }), classic);

  for (const style of BADGE_STYLES) {
    const srcs = new Set(badgeVersions(style).flatMap((version) => badgeCards({ style, version }).map((c) => c.src)));
    assert.equal(srcs.size, badgeVersions(style).length * 5, style);
  }
});

test('marca: rutas, enlace del pie y JSON-LD', () => {
  assert.equal(publicPath('brand', 'es'), '/marca');
  assert.equal(publicPath('brand', 'en'), '/en/brand');
  assert.equal(matchPublicPath('/marca')?.route.id, 'brand');
  assert.equal(resolveSiteHref('brand', 'es'), '/marca');
  assert.equal(resolveSiteHref('brand', 'en'), '/en/brand');

  // El pie (SiteFooter carga next/font, que no corre en node): la columna Empresa lleva la clave
  // y los textos existen; el enlace real se verifica en Chromium (Claude outputs/verificacion-web-68)
  const footer = readFileSync(path.join(__dirname, '..', 'SiteFooter', 'SiteFooter.tsx'), 'utf-8');
  // web-90 puso el enlace de WhatsApp entre Contacto y Marca
  assert.match(footer, /\{ to: 'contact', label: 'contact' \},[^{}]*(?:\{ to: 'whatsapp', label: 'whatsapp' \},\s*)?\{ to: 'brand', label: 'brand' \}/);
  assert.equal(es.site.footer.links.brand, 'Guías de marca y logotipo');
  assert.equal(en.site.footer.links.brand, 'Brand guidelines');

  const ld = brandJsonLd(makeSiteT(es), 'es');
  const types = ld['@graph'].map((n) => n['@type']);
  assert.deepEqual(types, ['BreadcrumbList', 'WebPage']);
  assert.equal(ld['@graph'][1]?.['url' as never], 'https://www.gensmart.co/marca');
});
