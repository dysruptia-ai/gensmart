/**
 * web-72: cómo se invalida el directorio de socios sin que dé 404.
 *
 * El layout `app/(site)/[lang]` tiene `dynamicParams = false`. Si la caché del directorio se VENCE del todo
 * (`revalidateTag(tag, { expire: 0 })` o `revalidatePath`), Next 16 no vuelve a generar la página bajo
 * demanda y responde 404 para siempre. Por eso solo se marca como desactualizada (`'max'`): siempre queda
 * una versión que servir y Next la regenera en segundo plano. Después se piden las dos páginas para que la
 * regeneración empiece ya y la siguiente visita vea las fichas nuevas.
 */
import { DIRECTORY_CACHE_TAG } from './partner-directory';
import { SITE_LANGUAGES, publicPath } from './site-routes';

/** Perfil de `revalidateTag`: desactualizar, nunca vencer. */
export const DIRECTORY_REVALIDATE_PROFILE = 'max';

/** Rutas públicas que hay que pedir después de invalidar: `/partners/directorio` y `/en/partners/directory`. */
export function directoryWarmPaths(): string[] {
  return SITE_LANGUAGES.map((lang) => publicPath('partnersDirectory', lang));
}

/** El propio servidor de Next (nginx lo sirve en 127.0.0.1:3000; `PORT` si se cambió). */
export function localOrigin(port: string | undefined = process.env['PORT']): string {
  return `http://127.0.0.1:${port && /^\d+$/.test(port) ? port : '3000'}`;
}

export interface DirectoryInvalidationDeps {
  revalidateTag: (tag: string, profile: string) => void;
}

export function invalidateDirectory(deps: DirectoryInvalidationDeps): void {
  deps.revalidateTag(DIRECTORY_CACHE_TAG, DIRECTORY_REVALIDATE_PROFILE);
}

/** Pide las dos páginas; un fallo no importa (la siguiente visita también dispara la regeneración). */
export async function warmDirectory(
  origin: string = localOrigin(),
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  await Promise.all(
    directoryWarmPaths().map((path) =>
      fetchImpl(`${origin}${path}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
        .then((res) => res.arrayBuffer())
        .catch(() => undefined)
    )
  );
}
