import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PARTNER_PROGRAM, PLAN_LIMITS, canBuyMessageAddons } from '@gensmart/shared';
import { DEMO_RESET_INTERVAL_MS, PARTNER_KIT_ITEMS, demoResetAvailableAt } from './partnersFormat';
import { afterLoginHref, PARTNER_HOME } from '../../auth/authForm';
import { agentPlan } from '../AgentEditor/editorFormat';
import en from '../../../i18n/app/en.json';
import es from '../../../i18n/app/es.json';

test('limpiar datos de la demo: una vez cada 24 horas', () => {
  const now = Date.UTC(2027, 0, 5, 12);
  assert.equal(demoResetAvailableAt(null, now), null);
  const recent = new Date(now - 60 * 60 * 1000).toISOString();
  assert.equal(demoResetAvailableAt(recent, now), new Date(now - 60 * 60 * 1000 + DEMO_RESET_INTERVAL_MS).toISOString());
  assert.equal(demoResetAvailableAt(new Date(now - DEMO_RESET_INTERVAL_MS - 1).toISOString(), now), null);
});

test('kit: 4 textos en ES y EN con el enlace y los días de prueba (iguales en los dos diccionarios)', () => {
  assert.deepEqual([...PARTNER_KIT_ITEMS], ['whatsapp', 'email', 'social', 'bio']);
  for (const dict of [es, en]) {
    const texts = (dict as { partners: { kit: { texts: Record<string, Record<string, string>> } } }).partners.kit.texts;
    for (const lang of ['es', 'en']) {
      for (const item of PARTNER_KIT_ITEMS) {
        const text = texts[lang]?.[item] ?? '';
        assert.ok(text.includes('{link}'), `${lang}.${item} lleva el enlace`);
        if (item !== 'bio') assert.ok(text.includes('{days}'), `${lang}.${item} usa los días de prueba`);
      }
    }
  }
  assert.deepEqual(
    (es as { partners: { kit: { texts: unknown } } }).partners.kit.texts,
    (en as { partners: { kit: { texts: unknown } } }).partners.kit.texts,
    'el socio elige el idioma del texto, sin importar el de la plataforma'
  );
});

test('al entrar: el socio que la API marca va a Socios si no pidió otra página', () => {
  assert.equal(afterLoginHref('/dashboard', 'pending', { home: true }), PARTNER_HOME);
  assert.equal(afterLoginHref('/dashboard/inbox', 'done', { home: true }), '/dashboard/inbox');
  assert.equal(afterLoginHref('/dashboard', 'done', { home: false }), '/dashboard');
  assert.equal(afterLoginHref('/dashboard', 'pending', null), '/welcome');
});

test('plan de un agente: el de demo tiene las funciones de Pro; los demás, las del plan', () => {
  assert.equal(agentPlan('solo', { partnerDemoOf: 'p1' }), PARTNER_PROGRAM.demoAgent.featuresOf);
  assert.equal(agentPlan('partner', { partnerDemoOf: 'p1' }), 'pro');
  assert.equal(agentPlan('partner', null), 'solo', 'partner no tiene agentes propios: cae en solo');
  assert.equal(agentPlan('starter', { partnerDemoOf: null }), 'starter');
  assert.ok(PARTNER_PROGRAM.demoAgent.featuresOf in PLAN_LIMITS);
});

test('Plan y facturación: "Mensajes extra" se oculta con el plan partner y vuelve con un plan pagado', () => {
  assert.equal(canBuyMessageAddons('partner'), false);
  assert.equal(canBuyMessageAddons('starter'), true);
});

test('casillas de aceptación: el nombre accesible incluye los documentos (/register y Socios)', () => {
  const reg = (d: unknown) => (d as { access: { register: Record<string, string> } }).access.register;
  for (const d of [es, en]) {
    const r = reg(d);
    assert.ok(r['termsLabel']!.includes(r['termsLink']!.trim()) && r['termsLabel']!.includes(r['privacyLink']!.trim()), r['termsLabel']);
  }
  assert.equal(reg(es)['termsLabel'], 'Acepto los Términos de uso y la Política de privacidad.');
  const join = (d: unknown) => (d as { partners: { join: Record<string, string> } }).partners.join;
  assert.equal(join(es)['termsLabel'], 'Acepto los Términos del programa de socios.');
  assert.equal(join(en)['termsLabel'], 'I accept the Partner Program Terms.');
});
