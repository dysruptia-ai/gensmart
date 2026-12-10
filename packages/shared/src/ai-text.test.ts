import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanHandoffSummary, knownService } from './ai-text';

test('cleanHandoffSummary quita el prefijo técnico', () => {
  assert.equal(cleanHandoffSummary('Customer message: Quiero hablar con alguien'), 'Quiero hablar con alguien');
  assert.equal(cleanHandoffSummary('  customer MESSAGE:  hola'), 'hola');
  assert.equal(cleanHandoffSummary('El cliente pide factura'), 'El cliente pide factura');
  assert.equal(cleanHandoffSummary(null), '');
});

test('knownService devuelve null para unknown o vacío', () => {
  assert.equal(knownService('unknown'), null);
  assert.equal(knownService(' Unknown '), null);
  assert.equal(knownService(''), null);
  assert.equal(knownService(undefined), null);
  assert.equal(knownService('Uniformes'), 'Uniformes');
});
