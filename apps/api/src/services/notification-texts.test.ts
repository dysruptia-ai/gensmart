/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/**
 * web-72: las notificaciones de la campana salen en el idioma de quien las recibe.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  deletionNotExecutedText,
  deletionScheduledText,
  dropiCapText,
  handoffOffHoursText,
  handoffText,
  highScoreLeadText,
  subscriptionPausedText,
  usage100Text,
  usage80Text,
  whatsappMetaCostText,
} from './notification-texts';
import { notificationLanguage } from './notification.service';

test('notificationLanguage: es / es-CO → es; lo demás → en', () => {
  assert.equal(notificationLanguage('es'), 'es');
  assert.equal(notificationLanguage('es-CO'), 'es');
  assert.equal(notificationLanguage('en'), 'en');
  assert.equal(notificationLanguage(null), 'en');
  assert.equal(notificationLanguage('pt'), 'en');
});

test('lead con puntaje alto en ES y EN (el resumen se deja tal cual)', () => {
  assert.deepEqual(highScoreLeadText('es', 9, 'Quiere el plan Pro para su tienda', 'Plan Pro'), {
    title: 'Lead con puntaje alto: Quiere el plan Pro para su tienda',
    message: 'El contacto obtuvo 9/10. Servicio: Plan Pro',
  });
  assert.deepEqual(highScoreLeadText('en', 8, '', 'unknown'), {
    title: 'High-Score Lead: New high-value lead',
    message: 'Contact scored 8/10. Service: unknown',
  });
  assert.equal(highScoreLeadText('es', 8, null, 'unknown').message, 'El contacto obtuvo 8/10. Servicio: sin identificar');
  assert.equal(highScoreLeadText('es', 9, 'x'.repeat(80), 's').title.length, 'Lead con puntaje alto: '.length + 50);
});

test('cada texto tiene ES y EN distintos y sin vacíos', () => {
  const pairs = [
    (l: 'es' | 'en') => subscriptionPausedText(l, 'trial_expired'),
    (l: 'es' | 'en') => subscriptionPausedText(l, 'subscription_cancelled'),
    (l: 'es' | 'en') => handoffOffHoursText(l, 'resumen'),
    (l: 'es' | 'en') => handoffText(l, 'Ana', 'resumen'),
    (l: 'es' | 'en') => usage80Text(l, 800, 1000),
    (l: 'es' | 'en') => usage100Text(l, 1000),
    whatsappMetaCostText,
    (l: 'es' | 'en') => dropiCapText(l, 'agent_cap'),
    (l: 'es' | 'en') => dropiCapText(l, 'phone_cap'),
    (l: 'es' | 'en') => dropiCapText(l, 'network_cap'),
    (l: 'es' | 'en') => dropiCapText(l, 'conversation_cap'),
    deletionNotExecutedText,
    (l: 'es' | 'en') => deletionScheduledText(l, new Date('2027-01-15T12:00:00Z')),
  ];
  for (const f of pairs) {
    const es = f('es');
    const en = f('en');
    assert.ok(es.title && es.message && en.title && en.message);
    assert.notEqual(es.title, en.title);
  }
  assert.match(deletionScheduledText('es', new Date('2027-01-15T12:00:00Z')).message, /15 de enero de 2027/);
  assert.match(deletionScheduledText('en', new Date('2027-01-15T12:00:00Z')).message, /January 15, 2027/);
});

test('las notificaciones a toda la organización pasan `localized` (no texto fijo)', () => {
  const src = (p: string): string => readFileSync(join(__dirname, '..', p), 'utf8');
  const expectations: Array<[string, RegExp]> = [
    ['workers/scoring.worker.ts', /localized: \(lang\) => highScoreLeadText\(/],
    ['index.ts', /localized: \(lang\) => subscriptionPausedText\(lang, 'trial_expired'\)/],
    ['services/stripe.service.ts', /localized: \(lang\) => subscriptionPausedText\(lang, 'subscription_cancelled'\)/],
    ['services/human-handoff.service.ts', /localized: \(lang\) => handoffOffHoursText\(/],
    ['services/human-handoff.service.ts', /localized: \(lang\) => handoffText\(/],
    ['services/usage.service.ts', /localized: \(lang\) => usage80Text\(/],
    ['services/usage.service.ts', /localized: \(lang\) => usage100Text\(/],
    ['services/usage.service.ts', /localized: whatsappMetaCostText/],
    ['services/dropi-sales/service.ts', /localized: \(lang\) => dropiCapText\(/],
  ];
  for (const [file, re] of expectations) assert.match(src(file), re, file);
  assert.doesNotMatch(src('workers/scoring.worker.ts'), /`High-Score Lead:/);
});

test('web-72: la solicitud de socio llega a hello@gensmart.co con Reply-To de quien pide', async () => {
  const { sendApplicationEmails } = await import('./partner.service');
  const { CONTACT_RECIPIENT } = await import('./contact-sales.service');
  assert.equal(CONTACT_RECIPIENT, 'hello@gensmart.co');
  const sent: Array<{ subject: string; html: string; replyTo?: string }> = [];
  const input = { displayName: 'Agencia Uno', country: 'co', website: '', promotionPlan: 'Lo ofrezco a mis clientes', language: 'es' as const, acceptTerms: true as const };
  await sendApplicationEmails(input, { email: 'socia@example.com', name: 'Socia' }, 'AGEN-ABCD', {
    sendInternal: async (m) => void sent.push(m),
    sendConfirmation: async () => undefined,
  });
  assert.equal(sent[0]?.replyTo, 'socia@example.com');
  for (const f of ['routes/partners.ts', 'services/partner-signup.service.ts']) {
    assert.match(readFileSync(join(__dirname, '..', f), 'utf8'), /to: CONTACT_RECIPIENT, [^\n]*replyTo: mail\.replyTo/, f);
  }
});
