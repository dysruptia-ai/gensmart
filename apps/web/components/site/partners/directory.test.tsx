/**
 * web-65: el directorio sale de la API y se pinta en el servidor.
 * - `fetchDirectoryPartners`: lee la API (con revalidación) y, si falla, devuelve [] (estado vacío).
 * - El HTML del servidor trae cada ficha completa y el JSON-LD tiene el mismo número de elementos.
 * - "Dónde" e "Idiomas" se arman con los mismos textos de antes ("Colombia, Latinoamérica y Estados Unidos").
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PublicDirectoryPartner } from '@gensmart/shared';
import { fetchDirectoryPartners, DIRECTORY_REVALIDATE_SECONDS } from '@/lib/partner-directory';
import { makeSiteT } from '@/lib/site-t';
import es from '@/i18n/site/es.json';
import en from '@/i18n/site/en.json';
import { LanguageContext } from '@/contexts/LanguageContext';
import SiteDictEn from '../SiteDict/SiteDictEn';
import DirectorySearch from './DirectorySearch';
import { directoryJsonLd, findDirectoryPartner, joinList, partnerLanguages, partnerWhere } from './partnersData';

const PARTNERS: PublicDirectoryPartner[] = [
  {
    id: 'a',
    name: 'Dysruptia',
    url: 'https://www.dysruptia.co/',
    logo: { src: '/site/img/partners/partner-dys-en.webp', width: 520, height: 295 },
    services: ['implementation', 'training', 'maintenance'],
    countries: ['co', 'latam', 'us'],
    languages: ['es', 'en'],
    tag: 'Digital marketing and AI services agency',
    description: 'Bilingual agency that builds, trains and maintains GenSmart agents for businesses.',
  },
  {
    id: 'b',
    name: 'Nueva Agencia',
    url: 'https://nueva.example',
    logo: { src: 'https://api.gensmart.co/uploads/avatars/plogo-1.png', width: 240, height: 120 },
    services: ['training'],
    countries: ['mx'],
    languages: ['es'],
    tag: 'Training agency',
    description: 'Trains teams to run GenSmart.',
  },
];

// lib/site-i18n es solo del servidor (`server-only`): aquí, la misma función con el diccionario
const siteT = (lang: 'es' | 'en') => makeSiteT(lang === 'es' ? es : en);

function InEnglish({ children }: { children: React.ReactNode }) {
  return (
    <LanguageContext.Provider value={{ language: 'en', setLanguage: () => undefined, isLanguageResolved: true }}>
      <SiteDictEn>{children}</SiteDictEn>
    </LanguageContext.Provider>
  );
}

function fakeFetch(body: unknown, ok = true): { fn: typeof fetch; calls: Array<{ url: string; init: RequestInit | undefined }> } {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fn = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return { ok, json: async () => body } as Response;
  }) as unknown as typeof fetch;
  return { fn, calls };
}

test('fetchDirectoryPartners: lee la API con revalidación; si falla, [] (la página muestra el estado vacío)', async () => {
  const ok = fakeFetch({ partners: [...PARTNERS, { nope: true }] });
  const list = await fetchDirectoryPartners('en', ok.fn);
  assert.deepEqual(list.map((p) => p.id), ['a', 'b'], 'descarta lo que no es una ficha');
  assert.match(ok.calls[0]!.url, /\/api\/partners\/directory\?lang=en$/);
  assert.equal((ok.calls[0]!.init as { next?: { revalidate?: number } }).next?.revalidate, DIRECTORY_REVALIDATE_SECONDS);
  assert.deepEqual(await fetchDirectoryPartners('es', fakeFetch({}, false).fn), []);
  const boom = (async () => {
    throw new Error('ECONNREFUSED');
  }) as unknown as typeof fetch;
  assert.deepEqual(await fetchDirectoryPartners('es', boom), []);
});

test('el HTML del servidor trae las fichas de la API y el JSON-LD el mismo número de elementos', () => {
  const html = renderToStaticMarkup(
    <InEnglish>
      <DirectorySearch partners={PARTNERS} />
    </InEnglish>
  );
  for (const p of PARTNERS) {
    assert.ok(html.includes(p.name), p.name);
    assert.ok(html.includes(p.description), p.description);
  }
  assert.equal((html.match(/<li /g) ?? []).length, PARTNERS.length);
  assert.ok(html.includes('Colombia, Latin America and United States'));
  assert.ok(html.includes('https://api.gensmart.co/uploads/avatars/plogo-1.png'), 'el logo subido se pinta con <img>');
  const ld = directoryJsonLd(siteT('en'), 'en', PARTNERS);
  const list = ld['@graph'][1] as { numberOfItems: number; itemListElement: unknown[] };
  assert.equal(list.numberOfItems, PARTNERS.length);
  assert.equal(list.itemListElement.length, PARTNERS.length);
});

test('sin fichas: el estado vacío y un JSON-LD sin elementos', () => {
  const html = renderToStaticMarkup(
    <InEnglish>
      <DirectorySearch partners={[]} />
    </InEnglish>
  );
  assert.doesNotMatch(html, /<li /);
  const list = directoryJsonLd(siteT('en'), 'en', [])['@graph'][1] as { numberOfItems: number };
  assert.equal(list.numberOfItems, 0);
});

test('"Dónde" e "Idiomas" con los textos de antes; ?partner= busca en la misma fuente', () => {
  const t = siteT('es');
  assert.equal(partnerWhere(PARTNERS[0]!, t, 'es'), 'Colombia, Latinoamérica y Estados Unidos');
  assert.equal(partnerLanguages(PARTNERS[0]!, t, 'es'), 'Español e inglés');
  assert.equal(partnerLanguages(PARTNERS[0]!, siteT('en'), 'en'), 'Spanish and English');
  assert.equal(joinList(['Colombia', 'Latinoamérica'], 'es'), 'Colombia y Latinoamérica');
  assert.equal(joinList(['A', 'Italia'], 'es'), 'A e Italia');
  assert.equal(findDirectoryPartner(PARTNERS, ' dysruptia ')?.id, 'a');
  assert.equal(findDirectoryPartner(PARTNERS, 'Otra'), null);
  assert.equal(findDirectoryPartner(PARTNERS, null), null);
});
