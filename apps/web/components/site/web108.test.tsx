/** web-108: páginas de canal, chatbot y API de WhatsApp, y la herramienta "Link de WhatsApp". */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PRICING } from '@gensmart/shared';
import en from '@/i18n/site/en.json';
import es from '@/i18n/site/es.json';
import { LanguageContext } from '@/contexts/LanguageContext';
import ChannelsStrip from '@/components/site/ChannelsStrip';
import SiteDictEn from '@/components/site/SiteDict/SiteDictEn';
import SiteDictEs from '@/components/site/SiteDict/SiteDictEs';
import { RESOURCES_ITEMS } from '@/components/site/SiteHeader/menuData';
import ApiFlow from '@/components/site/product/feature/ApiFlow';
import ApiNeed from '@/components/site/product/feature/ApiNeed';
import ApiWindow from '@/components/site/product/feature/ApiWindow';
import ChatbotFlow from '@/components/site/product/feature/ChatbotFlow';
import FeatureCards from '@/components/site/product/feature/FeatureCards';
import FeatureFaq from '@/components/site/product/feature/FeatureFaq';
import FeatureHero from '@/components/site/product/feature/FeatureHero';
import FeatureMatrix from '@/components/site/product/feature/FeatureMatrix';
import FeaturePlans from '@/components/site/product/feature/FeaturePlans';
import FeatureRelated from '@/components/site/product/feature/FeatureRelated';
import FeatureSteps from '@/components/site/product/feature/FeatureSteps';
import WindowsMock from '@/components/site/product/feature/WindowsMock';
import {
  CHANNEL_CARD_LINKS,
  CHANNEL_PAGE_IDS,
  CHATBOT_CARD_LINKS,
  TEXT_LINKS,
  featureFaqItems,
  featureJsonLd,
  relatedCards,
} from '@/components/site/product/feature/featureData';
import LinkToolPage from '@/components/site/tools/LinkToolPage';
import { LINK_TOOL_CRUMBS, linkToolFaqItems, linkToolJsonLd } from '@/components/site/tools/toolsData';
import { EVENTS, cleanParams, track } from '@/lib/analytics';
import { SITE_LINKS, resolveSiteHref, type SiteLinkKey } from '@/lib/site-links';
import { SITE_ROUTES, alternates, counterpart, matchInternalPath, matchPublicPath, sitePageType } from '@/lib/site-routes';
import { makeSiteT } from '@/lib/site-t';

const LANGS = ['es', 'en'] as const;
const t = { es: makeSiteT(es), en: makeSiteT(en) };
const ROOT = path.join(__dirname, '../..');

const WHATSAPP_IDS = ['productWhatsappChatbot', 'productWhatsappApi'] as const;
const FEATURE_IDS = [...CHANNEL_PAGE_IDS, ...WHATSAPP_IDS] as const;

const PAGES = {
  productInstagram: { es: '/producto/agente-instagram', en: '/en/product/instagram-agent' },
  productMessenger: { es: '/producto/agente-messenger', en: '/en/product/messenger-agent' },
  productTelegram: { es: '/producto/agente-telegram', en: '/en/product/telegram-agent' },
  productEmail: { es: '/producto/agente-correo', en: '/en/product/email-agent' },
  productWebChat: { es: '/producto/chat-web-con-ia', en: '/en/product/web-chat-ai' },
  productWhatsappChatbot: { es: '/producto/chatbot-whatsapp', en: '/en/product/whatsapp-chatbot' },
  productWhatsappApi: { es: '/producto/whatsapp-business-api', en: '/en/product/whatsapp-business-api' },
  toolWhatsappLink: { es: '/herramientas/link-de-whatsapp', en: '/en/tools/whatsapp-link-generator' },
} as const;
const PAGE_IDS = Object.keys(PAGES) as Array<keyof typeof PAGES>;

function render(lang: 'es' | 'en', node: React.ReactNode): string {
  const Dict = lang === 'es' ? SiteDictEs : SiteDictEn;
  return renderToStaticMarkup(
    <LanguageContext.Provider value={{ language: lang, setLanguage: () => undefined, isLanguageResolved: true }}>
      <Dict>{node}</Dict>
    </LanguageContext.Provider>
  );
}

const href = (key: SiteLinkKey, lang: 'es' | 'en') => `href="${resolveSiteHref(key, lang)}"`;
const UNRESOLVED = /site\.(product|tool|meta|crumbs)|\{(days|priceMin|priceMax|plans)\}|\[\[|undefined/;

/** Todos los textos de un bloque de i18n. */
function strings(node: unknown): string[] {
  if (typeof node === 'string') return [node];
  return node && typeof node === 'object' ? Object.values(node).flatMap(strings) : [];
}

test('rutas: las ocho páginas, con su otra versión, hreflang, metadatos y archivo de página', () => {
  for (const id of PAGE_IDS) {
    const paths = PAGES[id];
    assert.deepEqual(SITE_ROUTES[id].paths, paths);
    assert.equal(SITE_ROUTES[id].noindex, undefined);
    for (const lang of LANGS) {
      assert.deepEqual(matchPublicPath(paths[lang]), { route: SITE_ROUTES[id], lang });
      assert.equal(resolveSiteHref(id, lang), paths[lang]);
      for (const k of ['title', 'description', 'ogAlt']) assert.ok(!t[lang](`site.meta.${id}.${k}`).startsWith('site.'));
    }
    assert.equal(SITE_LINKS[id].href, paths.en);
    assert.equal(counterpart(paths.es)?.path, paths.en);
    assert.equal(matchInternalPath(SITE_ROUTES[id].internal)?.id, id);
    assert.equal(alternates(id)['x-default'], `https://www.gensmart.co${paths.es}`);
    assert.ok(existsSync(path.join(ROOT, 'app/(site)/[lang]', SITE_ROUTES[id].internal, 'page.tsx')), id);
  }
  assert.equal(sitePageType(PAGES.toolWhatsappLink.es), 'tools');
  assert.equal(sitePageType(PAGES.productInstagram.en), 'product');
});

test('menú y pie: Herramientas gratis en Recursos', () => {
  assert.equal(RESOURCES_ITEMS.at(-1)?.key, 'toolWhatsappLink');
  assert.deepEqual(es.site.menu.toolWhatsappLink, { title: 'Herramientas gratis', desc: 'Link de WhatsApp y más' });
  assert.deepEqual(en.site.menu.toolWhatsappLink, { title: 'Free tools', desc: 'WhatsApp link and more' });
  assert.equal(es.site.footer.links.tools, 'Herramientas gratis');
  assert.equal(en.site.footer.links.tools, 'Free tools');
  // El pie carga `next/font`, que no existe fuera de Next: se revisa su lista de enlaces
  const footer = readFileSync(path.join(ROOT, 'components/site/SiteFooter/SiteFooter.tsx'), 'utf-8');
  assert.match(footer, /id: 'resources',[^\]]*\{ to: 'toolWhatsappLink', label: 'tools' \}/);
});

test('páginas de canal: un h1, textos resueltos, enlaces y preguntas iguales al FAQPage', () => {
  for (const lang of LANGS) {
    for (const id of CHANNEL_PAGE_IDS) {
      const hero = render(
        lang,
        <FeatureHero id={id} titleAfter={'titleAfter' in es.site[id].hero}>
          <WindowsMock id={id} windows={[['in', 'out', 'in', 'out'], ['out']]} />
        </FeatureHero>
      );
      const steps = render(lang, <FeatureSteps id={id} count={4} />);
      const html =
        hero +
        steps +
        render(lang, <FeatureCards id={id} count={4} note />) +
        render(lang, <FeaturePlans id={id} />) +
        render(lang, <FeatureFaq id={id} />);
      assert.equal(html.split('<h1').length - 1, 1);
      assert.ok(!UNRESOLVED.test(html), `${id} ${lang}: ${UNRESOLVED.exec(html)?.[0]}`);
      for (const key of ['inbox', 'article'] as const) assert.ok(steps.includes(href(TEXT_LINKS[id][key], lang)), `${id} ${key}`);
    }
    for (const id of FEATURE_IDS) {
      const faq = render(lang, <FeatureFaq id={id} />);
      const url = `https://www.gensmart.co${PAGES[id][lang]}`;
      const graph = featureJsonLd(id, t[lang], lang, { url, title: 'x', description: 'y' }) as Array<Record<string, unknown>>;
      assert.deepEqual(graph.map((n) => n['@type']), ['WebPage', 'FAQPage']);
      assert.ok('about' in graph[0]!);
      const items = featureFaqItems(id, t[lang], lang);
      assert.equal(items.length, Object.keys(es.site[id].faq.items).length / 2);
      for (const i of items) assert.ok(faq.includes(renderToStaticMarkup(<>{i.answer}</>)), i.answer);
    }
  }
});

test('título con un tramo después del resaltado solo en Messenger y correo', () => {
  const after = CHANNEL_PAGE_IDS.filter((id) => 'titleAfter' in es.site[id].hero);
  assert.deepEqual(after, ['productMessenger', 'productEmail']);
});

test('chatbot y API de WhatsApp: tablas con encabezados, pasos accesibles y enlaces cruzados', () => {
  for (const lang of LANGS) {
    const chatbot =
      render(lang, <FeatureMatrix id="productWhatsappChatbot" count={4} />) +
      render(lang, <FeatureCards id="productWhatsappChatbot" count={4} links={CHATBOT_CARD_LINKS} note />) +
      render(lang, <ChatbotFlow />) +
      render(lang, <FeaturePlans id="productWhatsappChatbot" />);
    for (const key of [...CHATBOT_CARD_LINKS, 'toolWhatsappLink', 'productWhatsappApi', 'pricing'] as const) {
      assert.ok(chatbot.includes(href(key, lang)), `chatbot → ${key}`);
    }
    assert.ok(chatbot.includes(`US$${PRICING.solo.monthly}`) && chatbot.includes(`US$${PRICING.enterprise.monthly}`));

    const api =
      render(lang, <FeatureMatrix id="productWhatsappApi" count={4} firstHeader notes />) +
      render(lang, <ApiWindow />) +
      render(lang, <ApiNeed />) +
      render(lang, <ApiFlow />);
    for (const key of ['metaWhatsappPricing', 'metaWhatsappPlatform', 'productWhatsappChatbot', 'toolWhatsappLink'] as const) {
      assert.ok(api.includes(href(key, lang)), `api → ${key}`);
    }
    for (const html of [chatbot, api]) {
      assert.ok(!UNRESOLVED.test(html), UNRESOLVED.exec(html)?.[0]);
      const controls = [...html.matchAll(/aria-controls="([^"]+)"/g)].map((m) => m[1]!);
      assert.equal(new Set(controls).size, controls.length);
      for (const id of controls) assert.ok(html.includes(`id="${id}"`), id);
      assert.ok(html.includes('scope="col"') && html.includes('scope="row"'));
    }
    assert.equal(api.split('role="tablist"').length - 1, 2);
  }
});

test('canales: Centro de Canales y ChannelsStrip enlazan a la página de cada canal', () => {
  const six = ['productWhatsappChatbot', 'productInstagram', 'productMessenger', 'productTelegram', 'productEmail', 'productWebChat'];
  assert.deepEqual(CHANNEL_CARD_LINKS, six);
  for (const lang of LANGS) {
    const strip = render(lang, <ChannelsStrip label="x" />);
    assert.deepEqual([...strip.matchAll(/href="([^"]+)"/g)].map((m) => m[1]), CHANNEL_CARD_LINKS.map((k) => resolveSiteHref(k, lang)));
  }
});

test('enlaces cruzados: canal ↔ Canales ↔ coexistencia ↔ chatbot ↔ API', () => {
  const related = (id: Parameters<typeof relatedCards>[0]) => relatedCards(id).map((c) => c.to);
  for (const id of CHANNEL_PAGE_IDS) {
    assert.ok(related(id).includes('productChannels') && related(id).includes('productWhatsappChatbot'), id);
    assert.ok(!UNRESOLVED.test(render('es', <FeatureRelated id={id} />)));
  }
  const hub = ['productChannels', 'productCoexistence', ...WHATSAPP_IDS] as const;
  for (const a of hub) for (const b of hub) assert.equal(related(a).includes(b), a !== b, `${a} → ${b}`);
});

test('herramienta: un h1, aviso sin JavaScript, etiquetas, migas y JSON-LD sin tipos repetidos', () => {
  assert.deepEqual(LINK_TOOL_CRUMBS.map((c) => c.id), ['home', 'resources', null, 'toolWhatsappLink']);
  for (const lang of LANGS) {
    const html = render(lang, <LinkToolPage />);
    assert.equal(html.split('<h1').length - 1, 1);
    assert.ok(!UNRESOLVED.test(html), UNRESOLVED.exec(html)?.[0]);
    assert.match(html, /<noscript>.*JavaScript.*<\/noscript>/);
    for (const m of html.matchAll(/<(?:input|textarea)[^>]* id="([^"]+)"/g)) assert.ok(html.includes(`for="${m[1]}"`), m[1]);
    for (const key of ['productAgents', 'productCrm', 'productWhatsappChatbot', 'register'] as const) assert.ok(html.includes(href(key, lang)), key);
    // Los campos no se envían ni quedan en un formulario
    assert.ok(!/<form|<input[^>]* name=/.test(html));
    const graph = linkToolJsonLd(t[lang], lang)['@graph'] as Array<Record<string, unknown>>;
    assert.deepEqual(graph.map((n) => n['@type']), ['WebApplication', 'HowTo', 'FAQPage', 'BreadcrumbList']);
    assert.equal(graph[0]!['url'], `https://www.gensmart.co${PAGES.toolWhatsappLink[lang]}`);
    for (const i of linkToolFaqItems(t[lang], lang)) assert.ok(html.includes(renderToStaticMarkup(<>{i.answer}</>)), i.answer);
  }
});

test('whatsapp_link_generated: solo la acción, de una lista cerrada; nunca el número ni el mensaje', () => {
  assert.deepEqual(Object.keys(EVENTS.whatsapp_link_generated), ['action']);
  for (const action of ['copy', 'open', 'qr']) assert.deepEqual(cleanParams('whatsapp_link_generated', { action }), { action });
  assert.deepEqual(cleanParams('whatsapp_link_generated', { action: '573212561820' }), {});
  const g = globalThis as unknown as { window?: { dataLayer?: unknown[] } };
  const before = g.window;
  g.window = {};
  try {
    const params = { action: 'copy', phone: '573212561820', message: 'Hola', link: 'https://wa.me/573212561820' };
    track('whatsapp_link_generated', params);
    assert.deepEqual(g.window.dataLayer, [{ event: 'whatsapp_link_generated', action: 'copy' }]);
  } finally {
    g.window = before;
  }
});

test('llms.txt: las ocho páginas en los dos idiomas; nada del preview en lo que se tocó', () => {
  const llms = readFileSync(path.join(ROOT, 'public/llms.txt'), 'utf-8');
  for (const id of PAGE_IDS) for (const lang of LANGS) assert.ok(llms.includes(`(https://www.gensmart.co${PAGES[id][lang]})`), `${id} ${lang}`);
  const dirs = ['components/site/product/feature', 'components/site/tools'].flatMap((d) =>
    readdirSync(path.join(ROOT, d)).filter((f) => !f.includes('.test.')).map((f) => `${d}/${f}`)
  );
  for (const f of [...dirs, 'i18n/site/es.json', 'i18n/site/en.json', 'lib/site-links.ts', 'lib/site-routes.ts', 'public/llms.txt']) {
    assert.ok(!/dysruptia\.co|\.html\b|GENSMART-LAUNCH/.test(readFileSync(path.join(ROOT, f), 'utf-8')), f);
  }
});

test('textos corregidos: prueba sin Enterprise, traspaso desde Starter y un contacto por canal', () => {
  const old = {
    es: /todos los planes|todos tienen \{days\}|historial completo|cliente en varios canales|IA de GenSmart|dirección conectada|a tu cuenta con la|Califica cada lead/i,
    en: /every plan|all of them have a \{days\}|customer's full history|customer across channels|GenSmart AI|connected address|reach your account|every lead/i,
  };
  // En Instagram, Telegram y correo el agente no tiene cómo avisar: el traspaso lo empieza el equipo
  const flags = {
    es: /avisa|(lo )?pasa(r)? (la conversación )?a una persona|deja (el|un) resumen/,
    en: /\bflags\b|goes to a person|hands? (off|to|the conversation)|leaves (the|a) summary/,
  };
  const dicts = { es: es.site, en: en.site };
  for (const lang of LANGS) {
    const site = dicts[lang];
    for (const id of PAGE_IDS) {
      for (const value of strings([site[id], site.meta[id]])) assert.ok(!old[lang].test(value), `${id} ${lang}: ${value}`);
    }
    for (const id of ['productInstagram', 'productTelegram', 'productEmail'] as const) {
      for (const value of strings([site[id], site.meta[id]])) assert.ok(!flags[lang].test(value), `${id} ${lang}: ${value}`);
    }
    for (const id of ['productInstagram', 'productMessenger', 'productTelegram', 'productWebChat'] as const) {
      const own = featureFaqItems(id, t[lang], lang).find((i) => /intervenir|step in/.test(i.question));
      assert.match(own!.answer, /Starter/);
    }
    assert.match(featureFaqItems('productWhatsappChatbot', t[lang], lang)[4]!.answer, /Solo, Starter (y|and) Pro/);
  }
});
