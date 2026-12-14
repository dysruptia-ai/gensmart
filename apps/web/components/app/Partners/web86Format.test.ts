/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
/** web-86: lógica pura de la pestaña Pagos del socio y del diálogo "Ver datos de pago" de Admin. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { partnerPayoutMethodSchema } from '@gensmart/shared';
import { revealRows, isPartnerPayoutFilter } from '../Admin/partnersAdminFormat';
import { bankFieldsFor, EMPTY_PAYOUT_FORM, fieldErrors, formatFileSize, homePayoutNotice, payoutMethodBody, validatePayoutForm } from './payoutFormat';

test('campos del banco según el país', () => {
  assert.deepEqual(bankFieldsFor('es'), { iban: true, accountNumber: false, aba: false, swift: 'optional' });
  assert.deepEqual(bankFieldsFor('US'), { iban: false, accountNumber: true, aba: true, swift: 'optional' });
  assert.deepEqual(bankFieldsFor('CO'), { iban: false, accountNumber: true, aba: false, swift: 'required' });
});

test('el cuerpo solo lleva los campos del método', () => {
  assert.deepEqual(payoutMethodBody({ ...EMPTY_PAYOUT_FORM, method: 'paypal', email: ' a@b.co ', iban: 'X' }), { method: 'paypal', email: 'a@b.co' });
  const us = payoutMethodBody({ ...EMPTY_PAYOUT_FORM, method: 'bank', country: 'us', iban: 'ES91', accountNumber: '123456', aba: '021000021' });
  assert.equal(us['iban'], '');
  assert.equal(us['country'], 'US');
});

test('validación del navegador = la de la API, con códigos por campo', () => {
  assert.deepEqual(validatePayoutForm({ ...EMPTY_PAYOUT_FORM, method: 'wise', email: 'malo' }), { email: 'INVALID_EMAIL' });
  assert.deepEqual(validatePayoutForm({ ...EMPTY_PAYOUT_FORM, method: 'wise', email: 'bien@wise.com' }), {});
  const us = validatePayoutForm({ ...EMPTY_PAYOUT_FORM, method: 'bank', holderName: 'Ana', bankName: 'Chase', country: 'US', accountNumber: '12a', aba: '021000022' });
  assert.deepEqual(us, { accountNumber: 'INVALID_ACCOUNT_NUMBER', aba: 'INVALID_ABA' });
  const missing = validatePayoutForm({ ...EMPTY_PAYOUT_FORM, method: 'bank' });
  assert.equal(missing.holderName, 'REQUIRED');
  assert.equal(missing.country, 'INVALID_COUNTRY');
  assert.deepEqual(fieldErrors([{ field: 'iban', code: 'INVALID_IBAN' }, { field: 'method', code: 'x' }, { field: 'email', code: 'invalid_string' }]), {
    iban: 'INVALID_IBAN',
    email: 'INVALID_EMAIL',
  });
});

test('aviso de Inicio', () => {
  assert.equal(homePayoutNotice([]), null);
  assert.deepEqual(homePayoutNotice(['missing_document', 'missing_method']), { key: 'missing_document', kind: 'warning', extra: 1 });
  assert.deepEqual(homePayoutNotice(['document_in_review']), { key: 'document_in_review', kind: 'info', extra: 0 });
  assert.deepEqual(homePayoutNotice(['document_rejected']), { key: 'document_rejected', kind: 'warning', extra: 0 });
  assert.deepEqual(homePayoutNotice(['missing_method']), { key: 'missing_method', kind: 'warning', extra: 0 });
});

test('Ver datos de pago: filas con valor y en orden', () => {
  const bank = partnerPayoutMethodSchema.parse({ method: 'bank', holderName: 'Ana', bankName: 'BBVA', country: 'ES', accountType: 'savings', iban: 'ES91 2100 0418 4502 0005 1332' });
  assert.deepEqual(revealRows(bank).map((r) => r.key), ['method', 'holderName', 'bankName', 'country', 'accountType', 'iban']);
  assert.equal(revealRows(bank).find((r) => r.key === 'iban')?.value, 'ES9121000418450200051332');
  assert.deepEqual(revealRows(partnerPayoutMethodSchema.parse({ method: 'paypal', email: 'x@y.co' })), [
    { key: 'method', value: 'paypal' },
    { key: 'email', value: 'x@y.co' },
  ]);
  assert.ok(isPartnerPayoutFilter('in_review'));
  assert.ok(!isPartnerPayoutFilter('otro'));
});

test('tamaño del archivo', () => {
  assert.equal(formatFileSize(2048, 'es'), '2 KB');
  assert.equal(formatFileSize(1.5 * 1024 * 1024, 'en'), '1.5 MB');
});
