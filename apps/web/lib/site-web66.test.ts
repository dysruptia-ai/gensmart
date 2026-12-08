import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHRISTMAS_PROMO, PARTNER_PROGRAM, PLAN_LIMITS } from '@gensmart/shared';
import es from '../i18n/site/es.json';
import en from '../i18n/site/en.json';
import { makeSiteT } from './site-t';
import { SITE_ANNOUNCEMENT, announcementCopy, isAnnouncementActive, promoGateScript, shouldPrerenderAnnouncement, type SiteAnnouncement } from './site-announcement';
import { promoRegisterHref } from './site-links';
import { faqItems, planFeatures } from '../components/site/pricing/pricingData';
import { programValues } from '../components/site/partners/partnersData';

const t = { es: makeSiteT(es), en: makeSiteT(en) };
const withCode = (promoCode: string): SiteAnnouncement => ({ ...SITE_ANNOUNCEMENT, promoCode });

test('anuncio (web-66b): sin código no hay barra; antes del 10 de diciembre no; dentro sí; desde el 16 de enero no', () => {
  const start = Date.parse(CHRISTMAS_PROMO.startsAt);
  const end = Date.parse(CHRISTMAS_PROMO.endsAt);
  assert.equal(start, Date.parse('2026-12-10T05:00:00Z'), 'inicio: 10 de diciembre de 2026 00:00 en Bogotá');
  assert.equal(end, Date.parse('2027-01-16T05:00:00Z'), 'fin: 15 de enero de 2027 23:59 en Bogotá (exclusivo a las 00:00 del 16)');
  const dec20 = Date.parse('2026-12-20T12:00:00Z');
  assert.equal(isAnnouncementActive(withCode(''), dec20), false);
  assert.equal(isAnnouncementActive(withCode('mal código;'), dec20), false);
  assert.equal(isAnnouncementActive(withCode('NAVIDAD25'), start - 1), false);
  assert.equal(isAnnouncementActive(withCode('NAVIDAD25'), start), true);
  assert.equal(isAnnouncementActive(withCode('NAVIDAD25'), dec20), true);
  assert.equal(isAnnouncementActive(withCode('NAVIDAD25'), end - 1), true);
  assert.equal(isAnnouncementActive(withCode('NAVIDAD25'), end), false);
  // En el HTML compilado antes del inicio sí va (el script la oculta hasta el 10); después del fin, no
  assert.equal(shouldPrerenderAnnouncement(withCode('NAVIDAD25'), start - 86_400_000), true);
  assert.equal(shouldPrerenderAnnouncement(withCode('NAVIDAD25'), end), false);
  assert.equal(shouldPrerenderAnnouncement(withCode(''), dec20), false);
  assert.match(promoGateScript(withCode('NAVIDAD25'), 'gs-announce'), new RegExp(`n<${start}\\|\\|n>=${end}`));
});

test('anuncio: textos cortos y condiciones completas (ES/EN), sin Enterprise ni Black Friday', () => {
  const esCopy = announcementCopy(withCode('NAVIDAD25'), 'es');
  const enCopy = announcementCopy(withCode('NAVIDAD25'), 'en');
  assert.deepEqual([esCopy.tag, esCopy.text, esCopy.until, esCopy.cta], ['Navidad', '25% de descuento en tu primer pago', 'Hasta el 15 de enero', 'Usar el descuento']);
  assert.deepEqual([enCopy.tag, enCopy.text, enCopy.until, enCopy.cta], ['Christmas', '25% off your first payment', 'Until January 15', 'Get the discount']);
  assert.equal(esCopy.terms, 'Del 10 de diciembre de 2026 al 15 de enero de 2027. 25% en el primer pago de los planes Solo, Starter y Pro (mensual, trimestral o anual). No aplica a Enterprise.');
  assert.equal(enCopy.terms, 'From December 10, 2026 to January 15, 2027. 25% off the first payment of the Solo, Starter and Pro plans (monthly, quarterly or yearly). Does not apply to Enterprise.');
  assert.ok(!/black friday|60/i.test(JSON.stringify([esCopy, enCopy])));
  assert.equal(promoRegisterHref(' NAVIDAD25 '), '/register?promo=NAVIDAD25');
});

test('precios: subcuentas en las tarjetas con el número de PLAN_LIMITS; Solo y Starter sin línea', () => {
  assert.equal(PLAN_LIMITS.pro.subAccounts, 5);
  assert.ok(planFeatures('pro', t.es, 'es').includes('Hasta 5 subcuentas, que comparten el plan y los mensajes de tu cuenta'));
  assert.ok(planFeatures('pro', t.en, 'en').includes("Up to 5 sub-accounts that share your account's plan and messages"));
  assert.ok(planFeatures('enterprise', t.es, 'es').some((f) => f.startsWith('Subcuentas ilimitadas')));
  for (const id of ['solo', 'starter'] as const) assert.ok(!planFeatures(id, t.es, 'es').some((f) => /subcuenta/i.test(f)));
});

test('precios: 9 preguntas; la 9 es miembros y subcuentas, desde Pro, sin el plan partner', () => {
  for (const lang of ['es', 'en'] as const) {
    const items = faqItems(t[lang], lang);
    assert.equal(items.length, 9);
    assert.ok(items.every((i) => !i.question.includes('{') && !i.answer.includes('{')));
    assert.match(items[8].answer, /Pro/);
    assert.ok(!JSON.stringify(items).toLowerCase().includes('partner'));
  }
});

test('socios: el agente de demo con los números de PARTNER_PROGRAM.demoAgent', () => {
  const v = programValues(t.es, 'es');
  assert.equal(v.demoMessages, '1.000');
  const text = t.es('site.partners.benefit.demo', v);
  assert.equal(PARTNER_PROGRAM.demoAgent.messagesPerMonth, 1000);
  assert.match(text, /Pro: 1\.000 mensajes al mes, hasta 500 contactos y «Funciona con GenSmart» visible/);
  assert.match(t.en('site.partners.benefit.demo', programValues(t.en, 'en')), /Pro features: 1,000 messages per month, up to 500 contacts/);
});
