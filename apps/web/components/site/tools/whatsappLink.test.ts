/** web-108: número, link y QR de la herramienta "Link de WhatsApp". */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MESSAGE_MAX, isValidPhone, normalizePhone, qrFileName, qrPng, whatsappLink } from './whatsappLink';

test('normalizePhone: deja solo dígitos', () => {
  for (const raw of ['+57 321 256 1820', '57-321-256-1820', '(57) 321.256.1820', '0057 321 256 1820', ' 573212561820\n']) {
    assert.equal(normalizePhone(raw), '573212561820', raw);
  }
  assert.equal(normalizePhone('hola'), '');
});

test('isValidPhone: de 8 a 15 dígitos y sin cero inicial', () => {
  for (const ok of ['12345678', '573212561820', '123456789012345']) assert.ok(isValidPhone(ok), ok);
  for (const bad of ['', '1234567', '1234567890123456', '03212561820', '+573212561820']) assert.ok(!isValidPhone(bad), bad);
});

test('whatsappLink: sin mensaje, con mensaje y con caracteres especiales', () => {
  const base = 'https://wa.me/573212561820';
  assert.equal(whatsappLink('573212561820', ''), base);
  assert.equal(whatsappLink('573212561820', '  \n '), base);
  assert.equal(whatsappLink('573212561820', 'Hola mundo'), `${base}?text=Hola%20mundo`);
  const text = '¡Hola! ¿Tienen café & té? 100% #1 + 😀\nSegunda línea';
  const link = whatsappLink('573212561820', text);
  assert.ok(link.includes('%C3%A9') && link.includes('%26') && link.includes('%23') && link.includes('%2B') && link.includes('%0A'));
  assert.equal(new URL(link).searchParams.get('text'), text);
});

test('whatsappLink: un emoji cortado por el límite no rompe el link', () => {
  assert.equal(whatsappLink('573212561820', 'Hola 😀'.slice(0, -1)), 'https://wa.me/573212561820?text=Hola');
});

test('qrPng: PNG cuadrado de al menos 1024 px; null si el link no cabe', async () => {
  const png = await qrPng(whatsappLink('573212561820', 'Hola, quiero información ñ 😀'));
  assert.ok(png?.startsWith('data:image/png;base64,'));
  const bytes = Buffer.from(png!.split(',')[1]!, 'base64');
  assert.equal(bytes.subarray(1, 4).toString('latin1'), 'PNG');
  assert.ok(bytes.readUInt32BE(16) >= 1024);
  assert.equal(bytes.readUInt32BE(16), bytes.readUInt32BE(20));
  // El peor caso del campo (300 caracteres que ocupan 9 al codificarse) todavía cabe
  assert.notEqual(await qrPng(whatsappLink('573212561820', '中'.repeat(MESSAGE_MAX))), null);
  assert.equal(await qrPng(whatsappLink('573212561820', 'a'.repeat(3000))), null);
  assert.equal(qrFileName('573212561820'), 'link-whatsapp-573212561820.png');
});
