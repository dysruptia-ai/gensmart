/** Comillas que se cuelan al copiar y pegar un nombre: rectas, tipográficas, angulares y acento grave. */
const EDGE_JUNK = /^[\s"'`“”‘’«»„‚]+|[\s"'`“”‘’«»„‚]+$/gu;

/** web-77: recorta espacios y comillas sueltas al inicio y al final del nombre de una subcuenta. */
export function cleanSubAccountName(name: string): string {
  return name.replace(EDGE_JUNK, '');
}
