import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ORGANIZATION_SAME_AS, SITE_LINKS } from './site-links';

test('web-84: sameAs con Instagram, TikTok, YouTube, Facebook y Threads, sin X', () => {
  assert.equal(ORGANIZATION_SAME_AS.length, 5);
  assert.ok(ORGANIZATION_SAME_AS.includes('https://www.facebook.com/gensmart.co'));
  assert.ok(ORGANIZATION_SAME_AS.includes('https://www.threads.com/@gensmart.co'));
  for (const url of ORGANIZATION_SAME_AS) assert.ok(!/x\.com|twitter\.com|gensmartai/.test(url), url);
});

test('web-84: enlaces de Threads y Facebook', () => {
  assert.equal(SITE_LINKS.socialThreads.href, 'https://www.threads.com/@gensmart.co');
  assert.equal(SITE_LINKS.socialFacebook.href, 'https://www.facebook.com/gensmart.co');
});
