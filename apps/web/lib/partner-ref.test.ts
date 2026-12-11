import { test } from 'node:test';
import assert from 'node:assert/strict';
import { partnerRefCookie, readPartnerRef, urlWithoutRef } from './partner-ref';

test('cookie gs_ref: 400 días, Lax, Secure solo en https', () => {
  assert.equal(partnerRefCookie('K7M2QX9PRT', true), 'gs_ref=K7M2QX9PRT; Max-Age=34560000; Path=/; SameSite=Lax; Secure');
  assert.ok(!partnerRefCookie('K7M2QX9PRT', false).includes('Secure'));
});

test('lectura: el valor válido entre otras cookies; uno inválido no sirve', () => {
  assert.equal(readPartnerRef('a=1; gs_ref=K7M2QX9PRT; b=2'), 'K7M2QX9PRT');
  assert.equal(readPartnerRef('gs_ref=hola'), null);
  assert.equal(readPartnerRef(''), null);
});

test('la URL pierde ?ref= y conserva el resto', () => {
  assert.equal(urlWithoutRef('https://www.gensmart.co/precios?ref=X-AAA&plan=pro#faq'), '/precios?plan=pro#faq');
  assert.equal(urlWithoutRef('https://www.gensmart.co/?ref=X-AAA'), '/');
});
