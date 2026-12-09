/**
 * web-72: la barra de prueba del dueño socio aprobado (prueba de Pro) y la de siempre para los demás.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { translate } from '../../../lib/translate';
import { isPartnerTrial, trialMessageKey } from './TrialNotice';

const dict = (l: string) => JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'i18n', 'app', `${l}.json`), 'utf8')) as Record<string, unknown>;
const text = (l: 'es' | 'en', days: number, partner: boolean) =>
  translate({ current: dict(l), fallback: dict('en') }, l, trialMessageKey(days, partner), { n: days });

test('solo el dueño socio aprobado con prueba de Pro (y no subcuenta) ve la barra de socio', () => {
  assert.equal(isPartnerTrial('owner', 'approved', 'pro', false), true);
  for (const status of ['applied', 'rejected', 'suspended', undefined]) assert.equal(isPartnerTrial('owner', status, 'pro', false), false);
  assert.equal(isPartnerTrial('admin', 'approved', 'pro', false), false);
  assert.equal(isPartnerTrial('member', 'approved', 'pro', false), false);
  assert.equal(isPartnerTrial('owner', 'approved', 'starter', false), false);
  assert.equal(isPartnerTrial('owner', 'approved', 'pro', true), false);
});

test('textos de la barra de socio en ES y EN, con singular y hoy', () => {
  assert.equal(text('es', 15, true), 'Tu prueba de Pro termina en 15 días. Tu agente de demo sigue incluido. Elige un plan si también quieres usar GenSmart en tu negocio.');
  assert.equal(text('es', 1, true), 'Tu prueba de Pro termina en 1 día. Tu agente de demo sigue incluido. Elige un plan si también quieres usar GenSmart en tu negocio.');
  assert.equal(text('es', 0, true), 'Tu prueba de Pro termina hoy. Tu agente de demo sigue incluido. Elige un plan si también quieres usar GenSmart en tu negocio.');
  assert.equal(text('en', 15, true), 'Your Pro trial ends in 15 days. Your demo agent stays included. Choose a plan if you also want to use GenSmart in your business.');
  assert.equal(text('en', 1, true), 'Your Pro trial ends in 1 day. Your demo agent stays included. Choose a plan if you also want to use GenSmart in your business.');
  assert.equal(text('en', 0, true), 'Your Pro trial ends today. Your demo agent stays included. Choose a plan if you also want to use GenSmart in your business.');
  // Los demás: la barra de siempre
  assert.equal(text('es', 15, false), 'Tu prueba gratis termina en 15 días. Elige un plan para que tus agentes sigan respondiendo.');
  assert.equal(text('en', 0, false), 'Your free trial ends today. Choose a plan so your agents keep answering.');
});
