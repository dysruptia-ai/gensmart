import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROMO_NOTICE_MAX, promoCodeForNotice, promoOutcome, signupPromoFlag } from './signupPromo';

test('sin código → none; con código y promoApplied → applied', () => {
  assert.equal(promoOutcome('', true), 'none');
  assert.equal(promoOutcome('   ', false), 'none');
  assert.equal(promoOutcome(undefined, undefined), 'none');
  assert.equal(promoOutcome('VALIDO10', true), 'applied');
});

test('código inválido por enlace o escrito a mano → invalid (correo y Google)', () => {
  assert.equal(promoOutcome('INVENTADO123', false), 'invalid');
  // Google: la API vieja no mandaba promoApplied → nunca cuenta como aplicado
  assert.equal(promoOutcome('A_MANO', undefined), 'invalid');
});

test('sign_up promo: yes solo con confirmación de la API o ?promo= aceptado', () => {
  assert.equal(signupPromoFlag('invalid', undefined), false);
  assert.equal(signupPromoFlag('none', null), false);
  assert.equal(signupPromoFlag('applied', undefined), true);
  assert.equal(signupPromoFlag('invalid', 'NAVIDAD25'), true);
});

test('el código del aviso se recorta a 40 caracteres', () => {
  assert.equal(promoCodeForNotice('  ABC  '), 'ABC');
  const long = 'X'.repeat(100);
  assert.equal(promoCodeForNotice(long), `${'X'.repeat(PROMO_NOTICE_MAX)}…`);
  assert.equal(promoCodeForNotice('<script>'), '<script>'); // React lo escapa al pintar
});
