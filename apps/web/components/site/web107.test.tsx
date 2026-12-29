/** web-107: cintillo nuevo, menú "Canales", tres páginas de producto y dos guías de docs. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CHRISTMAS_PROMO, DOC_IDS, PLAN_LIMITS } from '@gensmart/shared';
import en from '@/i18n/site/en.json';
import es from '@/i18n/site/es.json';
import { LanguageContext } from '@/contexts/LanguageContext';
import SiteDictEn from '@/components/site/SiteDict/SiteDictEn';
import SiteDictEs from '@/components/site/SiteDict/SiteDictEs';
import AnnounceBar from '@/components/site/AnnounceBar';
import { PRODUCT_ITEMS } from '@/components/site/SiteHeader/menuData';
import FeatureFaq from '@/components/site/product/feature/FeatureFaq';
import FeatureHero from '@/components/site/product/feature/FeatureHero';
import FeaturePlans from '@/components/site/product/feature/FeaturePlans';
import FeatureRelated from '@/components/site/product/feature/FeatureRelated';
import FeatureSteps from '@/components/site/product/feature/FeatureSteps';
import {
  CHANNEL_CARD_LINKS,
  RELATED_CARDS,
  TEXT_LINKS,
  featureFaqItems,
  featureJsonLd,
  type FeaturePageId,
} from '@/components/site/product/feature/featureData';
import { solutionFaqItems } from '@/components/site/solutions/solutionsData';
import { INDUSTRIES } from '@/components/site/industries/industriesData';
import { trialPlanNames } from '@/components/site/pricing/pricingData';
import { DOCS } from '@/components/site/docs/docsData';
import { DOC_ROUTES, docRouteId } from '@/lib/docs-routes';
import { SITE_ANNOUNCEMENT, announcementCopy, type SiteAnnouncement } from '@/lib/site-announcement';
import { SITE_LINKS, resolveSiteHref } from '@/lib/site-links';
import { SITE_ROUTES, alternates, counterpart, matchInternalPath, matchPublicPath } from '@/lib/site-routes';
import { makeSiteT } from '@/lib/site-t';

const LANGS = ['es', 'en'] as const;
const t = { es: makeSiteT(es), en: makeSiteT(en) };
const ROOT = path.join(__dirname, '../..');

type Web107PageId = Extract<FeaturePageId, 'productChannels' | 'productCoexistence' | 'productFollowUp'>;

const PAGES: Record<Web107PageId, { es: string; en: string }> = {
  productChannels: { es: '/producto/canales', en: '/en/product/channels' },
  productCoexistence: { es: '/producto/coexistencia-whatsapp', en: '/en/product/whatsapp-coexistence' },
  productFollowUp: { es: '/producto/seguimiento-proactivo', en: '/en/product/proactive-follow-up' },
};
const PAGE_IDS = Object.keys(PAGES) as Web107PageId[];

function render(lang: 'es' | 'en', node: React.ReactNode): string {
  const Dict = lang === 'es' ? SiteDictEs : SiteDictEn;
  return renderToStaticMarkup(
    <LanguageContext.Provider value={{ language: lang, setLanguage: () => undefined, isLanguageResolved: true }}>
      <Dict>{node}</Dict>
    </LanguageContext.Provider>
  );
}

test('rutas: las tres páginas y las dos guías, con su otra versión, hreflang y archivo de página', () => {
  const docs = {
    'doc-coexistencia-whatsapp-business': { es: '/docs/coexistencia-whatsapp-business', en: '/en/docs/whatsapp-coexistence' },
    'doc-seguimiento-proactivo': { es: '/docs/seguimiento-proactivo', en: '/en/docs/proactive-follow-up' },
  } as const;
  for (const [id, paths] of Object.entries({ ...PAGES, ...docs }) as Array<[FeaturePageId, { es: string; en: string }]>) {
    assert.deepEqual(SITE_ROUTES[id].paths, paths);
    assert.equal(SITE_ROUTES[id].noindex, undefined);
    for (const lang of LANGS) {
      assert.deepEqual(matchPublicPath(paths[lang]), { route: SITE_ROUTES[id], lang });
      assert.equal(resolveSiteHref(id, lang), paths[lang]);
    }
    assert.equal(SITE_LINKS[id].href, paths.en);
    assert.equal(counterpart(paths.es)?.path, paths.en);
    assert.equal(matchInternalPath(SITE_ROUTES[id].internal)?.id, id);
    assert.equal(alternates(id)['x-default'], `https://www.gensmart.co${paths.es}`);
  }
  for (const id of PAGE_IDS) assert.ok(existsSync(path.join(ROOT, 'app/(site)/[lang]', SITE_ROUTES[id].internal, 'page.tsx')), id);
});

test('menú: Canales en Producto, después de la Bandeja, con su descripción', () => {
  const keys = PRODUCT_ITEMS.map((i) => i.key);
  assert.equal(keys.indexOf('productChannels'), keys.indexOf('productInbox') + 1);
  assert.deepEqual(es.site.menu.productChannels, { title: 'Canales', desc: 'Seis canales, un solo agente' });
  assert.deepEqual(en.site.menu.productChannels, { title: 'Channels', desc: 'Six channels, one agent' });
});

test('cintillo: el porcentaje sale de CHRISTMAS_PROMO y el botón lleva al registro con el código', () => {
  // Fechas propias: la prueba no depende del día en que corre
  const open: SiteAnnouncement = {
    ...SITE_ANNOUNCEMENT,
    promoCode: 'NAVIDAD25',
    endsAt: new Date(Date.now() + 86_400_000).toISOString(),
  };
  const expected = {
    es: { region: 'Oferta', tag: 'Navidad', offer: 'de descuento en tu primer pago' },
    en: { region: 'Offer', tag: 'Christmas', offer: 'off your first payment' },
  };
  for (const lang of LANGS) {
    const copy = announcementCopy(open, lang);
    assert.equal(copy.percent, `${CHRISTMAS_PROMO.percent}%`);
    assert.equal(`${copy.percent} ${copy.offer}`, copy.text);
    const html = render(lang, <AnnounceBar announcement={open} />);
    const e = expected[lang];
    assert.match(html, new RegExp(`role="region" aria-label="${e.region}"`));
    assert.ok(html.includes(`<span class="tag">${e.tag}</span> <span class="percent">${CHRISTMAS_PROMO.percent}%</span>`));
    assert.ok(html.includes(`>${e.offer}</b>`));
    assert.ok(html.includes('href="/register?promo=NAVIDAD25"'));
    assert.ok(html.includes(copy.terms), 'las condiciones siguen en el botón');
    assert.equal(render(lang, <AnnounceBar announcement={{ ...open, promoCode: '' }} />), '');
  }
  assert.equal(announcementCopy(SITE_ANNOUNCEMENT, 'es').until, 'Hasta el 15 de enero');
});

test('páginas: un solo h1, preguntas visibles iguales al FAQPage y ningún texto sin resolver', () => {
  for (const lang of LANGS) {
    for (const id of PAGE_IDS) {
      const hero = render(lang, <FeatureHero id={id} titleAfter={id === 'productChannels'} />);
      assert.equal(hero.split('<h1').length - 1, 1);
      assert.ok(hero.includes('href="/register"'));
      const faq = render(lang, <FeatureFaq id={id} />);
      const url = `https://www.gensmart.co${PAGES[id][lang]}`;
      const graph = featureJsonLd(id, t[lang], lang, { url, title: 'x', description: 'y' }) as Array<Record<string, unknown>>;
      assert.deepEqual(graph.map((n) => n['@type']), ['WebPage', 'FAQPage']);
      assert.equal('about' in graph[0]!, id !== 'productChannels');
      const items = featureFaqItems(id, t[lang], lang);
      assert.equal(items.length, Object.keys(es.site[id].faq.items).length / 2);
      assert.equal((graph[1]!['mainEntity'] as unknown[]).length, items.length);
      for (const i of items) assert.ok(faq.includes(renderToStaticMarkup(<>{i.question}</>)), i.question);
      assert.ok(!/site\.product|\{days\}|\[\[/.test(hero + faq));
    }
  }
});

test('enlaces: guía, artículo y precios dentro del texto; las páginas y las guías se enlazan entre sí', () => {
  for (const id of ['productCoexistence', 'productFollowUp'] as const) {
    const html = render('es', <FeatureSteps id={id} count={4} />);
    assert.ok(html.includes(`href="${resolveSiteHref(TEXT_LINKS[id].guide!, 'es')}"`));
    assert.ok(html.includes(`href="${resolveSiteHref(TEXT_LINKS[id].article!, 'es')}"`));
    assert.ok(!html.includes('[['));
  }
  for (const key of CHANNEL_CARD_LINKS) for (const lang of LANGS) assert.ok(matchPublicPath(resolveSiteHref(key, lang) ?? ''), key);
  for (const id of PAGE_IDS) {
    const html = render('en', <FeatureRelated id={id} />);
    for (const card of RELATED_CARDS) assert.equal(html.includes(`href="${resolveSiteHref(card.to, 'en')}"`), card.to !== id, `${id} → ${card.to}`);
  }
});

test('docs: las dos guías en Ampliar, con anclas únicas, tabla completa y planes de PLAN_LIMITS', () => {
  assert.equal(DOCS.length, DOC_IDS.length);
  const extend = DOC_ROUTES.filter((d) => d.group === 'extend').map((d) => d.id);
  assert.deepEqual(extend, ['ventana-24-horas', 'coexistencia-whatsapp-business', 'seguimiento-proactivo', 'conectar-tienda', 'integraciones']);
  assert.deepEqual(DOCS.filter((d) => d.group === 'extend').map((d) => d.id), extend);
  for (const id of ['coexistencia-whatsapp-business', 'seguimiento-proactivo'] as const) {
    const doc = DOCS.find((d) => d.id === id)!;
    assert.deepEqual(doc.slug, DOC_ROUTES.find((r) => r.id === id)!.slug);
    assert.ok(doc.planFeature === 'whatsappCoexistence' || doc.planFeature === 'proactiveFollowups');
    const feature = doc.planFeature;
    assert.deepEqual(Object.values(PLAN_LIMITS).map((p) => p[feature]), [false, false, true, true]);
    for (const lang of LANGS) {
      const ids = doc.body.flatMap((b) => (b.kind === 'h2' ? [b.id[lang]] : []));
      assert.equal(ids.length, 8);
      assert.equal(new Set(ids).size, 8);
    }
    for (const b of doc.body) {
      if (b.kind === 'table') assert.ok(b.rows.length === 5 && b.rows.every((r) => r.length === b.head.length));
      if (b.kind === 'image') for (const lang of LANGS) assert.ok(existsSync(path.join(ROOT, 'public', b.src[lang])));
    }
    assert.ok(resolveSiteHref(docRouteId(id), 'es'));
  }
});

test('llms.txt: sin el dato viejo de las plantillas y con las páginas nuevas', () => {
  const llms = readFileSync(path.join(ROOT, 'public/llms.txt'), 'utf-8');
  assert.ok(!llms.includes('does not send WhatsApp templates'));
  assert.match(llms, /does not send bulk messages or campaigns/);
  for (const id of [...PAGE_IDS, 'doc-coexistencia-whatsapp-business', 'doc-seguimiento-proactivo'] as const) {
    for (const lang of LANGS) assert.ok(llms.includes(`(https://www.gensmart.co${SITE_ROUTES[id].paths[lang]})`), `${id} ${lang}`);
  }
});

test('textos corregidos: prueba gratis sin Enterprise, plantillas, traspaso y recordatorios como en el producto', () => {
  for (const lang of LANGS) {
    const names = lang === 'es' ? 'Solo, Starter y Pro' : 'Solo, Starter and Pro';
    for (const id of PAGE_IDS) assert.ok(render(lang, <FeatureHero id={id} />).includes(names), `${id} ${lang}`);
    for (const id of ['productCoexistence', 'productFollowUp'] as const) {
      const html = render(lang, <FeaturePlans id={id} />);
      assert.ok(html.includes(names) && !html.includes('{plans}'));
    }
  }
  assert.equal(PLAN_LIMITS.solo.humanTakeover, false);
  assert.equal(PLAN_LIMITS.starter.humanTakeover, true);
  const all = JSON.stringify(DOCS) + JSON.stringify([es, en].flatMap(({ site }) => PAGE_IDS.map((id) => site[id])));
  for (const old of [
    'gratis en todos los planes.',
    'free trial on every plan.',
    'GenSmart hoy no envía plantillas',
    'does not send WhatsApp templates',
    'The agent steps back in after”',
    'o el canal no es WhatsApp',
  ]) assert.ok(!all.includes(old), old);
});

test('industrias, casos de uso e invitación: escribe primero y recuerda en Pro y Enterprise, sin envíos masivos', () => {
  const bulk = { es: 'No hace envíos masivos ni campañas.', en: 'It does not send bulk messages or campaigns.' };
  const plans = { es: 'Pro y Enterprise', en: 'Pro and Enterprise' };
  const yes = { es: /^Sí, en los planes Pro y Enterprise/, en: /^Yes, on the Pro and Enterprise plans/ };
  const oldNo = { es: /^No\. El agente responde cuando/, en: /^No\. The agent replies when/ };
  assert.equal(INDUSTRIES.length, 12);
  for (const lang of LANGS) {
    for (const page of INDUSTRIES) {
      // `solutionFaqItems` alimenta la lista visible y el `FAQPage`
      const answers = solutionFaqItems(page, t[lang]).map((i) => i.answer);
      const changed = answers.filter((a) => yes[lang].test(a));
      assert.equal(changed.length, 1, `${page.base} ${lang}`);
      assert.ok(changed[0]!.includes(bulk[lang]));
      assert.ok(!answers.some((a) => oldNo[lang].test(a)), page.base);
    }
    for (const text of [t[lang]('site.useCases.jobs.always.res'), t[lang]('site.useCases.limits.items.l5.v')]) {
      assert.ok(text.includes(plans[lang]) && text.includes(bulk[lang]), text);
    }
    assert.ok(t[lang]('site.invite.faq.costA', { days: 15, plans: trialPlanNames(t[lang]) }).includes('Solo, Starter'));
  }
});

test('textos nuevos: sin enlaces del preview', () => {
  const files = [
    'i18n/site/es.json',
    'i18n/site/en.json',
    'components/site/docs/docsData.ts',
    'components/site/product/feature/featureData.ts',
    'public/llms.txt',
  ];
  for (const f of files) assert.ok(!/dysruptia\.co|\.html\b|GENSMART-LAUNCH/.test(readFileSync(path.join(ROOT, f), 'utf-8')), f);
});
