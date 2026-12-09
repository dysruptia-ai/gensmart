/**
 * web-72: el directorio de socios dio 404 permanente en producción porque la ruta interna VENCÍA la caché
 * (`revalidateTag(tag, { expire: 0 })` + `revalidatePath`) bajo un layout con `dynamicParams = false`.
 * Estas pruebas fijan la forma de invalidar y que nada en `app/` vuelva a vencer páginas del sitio.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  DIRECTORY_REVALIDATE_PROFILE,
  directoryWarmPaths,
  invalidateDirectory,
  localOrigin,
  warmDirectory,
} from './partner-directory-revalidate';
import { DIRECTORY_CACHE_TAG } from './partner-directory';

const APP_DIR = join(__dirname, '..', 'app');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

test('invalida el tag del directorio con perfil "max" (desactualizar, nunca vencer)', () => {
  const calls: Array<[string, string]> = [];
  invalidateDirectory({ revalidateTag: (tag, profile) => calls.push([tag, profile]) });
  assert.deepEqual(calls, [[DIRECTORY_CACHE_TAG, 'max']]);
  assert.equal(DIRECTORY_REVALIDATE_PROFILE, 'max');
});

test('precalienta las dos páginas públicas en el propio servidor', async () => {
  assert.deepEqual(directoryWarmPaths(), ['/partners/directorio', '/en/partners/directory']);
  assert.equal(localOrigin(undefined), 'http://127.0.0.1:3000');
  assert.equal(localOrigin('3100'), 'http://127.0.0.1:3100');
  assert.equal(localOrigin('3000; rm'), 'http://127.0.0.1:3000');
  const asked: string[] = [];
  const fake = (async (url: string) => {
    asked.push(url);
    if (url.includes('/en/')) throw new Error('down');
    return new Response('ok');
  }) as unknown as typeof fetch;
  await warmDirectory('http://127.0.0.1:3000', fake); // un fallo no rompe nada
  assert.deepEqual(asked.sort(), [
    'http://127.0.0.1:3000/en/partners/directory',
    'http://127.0.0.1:3000/partners/directorio',
  ]);
});

test('nada en app/ vence la caché de páginas (revalidatePath o expire: 0) bajo dynamicParams = false', () => {
  const offenders = sourceFiles(APP_DIR).filter((file) => {
    const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    return /\brevalidatePath\s*\(/.test(src) || /\bexpire\s*:\s*0\b/.test(src) || /\bupdateTag\s*\(/.test(src);
  });
  assert.deepEqual(offenders, []);
});

test('la ruta interna usa invalidateDirectory y precalienta', () => {
  const src = readFileSync(join(APP_DIR, 'internal', 'revalidate', 'partners-directory', 'route.ts'), 'utf8');
  assert.match(src, /invalidateDirectory\(\{ revalidateTag \}\)/);
  assert.match(src, /after\(\(\) => warmDirectory\(\)\)/);
});
