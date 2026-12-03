import { test } from 'node:test';
import assert from 'node:assert/strict';
import { partnerRefCookie, readPartnerRef, urlWithoutRef } from './partner-ref';

test('cookie gs_ref: 400 días, Lax, Secure solo en https', () => {
  assert.equal(partnerRefCookie('GENNER-4K7', true), 'gs_ref=GENNER-4K7; Max-Age=34560000; Path=/; SameSite=Lax; Secure');
  assert.ok(!partnerRefCookie('GENNER-4K7', false).includes('Secure'));
});

test('lectura: el valor válido entre otras cookies; uno inválido no sirve', () => {
  assert.equal(readPartnerRef('a=1; gs_ref=GENNER-4K7; b=2'), 'GENNER-4K7');
  assert.equal(readPartnerRef('gs_ref=hola'), null);
  assert.equal(readPartnerRef(''), null);
});

test('la URL pierde ?ref= y conserva el resto', () => {
  assert.equal(urlWithoutRef('https://www.gensmart.co/precios?ref=X-AAA&plan=pro#faq'), '/precios?plan=pro#faq');
  assert.equal(urlWithoutRef('https://www.gensmart.co/?ref=X-AAA'), '/');
});
