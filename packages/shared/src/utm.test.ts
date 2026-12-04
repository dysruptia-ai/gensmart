import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UTM, UTM_VALUE, utmQuery, withUtmTag } from './utm';

test('todos los valores de UTM: minúsculas, guiones, sin tildes', () => {
  const values = [
    UTM.platformEmail.source,
    UTM.platformEmail.medium,
    ...Object.values(UTM.platformEmail.campaigns),
    UTM.newsletter.source,
    UTM.newsletter.medium,
    UTM.widget.source,
    UTM.widget.medium,
    ...Object.values(UTM.widget.campaigns),
  ];
  for (const v of values) assert.match(v, UTM_VALUE, v);
  for (const bad of ['Guia', 'guia_pymes', 'guía', '-a', 'a--b', '']) assert.doesNotMatch(bad, UTM_VALUE, bad);
});

test('utmQuery y withUtmTag (antes del #, con ? o &)', () => {
  assert.equal(
    utmQuery({ source: 'widget', medium: 'referral', campaign: 'powered-by', content: 'flores ana&co' }),
    'utm_source=widget&utm_medium=referral&utm_campaign=powered-by&utm_content=flores%20ana%26co'
  );
  assert.equal(
    withUtmTag('https://x.co/a?b=1#h', { source: 'newsletter', medium: 'email', campaign: 'c1' }),
    'https://x.co/a?b=1&utm_source=newsletter&utm_medium=email&utm_campaign=c1#h'
  );
});
