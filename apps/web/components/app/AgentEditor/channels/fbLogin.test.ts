import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fbLoginEmbeddedSignup } from './fbLogin';
import { isFinishEvent, parseSignupMessage } from './signupEvent';
import { coexistenceErrorKey } from './coexistenceErrors';
import en from '../../../../i18n/app/en.json';
import es from '../../../../i18n/app/es.json';

type Resp = { authResponse?: { code?: string; accessToken?: string } };
function fakeFB(response: Resp) {
  const calls: Record<string, unknown>[] = [];
  return {
    calls,
    FB: {
      login(cb: (r: Resp) => void, opts: Record<string, unknown>) {
        calls.push(opts);
        cb(response);
      },
    },
  };
}

test('fbLogin sin opciones: las mismas opciones de siempre', () => {
  const { FB, calls } = fakeFB({ authResponse: { code: 'abc' } });
  let got: string | null = 'x';
  fbLoginEmbeddedSignup(FB, 'cfg-1', (c) => (got = c));
  assert.equal(got, 'abc');
  assert.deepEqual(calls[0], { config_id: 'cfg-1', response_type: 'code', override_default_response_type: true, extras: { setup: {} } });
});

test('fbLogin con responseType token: igual que antes', () => {
  const { FB, calls } = fakeFB({ authResponse: { accessToken: 'tok' } });
  let got: string | null = null;
  fbLoginEmbeddedSignup(FB, 'cfg-2', (c) => (got = c), { responseType: 'token' });
  assert.equal(got, 'tok');
  assert.deepEqual(calls[0], { config_id: 'cfg-2', response_type: 'token', override_default_response_type: true, extras: { setup: {} } });
});

test('fbLogin con featureType de coexistencia: agrega featureType y sessionInfoVersion', () => {
  const { FB, calls } = fakeFB({});
  let got: string | null = 'x';
  fbLoginEmbeddedSignup(FB, 'cfg-3', (c) => (got = c), { featureType: 'whatsapp_business_app_onboarding' });
  assert.equal(got, null);
  assert.deepEqual(calls[0], {
    config_id: 'cfg-3',
    response_type: 'code',
    override_default_response_type: true,
    extras: { setup: {}, featureType: 'whatsapp_business_app_onboarding', sessionInfoVersion: '3' },
  });
});

test('fbLogin.ts, signupEvent.ts y coexistenceErrors.ts no contienen la palabra prohibida por el SDK', () => {
  for (const f of ['fbLogin.ts', 'signupEvent.ts', 'coexistenceErrors.ts']) {
    assert.ok(!readFileSync(path.join(__dirname, f), 'utf-8').includes('async'), f);
  }
});

test('evento de coexistencia solo con waba_id: es de fin', () => {
  const evt = { origin: 'https://www.facebook.com', data: JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', data: { waba_id: '1234567890' } }) } as MessageEvent;
  const parsed = parseSignupMessage(evt);
  assert.ok(parsed);
  assert.deepEqual(parsed, { event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', waba_id: '1234567890' });
  assert.equal(isFinishEvent(parsed), true);
});

function lookup(dict: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((cur, k) => (cur && typeof cur === 'object' ? (cur as Record<string, unknown>)[k] : undefined), dict);
}

test('coexistenceErrorKey: cada código a su texto, y todos existen en es y en', () => {
  const p = 'agentEditor.channels.coexistence.errors.';
  const cases: [string | null | undefined, string][] = [
    ['NOT_ON_BUSINESS_APP', p + 'notOnBusinessApp'],
    ['AGENT_ALREADY_CONNECTED', p + 'agentAlreadyConnected'],
    ['PHONE_ALREADY_CONNECTED', p + 'phoneAlreadyConnected'],
    ['NO_WABA_SHARED', p + 'noWabaOrPhone'],
    ['NO_PHONE_FOUND', p + 'noWabaOrPhone'],
    ['CODE_EXCHANGE_FAILED', p + 'metaNotConfirmed'],
    ['INVALID_FB_TOKEN', p + 'metaNotConfirmed'],
    ['WEBHOOK_SUBSCRIBE_FAILED', p + 'webhookSubscribeFailed'],
    ['PLAN_LIMIT', 'agentEditor.channels.whatsapp.errors.planLimit'],
    ['NOT_FOUND', p + 'generic'],
    [null, p + 'generic'],
    [undefined, p + 'generic'],
  ];
  for (const [code, key] of cases) {
    assert.equal(coexistenceErrorKey(code), key, String(code));
    assert.equal(typeof lookup(en, key), 'string', key);
    assert.equal(typeof lookup(es, key), 'string', key);
  }
});
