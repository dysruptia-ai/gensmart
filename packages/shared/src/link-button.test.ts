import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowedLinkUrl, linkButtonConfigErrors, linkButtonText, parseAllowedLink } from './link-button';

const LIST = ['https://baulito.co/productos/'];

test('URL permitida y no permitida', () => {
  assert.equal(allowedLinkUrl('https://baulito.co/productos/', LIST), 'https://baulito.co/productos/');
  assert.equal(allowedLinkUrl('https://baulito.co/productos/baul-grande?talla=m', LIST), 'https://baulito.co/productos/baul-grande?talla=m');
  assert.equal(allowedLinkUrl('https://baulito.co/carrito', LIST), null);
  assert.equal(allowedLinkUrl('https://otra-tienda.com/productos/', LIST), null);
  // una URL completa es de ese host exacto, no de sus subdominios
  assert.equal(allowedLinkUrl('https://tienda.baulito.co/productos/', LIST), null);
  // /productos no deja pasar /productosfalsos
  assert.equal(allowedLinkUrl('https://baulito.co/productosfalsos', ['https://baulito.co/productos']), null);
});

test('dominio: incluye subdominios y rutas, nunca un host que solo lo contiene', () => {
  const list = ['baulito.co'];
  assert.equal(allowedLinkUrl('https://baulito.co/', list), 'https://baulito.co/');
  assert.equal(allowedLinkUrl('https://tienda.baulito.co/x/y', list), 'https://tienda.baulito.co/x/y');
  assert.equal(allowedLinkUrl('https://BAULITO.CO./x', list), 'https://baulito.co./x');
  assert.equal(allowedLinkUrl('https://baulito.co.evil.com/', list), null);
  assert.equal(allowedLinkUrl('https://evilbaulito.co/', list), null);
  // https://baulito.co sin ruta vale como dominio
  assert.equal(allowedLinkUrl('https://www.baulito.co/a', ['https://baulito.co']), 'https://www.baulito.co/a');
});

test('http://, credenciales, puertos raros y otros esquemas: rechazados', () => {
  const list = ['baulito.co'];
  assert.equal(allowedLinkUrl('http://baulito.co/productos/', list), null);
  assert.equal(allowedLinkUrl('https://user:pass@baulito.co/', list), null);
  assert.equal(allowedLinkUrl('https://baulito.co@evil.com/', list), null);
  assert.equal(allowedLinkUrl('https://baulito.co:8443/', list), null);
  assert.equal(allowedLinkUrl('https://baulito.co:443/x', list), 'https://baulito.co/x');
  assert.equal(allowedLinkUrl('javascript:alert(1)//baulito.co', list), null);
  assert.equal(allowedLinkUrl('baulito.co/productos', list), null);
  // la lista tampoco acepta entradas inseguras
  assert.equal(parseAllowedLink('http://baulito.co'), null);
  assert.equal(parseAllowedLink('https://127.0.0.1/'), null);
  assert.equal(parseAllowedLink('localhost'), null);
  assert.equal(parseAllowedLink('baulito.co:8080'), null);
  assert.deepEqual(parseAllowedLink('*.baulito.co'), { kind: 'domain', host: 'baulito.co' });
  assert.equal(allowedLinkUrl('https://baulito.co/', ['http://baulito.co']), null);
});

test('texto del botón: más de 20 caracteres se recorta; vacío usa el por defecto', () => {
  assert.equal(linkButtonText('Ver todo el catálogo completo', 'Compra aquí'), 'Ver todo el catálogo');
  assert.equal(Array.from(linkButtonText('Ver todo el catálogo completo', 'x')).length <= 20, true);
  assert.equal(linkButtonText(undefined, 'Compra aquí'), 'Compra aquí');
  assert.equal(linkButtonText('   ', 'Compra aquí'), 'Compra aquí');
  assert.equal(linkButtonText('  Ver   catálogo ', 'Compra aquí'), 'Ver catálogo');
});

test('configuración: errores', () => {
  assert.deepEqual(linkButtonConfigErrors({ defaultButtonText: 'Compra aquí', allowedLinks: LIST }), []);
  assert.deepEqual(linkButtonConfigErrors({ defaultButtonText: '', allowedLinks: [] }), ['buttonText', 'allowedLinks']);
  assert.deepEqual(linkButtonConfigErrors({ defaultButtonText: 'x'.repeat(21), allowedLinks: ['http://a.co'] }), ['buttonText', 'allowedLinkInvalid']);
});

// web-81b: forma legible de cada dominio y aviso de letras de otro alfabeto
test('describeAllowedLinks: punycode a Unicode, comodín y alfabeto', async () => {
  const { describeAllowedLinks, hostToUnicode, hostHasNonLatinLetters } = await import('./link-button');
  assert.equal(hostToUnicode('xn--mnchen-3ya.de'), 'münchen.de');
  assert.equal(hostToUnicode('xn--80ak6aa92e.com'), 'аррӏе.com'); // «apple» con letras cirílicas
  assert.equal(hostToUnicode('xn--bcher-kva.example'), 'bücher.example');
  assert.equal(hostToUnicode('xn--zz.com'), 'xn--zz.com', 'si no decodifica, queda como está');
  assert.equal(hostHasNonLatinLetters('münchen.de'), false);
  assert.equal(hostHasNonLatinLetters('españa.co'), false);
  assert.equal(hostHasNonLatinLetters('аррӏе.com'), true);
  assert.equal(hostHasNonLatinLetters('baulito.co'), false);

  const d = describeAllowedLinks(['baulito.co', '*.tienda.co', 'xn--80ak6aa92e.com', 'https://bücher.example/x/', 'http://malo.co', '']);
  assert.deepEqual(
    d.map((x) => [x.entry, x.host, x.unicodeHost, x.wildcard, x.otherScript]),
    [
      ['baulito.co', 'baulito.co', 'baulito.co', false, false],
      ['*.tienda.co', 'tienda.co', 'tienda.co', true, false],
      ['xn--80ak6aa92e.com', 'xn--80ak6aa92e.com', 'аррӏе.com', false, true],
      ['https://bücher.example/x/', 'xn--bcher-kva.example', 'bücher.example', false, false],
    ]
  );
  // escrito en Unicode con letras cirílicas: también avisa
  assert.equal(describeAllowedLinks(['аррӏе.com'])[0]!.otherScript, true);
});
