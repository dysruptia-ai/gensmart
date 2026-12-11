/**
 * web-79: página de invitación del socio. Español en `/invitacion/CODIGO` e inglés en `/en/invitation/CODIGO`;
 * internamente se sirve desde `app/(site)/[lang]/invitation/[code]` (proxy.ts reescribe la ruta en español).
 *
 * Es `noindex, follow`, sin canonical a sí misma, fuera del sitemap y sin enlaces desde el sitio. Quién
 * invita (solo el nombre) se lee EN EL SERVIDOR (GET /api/partners/invite/:code con el secreto del sitio) y se cachea por
 * código unos minutos.
 */
import { PARTNER_INVITE_PATHS, partnerInvitePath, type PartnerInviteInfo, type PartnerInviteResponse } from '@gensmart/shared';
import { SITE_TRIAL_DAYS } from '@/components/site/siteTrial';
import type { SiteLanguage } from './site-routes';

/** Ruta interna (sin idioma) de la página: `/{idioma}/invitation/{código}`. */
export const INVITE_INTERNAL = '/invitation';

/** Cada cuánto se vuelve a pedir quién invita (por código). */
export const INVITE_REVALIDATE_SECONDS = 300;

/** El segmento del código tal como llega en la URL: una sola parte, sin barras, corto. */
const SEGMENT_RE = /^[^/]{1,64}$/;

/**
 * La ruta pública o interna de una invitación, con su idioma y el segmento del código (sin decodificar).
 * `/invitacion/X` → es; `/en/invitation/X` → en; `/es/invitation/X` (la interna en español) → es.
 */
export function matchInvitePath(pathname: string): { lang: SiteLanguage; segment: string; internal: boolean } | null {
  const path = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  const cases: Array<[string, SiteLanguage, boolean]> = [
    [`${PARTNER_INVITE_PATHS.es}/`, 'es', false],
    [`${PARTNER_INVITE_PATHS.en}/`, 'en', false],
    [`/es${INVITE_INTERNAL}/`, 'es', true],
  ];
  for (const [prefix, lang, internal] of cases) {
    if (!path.startsWith(prefix)) continue;
    const segment = path.slice(prefix.length);
    return SEGMENT_RE.test(segment) ? { lang, segment, internal } : null;
  }
  return null;
}

/** La misma invitación en el otro idioma (el selector de idioma conserva el código). */
export function inviteCounterpart(pathname: string): { lang: SiteLanguage; path: string } | null {
  const match = matchInvitePath(pathname);
  if (!match) return null;
  const lang: SiteLanguage = match.lang === 'es' ? 'en' : 'es';
  return { lang, path: `${PARTNER_INVITE_PATHS[lang]}/${match.segment}` };
}

/** El código del segmento de la URL, decodificado (los espacios llegan como `%20`). Nunca lanza. */
export function decodeInviteSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export { partnerInvitePath };

function apiOrigin(): string {
  return process.env['NEXT_PUBLIC_API_URL'] || process.env['API_URL'] || 'http://localhost:4000';
}

function isInviteInfo(v: unknown): v is PartnerInviteInfo {
  if (!v || typeof v !== 'object') return false;
  const name = (v as Record<string, unknown>)['name'];
  return typeof name === 'string' && name.trim().length > 0;
}

/** Lo que se le pide a la API: el código normalizado o, con formato inválido, siempre el mismo marcador. */
export const INVALID_CODE_KEY = '_';

/**
 * Quién invita (solo el nombre) y los días de prueba. `code` ya normalizado o null (formato inválido: se
 * pide con un marcador fijo, así todos los inválidos comparten una entrada de la caché y la API responde
 * lo mismo que para un código inexistente). Ante cualquier fallo: sin socio y los días del sitio, para que
 * la página se muestre igual.
 */
export async function fetchPartnerInvite(
  code: string | null,
  fetchImpl: typeof fetch = fetch
): Promise<PartnerInviteResponse> {
  const fallback: PartnerInviteResponse = { partner: null, trialDays: SITE_TRIAL_DAYS };
  try {
    const secret = process.env['REVALIDATE_SECRET'] ?? '';
    const res = await fetchImpl(`${apiOrigin()}/api/partners/invite/${encodeURIComponent(code ?? INVALID_CODE_KEY)}`, {
      headers: secret ? { 'x-site-secret': secret } : {},
      next: { revalidate: INVITE_REVALIDATE_SECONDS, tags: ['partner-invite'] },
    } as RequestInit);
    if (!res.ok) return fallback;
    const data = (await res.json()) as { partner?: unknown; trialDays?: unknown };
    const trialDays =
      typeof data.trialDays === 'number' && Number.isInteger(data.trialDays) && data.trialDays > 0 && data.trialDays <= 365
        ? data.trialDays
        : SITE_TRIAL_DAYS;
    if (!code || !isInviteInfo(data.partner)) return { partner: null, trialDays };
    return { partner: { name: data.partner.name.trim().slice(0, 120) }, trialDays };
  } catch {
    return fallback;
  }
}
