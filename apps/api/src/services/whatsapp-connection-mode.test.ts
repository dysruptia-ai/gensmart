/* eslint-disable @typescript-eslint/no-floating-promises -- node:test registers tests at import */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { whatsappConnectionMode } from './whatsapp-connection-mode';

test('conectado con connection_mode guardado: lo devuelve', () => {
  assert.equal(whatsappConnectionMode({ connected: true, connection_mode: 'coexistence' }), 'coexistence');
  assert.equal(whatsappConnectionMode({ connected: true, connection_mode: 'cloud_api' }), 'cloud_api');
});

test('conectado sin connection_mode (conexiones anteriores): cloud_api', () => {
  assert.equal(whatsappConnectionMode({ connected: true, phone_number_id: '123456' }), 'cloud_api');
  assert.equal(whatsappConnectionMode({ connected: true, connection_mode: 'otro' }), 'cloud_api');
});

test('no conectado: null, aunque quede un connection_mode viejo', () => {
  assert.equal(whatsappConnectionMode({}), null);
  assert.equal(whatsappConnectionMode(null), null);
  assert.equal(whatsappConnectionMode({ connected: false, connection_mode: 'coexistence' }), null);
});

test('la ruta /status responde connectionMode con esta función', () => {
  const src = readFileSync(join(__dirname, '../routes/whatsapp.ts'), 'utf8');
  assert.match(src, /connectionMode: whatsappConnectionMode\(cfg\)/);
});
