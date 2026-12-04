/**
 * web-65: para las pruebas que pintan componentes con `renderToStaticMarkup` (node --test + tsx):
 * un CSS Module se carga como un objeto cuyas clases son su propio nombre (`styles.row` → "row").
 * Uso: `tsx --require ./scripts/test-css-stub.cjs --test …`.
 */
require.extensions['.css'] = (module) => {
  const classes = new Proxy(
    {},
    { get: (_, key) => (key === '__esModule' || typeof key !== 'string' ? undefined : key === 'default' ? classes : key) }
  );
  module.exports = classes;
};

// Los componentes usan el JSX automático de Next; tsx compila con el clásico (React.createElement)
// eslint-disable-next-line @typescript-eslint/no-require-imports -- script CommonJS de Node (se carga con --require)
globalThis.React = require('react');
