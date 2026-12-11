import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  injectContactVariables,
  contactPhoneFromConversation,
  PREVIEW_CONTACT_PHONE,
  CONTACT_VALUE_UNAVAILABLE,
  CONTACT_VALUES_HEADING,
  buildContactValuesBlock,
  findContactVariablesUsed,
} from './contact-variables';

const PROMPT =
  'Tel: {{contacto.telefono}} / {{contact.phone}}. Cupón VIDEO-{{contacto.telefono_ultimos4}} o VIDEO-{{contact.phone_last4}}.';

test('WhatsApp: reemplaza las cuatro variables con wa_from', () => {
  const phone = contactPhoneFromConversation('whatsapp', { wa_from: '573157654321' });
  assert.equal(
    injectContactVariables(PROMPT, { phone }),
    'Tel: 573157654321 / 573157654321. Cupón VIDEO-4321 o VIDEO-4321.'
  );
});

test('número con menos de 4 dígitos devuelve lo que haya', () => {
  assert.equal(injectContactVariables('{{contact.phone_last4}}', { phone: '57' }), '57');
  assert.equal(injectContactVariables('{{contacto.telefono_ultimos4}}', { phone: '123' }), '123');
});

test('canal web (u otro, o sin wa_from): no disponible', () => {
  const web = contactPhoneFromConversation('web', { wa_from: '573157654321' });
  assert.equal(web, null);
  assert.equal(contactPhoneFromConversation('whatsapp', {}), null);
  assert.equal(contactPhoneFromConversation('whatsapp', null), null);
  assert.equal(
    injectContactVariables('{{contacto.telefono}} {{contact.phone_last4}}', { phone: web }),
    `${CONTACT_VALUE_UNAVAILABLE} ${CONTACT_VALUE_UNAVAILABLE}`
  );
});

test('prompt sin variables queda igual byte a byte', () => {
  const p = 'Hola {{nombre}}\n  {{ contact.phone }} {{contacto.email}} {{config.tono}} ✓';
  assert.equal(injectContactVariables(p, { phone: '573001234567' }), p);
  assert.equal(injectContactVariables('', { phone: '573001234567' }), '');
});

test('{{config.x}} no se toca', () => {
  assert.equal(
    injectContactVariables('{{config.x}} {{contact.phone}}', { phone: '573001234567' }),
    '{{config.x}} 573001234567'
  );
});

test('vista previa usa el número de ejemplo', () => {
  assert.equal(PREVIEW_CONTACT_PHONE, '573001234567');
  assert.equal(
    injectContactVariables('{{contact.phone}} {{contacto.telefono_ultimos4}}', { phone: PREVIEW_CONTACT_PHONE }),
    '573001234567 4567'
  );
});

// web-76d: valores por conversación, sin reemplazar el texto
test('buildContactValuesBlock: solo las variables usadas, con el nombre que se usó, sin repetir', () => {
  const prompt = 'Cupón {{contact.phone_last4}} y otra vez {{contact.phone_last4}}; {{config.x}}';
  const block = buildContactValuesBlock(prompt, { phone: '573001234567' })!;
  assert.deepEqual(findContactVariablesUsed(prompt), ['{{contact.phone_last4}}']);
  assert.ok(block.startsWith(CONTACT_VALUES_HEADING));
  assert.ok(block.endsWith('- {{contact.phone_last4}} = 4567'));
  assert.ok(!block.includes('{{contacto.telefono}}') && !block.includes('config'));
  assert.equal(buildContactValuesBlock('Hola {{config.x}}', { phone: '573001234567' }), null);
  assert.ok(buildContactValuesBlock('{{contacto.telefono}}', { phone: null })!.endsWith(`= ${CONTACT_VALUE_UNAVAILABLE}`));
});
