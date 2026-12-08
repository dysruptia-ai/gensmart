/**
 * web-65: el directorio de socios sale de la API (GET /api/partners/directory?lang=), ya no de una lista
 * estática. Se lee EN EL SERVIDOR: las fichas llegan completas en el HTML (SEO y GEO) y se revalidan cada
 * pocos minutos. Si la API falla, devuelve `[]` y la página muestra el estado vacío (no se cae).
 */
import type { PublicDirectoryPartner } from '@gensmart/shared';
import type { SiteLanguage } from './site-routes';

/** Cada cuánto se vuelve a pedir el directorio (la API también lo cachea 5 minutos). */
export const DIRECTORY_REVALIDATE_SECONDS = 300;
export const DIRECTORY_CACHE_TAG = 'partners-directory';

function apiBase(): string {
  return process.env['NEXT_PUBLIC_API_URL'] || process.env['API_URL'] || 'http://localhost:4000';
}

function isDirectoryPartner(v: unknown): v is PublicDirectoryPartner {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return typeof o['id'] === 'string' && typeof o['name'] === 'string' && typeof o['url'] === 'string'
    && Array.isArray(o['services']) && Array.isArray(o['countries']) && Array.isArray(o['languages']);
}

export async function fetchDirectoryPartners(
  lang: SiteLanguage,
  fetchImpl: typeof fetch = fetch
): Promise<PublicDirectoryPartner[]> {
  try {
    const res = await fetchImpl(`${apiBase()}/api/partners/directory?lang=${lang}`, {
      next: { revalidate: DIRECTORY_REVALIDATE_SECONDS, tags: [DIRECTORY_CACHE_TAG] },
    } as RequestInit);
    if (!res.ok) return [];
    const data = (await res.json()) as { partners?: unknown };
    return Array.isArray(data.partners) ? data.partners.filter(isDirectoryPartner) : [];
  } catch {
    return [];
  }
}
