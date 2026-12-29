/** web-109: 11 artículos nuevos, WhatsApp en el pie, enlaces definitivos y textos al día con el producto. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import en from '@/i18n/site/en.json';
import es from '@/i18n/site/es.json';
import { blogPostJsonLd } from '@/components/site/blog/blogContent';
import { TEXT_LINKS } from '@/components/site/product/feature/featureData';
import { getAllPosts, getPostById } from '@/lib/blog';
import { blogPostRouteId } from '@/lib/blog-routes';
import { SITE_ROUTES, alternates, matchPublicPath, publicPath } from '@/lib/site-routes';
import { makeSiteT } from '@/lib/site-t';

const LANGS = ['es', 'en'] as const;
const t = { es: makeSiteT(es), en: makeSiteT(en) };
type Lang = (typeof LANGS)[number];
const ROOT = path.join(__dirname, '../..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');

/** id → slug en inglés, categoría y fecha */
const NEW_POSTS: Record<string, readonly [string, string, string]> = {
  'coexistencia-whatsapp-business-con-agente-de-ia': ['whatsapp-business-coexistence-with-an-ai-agent', 'whatsapp', '2026-12-28'],
  'seguimiento-proactivo-agente-de-ia': ['proactive-follow-up-ai-agent', 'crm', '2026-12-28'],
  'agente-de-ia-para-instagram': ['ai-agent-for-instagram', 'whatsapp', '2026-12-28'],
  'chatbot-para-facebook-messenger': ['facebook-messenger-chatbot', 'whatsapp', '2026-12-28'],
  'agente-de-ia-en-telegram': ['ai-agent-on-telegram', 'whatsapp', '2026-12-28'],
  'responder-correos-con-ia': ['answer-emails-with-ai', 'whatsapp', '2026-12-28'],
  'chat-web-con-ia-para-tu-sitio': ['ai-web-chat-for-your-website', 'whatsapp', '2026-12-28'],
  'omnicanalidad-que-es': ['what-is-omnichannel', 'whatsapp', '2026-12-14'],
  'que-es-whatsapp-business': ['what-is-whatsapp-business', 'whatsapp', '2026-12-14'],
  'mensajes-automaticos-whatsapp-business': ['whatsapp-business-automatic-messages', 'whatsapp', '2026-12-14'],
  'venta-cruzada-por-whatsapp': ['cross-selling-on-whatsapp', 'crm', '2026-12-14'],
};

function post(id: string, lang: Lang) {
  const found = getPostById(id, lang);
  assert.ok(found, `${id} (${lang})`);
  return found;
}

test('los 11 artículos: par ES/EN, categoría, fecha, portada, SEO y rutas', () => {
  for (const [id, [enSlug, category, date]] of Object.entries(NEW_POSTS)) {
    const route = SITE_ROUTES[blogPostRouteId(id)];
    assert.deepEqual(route.paths, { es: `/blog/${id}`, en: `/en/blog/${enSlug}` });
    assert.deepEqual(Object.keys(alternates(route.id)).sort(), ['en', 'es', 'x-default']);
    for (const lang of LANGS) {
      const p = post(id, lang);
      assert.equal(p.category, category);
      assert.equal(p.date, date);
      // web-110 actualizó estos dos artículos
      assert.equal(p.updated, ['seguimiento-proactivo-agente-de-ia', 'omnicanalidad-que-es'].includes(id) ? '2026-12-29' : date);
      assert.ok((p.seoTitle ?? '').length <= 60 && (p.seoDescription ?? '').length <= 155 && p.seoDescription, `${id} ${lang}`);
      assert.ok(existsSync(path.join(ROOT, 'public', p.cover)), p.cover);
      assert.ok(p.faq.length >= 3, `${id} ${lang}: ${p.faq.length} preguntas`);
    }
    assert.equal(post(id, 'es').faq.length, post(id, 'en').faq.length, id);
  }
});

test('JSON-LD: un BlogPosting, un FAQPage y las migas, sin tipos repetidos', () => {
  for (const id of Object.keys(NEW_POSTS)) {
    for (const lang of LANGS) {
      const types = JSON.stringify(blogPostJsonLd(post(id, lang), lang, t[lang])).match(/"@type":"(BlogPosting|FAQPage|BreadcrumbList)"/g) ?? [];
      assert.deepEqual([...types].sort(), ['"@type":"BlogPosting"', '"@type":"BreadcrumbList"', '"@type":"FAQPage"'], `${id} ${lang}`);
    }
  }
});

test('las preguntas con sección propia no se mezclan con los subtítulos que terminan en "?"', () => {
  const p = post('coexistencia-whatsapp-business-con-agente-de-ia', 'es');
  assert.equal(p.faq[0]?.question, '¿Tengo que cambiar de número?');
  assert.ok(!p.faq.some((f) => f.question.includes('¿Qué problema resuelve')));
  // Los artículos anteriores siguen con sus preguntas en `h2`
  assert.ok(getAllPosts('es').filter((x) => !(x.id in NEW_POSTS)).some((x) => x.faq.length >= 2));
});

test('todos los enlaces de los artículos van a páginas del registro, en su idioma', () => {
  let links = 0;
  for (const lang of LANGS) {
    for (const p of getAllPosts(lang)) {
      const html = `${p.htmlBefore}${p.htmlAfter}`;
      assert.doesNotMatch(html, /dysruptia\.co|\.html"/, `${p.id} ${lang}`);
      for (const [, href = ''] of html.matchAll(/<a href="(\/[^"]*)"/g)) {
        assert.equal(matchPublicPath(href)?.lang, lang, `${p.id} ${lang}: ${href}`);
        links += 1;
      }
    }
  }
  assert.ok(links > 60);
});

test('la barra del medio nunca queda entre un título y su texto', () => {
  for (const lang of LANGS) {
    for (const p of getAllPosts(lang)) assert.doesNotMatch(p.htmlBefore.trim(), /<\/h[23]>$/, `${p.id} ${lang}`);
  }
});

test('enlaces definitivos de las páginas de producto a su artículo', () => {
  const expected = {
    productCoexistence: 'coexistencia-whatsapp-business-con-agente-de-ia',
    productFollowUp: 'seguimiento-proactivo-agente-de-ia',
    productInstagram: 'agente-de-ia-para-instagram',
    productMessenger: 'chatbot-para-facebook-messenger',
    productTelegram: 'agente-de-ia-en-telegram',
    productEmail: 'responder-correos-con-ia',
    productWebChat: 'chat-web-con-ia-para-tu-sitio',
  } as const;
  for (const [page, id] of Object.entries(expected)) {
    assert.equal(TEXT_LINKS[page as keyof typeof expected].article, blogPostRouteId(id));
  }
  assert.doesNotMatch(read('components/site/product/feature/featureData.ts'), /PROVISIONAL/);
});

test('WhatsApp salió del encabezado y es el último ícono del pie', () => {
  assert.doesNotMatch(read('components/site/SiteHeader/SiteHeader.tsx'), /whatsapp/i);
  assert.doesNotMatch(read('components/site/SiteHeader/SiteHeader.module.css'), /\.whatsapp/i);
  assert.doesNotMatch(read('components/site/SiteHeader/breakpoints.ts'), /WHATSAPP/);
  assert.match(read('components/site/SiteFooter/SiteFooter.tsx'), /track\('whatsapp_click', \{ location: 'footer' \}\)/);
  // `next/font` no carga fuera de Next, así que se revisa la lista y no el pie pintado
  const footer = read('components/site/SiteFooter/SiteFooter.tsx');
  const socials = footer.slice(footer.indexOf('const SOCIALS'), footer.indexOf('];', footer.indexOf('const SOCIALS')));
  const order = [...socials.matchAll(/to: '(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual(order.slice(-2), ['socialThreads', 'whatsapp']);
  assert.match(socials, /to: 'whatsapp', name: 'WhatsApp', icon: <FaWhatsapp/);
  for (const dict of [es, en]) assert.ok(!('whatsapp' in dict.site.nav) && dict.site.footer.socialLabel.includes('{name}'));
});

test('ningún texto dice que el agente no mueve citas, no recuerda o no hace seguimiento', () => {
  const old =
    /no (cancela|cambia|mueve) ni (cancela|cambia|mueve|reprograma)|no escribe primero|(ni|no) (manda|envía) recordatorios|no hace seguimiento por su cuenta|does not (cancel|change|move) or (cancel|change|move|reschedule)|not write first|(does not|or) send reminders\.|not start conversations on its own/i;
  const files = LANGS.flatMap((lang) => [
    `i18n/site/${lang}.json`,
    ...readdirSync(path.join(ROOT, 'content/blog', lang)).map((f) => `content/blog/${lang}/${f}`),
  ]);
  for (const file of [...files, 'components/site/docs/docsData.ts', 'public/llms.txt']) {
    // Las preguntas ("Does it write first or send reminders?") sí pueden llevar esas palabras
    assert.doesNotMatch(read(file), old, file);
  }
  for (const lang of LANGS) {
    const text = lang === 'es' ? /^No\. .*Pro y Enterprise/ : /^No\. .*Pro and Enterprise/;
    assert.match((lang === 'es' ? es : en).site.teams.teamCollections.faq.q1.answer, text);
  }
});

test('llms.txt lista los 22 artículos con su URL pública', () => {
  const llms = read('public/llms.txt');
  for (const id of Object.keys(NEW_POSTS)) {
    for (const lang of LANGS) assert.ok(llms.includes(`(https://www.gensmart.co${publicPath(blogPostRouteId(id), lang)})`), `${id} ${lang}`);
  }
});

test('sin enlaces al preview ni a `.html` en el sitio', () => {
  const skip = new Set(['node_modules', '.next', '.next-e2e']);
  const bad: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (skip.has(name)) continue;
      const file = path.join(dir, name);
      if (statSync(file).isDirectory()) walk(file);
      else if (/\.(tsx?|mjs|css|json|md|txt|js)$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.tsbuildinfo')) {
        if (/https?:\/\/(www\.)?dysruptia\.co\/gensmart-preview|(href|to)=["'][^"']*\.html["']|\]\([^)]*\.html\)/.test(readFileSync(file, 'utf8'))) bad.push(file);
      }
    }
  };
  walk(ROOT);
  assert.deepEqual(bad, []);
});

test('coexistencia (anexo): la página y la guía cuentan el flujo real y la página muestra los 7 avisos', () => {
  const page = read('app/(site)/[lang]/product/whatsapp-coexistence/page.tsx');
  const docs = read('components/site/docs/docsData.ts');
  for (const dict of [es, en]) {
    const c = dict.site.productCoexistence;
    assert.ok(page.includes(`group="know" count={${Object.keys(c.know).filter((k) => /^i\d+$/.test(k)).length}}`));
  }
  assert.match(es.site.productCoexistence.know.i2, /difusión quedan de solo lectura/);
  assert.match(en.site.productCoexistence.know.i2, /Broadcast lists become read-only/);
  assert.match(docs, /código QR o un código/);
  assert.match(docs, /QR code or a code/);
  // El artículo cuenta los mismos pasos que la guía
  const article = (lang: Lang) => {
    const p = post('coexistencia-whatsapp-business-con-agente-de-ia', lang);
    return p.htmlBefore + p.htmlAfter;
  };
  assert.match(article('es'), /campo para un número nuevo[\s\S]*código QR o un código[\s\S]*acepta los permisos/);
  assert.match(article('en'), /field for a new number[\s\S]*QR code or a code[\s\S]*accept the permissions/);
  // Los textos del panel que cita la guía
  assert.ok(docs.includes('“no había contactos para importar”') && docs.includes('“there were no contacts to import”'));
});

test('artículo anterior de Instagram: sin aviso del agente ni historial entre canales', () => {
  const id = 'responder-mensajes-directos-de-instagram-con-un-agente';
  assert.doesNotMatch(post(id, 'es').htmlBefore + post(id, 'es').htmlAfter, /El agente avisa|ve todo lo anterior/);
  assert.doesNotMatch(post(id, 'en').htmlBefore + post(id, 'en').htmlAfter, /The agent flags it|sees everything before/);
});
