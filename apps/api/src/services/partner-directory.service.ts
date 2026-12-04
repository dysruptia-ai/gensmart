/**
 * web-65: directorio público de socios. Las fichas las edita Admin (`partner_directory_profiles`); una
 * ficha puede no tener usuario (las migradas del sitio estático, 093). Se publica solo si no tiene socio
 * o su socio está aprobado (al suspender o rechazar se despublica, partner-admin.service.ts).
 *
 * Logos: se suben como los avatares de los agentes (multer + `detectImageMime` + `upload-paths`), en
 * `uploads/avatars/plogo-<uuid>.<ext>`, que ya se sirve en público. Los migrados siguen en `/site/img/...`.
 */
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import {
  partnerDirectoryProfileSchema,
  type PartnerDirectoryLogo,
  type PartnerDirectoryProfileInput,
  type PartnerLanguage,
  type PartnerService,
  type PublicDirectoryPartner,
} from '@gensmart/shared';
import { query } from '../config/database';
import { env } from '../config/env';
import { redis } from '../config/redis';
import { AppError } from '../middleware/errorHandler';
import { detectImageMime } from './image-sniff';
import { avatarFilenameFromUrl, unlinkInside } from './upload-paths';

export const DIRECTORY_CACHE_TTL_SECONDS = 5 * 60;
const cacheKey = (lang: 'es' | 'en'): string => `partners:directory:v1:${lang}`;

interface ProfileRow {
  id: string;
  partner_id: string | null;
  name: string;
  url: string;
  logo_es_src: string | null;
  logo_es_width: number | null;
  logo_es_height: number | null;
  logo_en_src: string | null;
  logo_en_width: number | null;
  logo_en_height: number | null;
  services: string[];
  countries: string[];
  languages: string[];
  tag_es: string;
  tag_en: string;
  description_es: string;
  description_en: string;
  published: boolean;
  sort_order: number;
  created_at: Date;
  updated_at: Date;
  partner_status?: string | null;
  partner_name?: string | null;
}

export interface AdminDirectoryProfile extends PartnerDirectoryProfileInput {
  id: string;
  partnerStatus: string | null;
  partnerName: string | null;
  logoEs: PartnerDirectoryLogo | null;
  logoEn: PartnerDirectoryLogo | null;
  updatedAt: string;
}

function logoOf(src: string | null, width: number | null, height: number | null): PartnerDirectoryLogo | null {
  return src && width && height ? { src, width, height } : null;
}

function toAdmin(r: ProfileRow): AdminDirectoryProfile {
  return {
    id: r.id,
    partnerId: r.partner_id,
    partnerStatus: r.partner_status ?? null,
    partnerName: r.partner_name ?? null,
    name: r.name,
    url: r.url,
    services: r.services as PartnerService[],
    countries: r.countries,
    languages: r.languages as PartnerLanguage[],
    tagEs: r.tag_es,
    tagEn: r.tag_en,
    descriptionEs: r.description_es,
    descriptionEn: r.description_en,
    published: r.published,
    sortOrder: r.sort_order,
    logoEs: logoOf(r.logo_es_src, r.logo_es_width, r.logo_es_height),
    logoEn: logoOf(r.logo_en_src, r.logo_en_width, r.logo_en_height),
    updatedAt: r.updated_at.toISOString(),
  };
}

/** La ficha en un idioma: el logo de ese idioma o, si no hay, el del otro (Dysruptia cambia por idioma). */
export function toPublic(r: ProfileRow, lang: 'es' | 'en'): PublicDirectoryPartner {
  const own = lang === 'es' ? logoOf(r.logo_es_src, r.logo_es_width, r.logo_es_height) : logoOf(r.logo_en_src, r.logo_en_width, r.logo_en_height);
  const other = lang === 'es' ? logoOf(r.logo_en_src, r.logo_en_width, r.logo_en_height) : logoOf(r.logo_es_src, r.logo_es_width, r.logo_es_height);
  return {
    id: r.id,
    name: r.name,
    url: r.url,
    logo: own ?? other,
    services: r.services as PartnerService[],
    countries: r.countries,
    languages: r.languages as PartnerLanguage[],
    tag: lang === 'es' ? r.tag_es : r.tag_en,
    description: lang === 'es' ? r.description_es : r.description_en,
  };
}

const SELECT_ADMIN = `SELECT d.*, p.status AS partner_status, p.display_name AS partner_name
  FROM partner_directory_profiles d LEFT JOIN partners p ON p.id = d.partner_id`;

/** Lo que se publica: fichas publicadas sin socio o con su socio aprobado. */
export const PUBLIC_DIRECTORY_SQL = `SELECT d.* FROM partner_directory_profiles d
  LEFT JOIN partners p ON p.id = d.partner_id
  WHERE d.published AND (d.partner_id IS NULL OR p.status = 'approved')
  ORDER BY d.sort_order, d.name`;

/**
 * Borra la caché de la API y avisa a la web (`/internal/revalidate/partners-directory`) para que la página
 * del directorio se regenere al momento. Sin `REVALIDATE_SECRET` solo borra la de la API (la web revalida
 * a los 5 minutos). Un fallo al avisar no rompe el guardado.
 */
export async function clearDirectoryCache(deps: { fetch?: typeof fetch } = {}): Promise<void> {
  await redis.del(cacheKey('es'), cacheKey('en')).catch(() => undefined);
  const secret = process.env['REVALIDATE_SECRET'] ?? '';
  if (!secret) return;
  const doFetch = deps.fetch ?? fetch;
  try {
    const res = await doFetch(`${env.FRONTEND_URL}/internal/revalidate/partners-directory`, {
      method: 'POST',
      headers: { 'x-revalidate-secret': secret },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) console.warn(`[directory] Web revalidation answered ${res.status}`);
  } catch (err) {
    console.warn('[directory] Web revalidation failed:', (err as Error).message);
  }
}

/** GET /api/partners/directory?lang= (público). Caché de 5 min en Redis, borrada al guardar en Admin. */
export async function getPublicDirectory(lang: 'es' | 'en'): Promise<PublicDirectoryPartner[]> {
  const cached = await redis.get(cacheKey(lang)).catch(() => null);
  if (cached) {
    try {
      return JSON.parse(cached) as PublicDirectoryPartner[];
    } catch {
      // se vuelve a leer
    }
  }
  const r = await query<ProfileRow>(PUBLIC_DIRECTORY_SQL);
  const list = r.rows.map((row) => toPublic(row, lang));
  await redis.set(cacheKey(lang), JSON.stringify(list), 'EX', DIRECTORY_CACHE_TTL_SECONDS).catch(() => undefined);
  return list;
}

export async function listDirectoryProfiles(): Promise<AdminDirectoryProfile[]> {
  const r = await query<ProfileRow>(`${SELECT_ADMIN} ORDER BY d.sort_order, d.name`);
  return r.rows.map(toAdmin);
}

export async function getDirectoryProfile(id: string): Promise<AdminDirectoryProfile> {
  const r = await query<ProfileRow>(`${SELECT_ADMIN} WHERE d.id = $1`, [id]);
  if (!r.rows[0]) throw new AppError(404, 'Directory profile not found', 'NOT_FOUND');
  return toAdmin(r.rows[0]);
}

async function assertPublishable(partnerId: string | null, published: boolean): Promise<void> {
  if (!partnerId) return;
  const p = await query<{ status: string }>('SELECT status FROM partners WHERE id = $1', [partnerId]);
  if (!p.rows[0]) throw new AppError(400, 'Partner not found', 'PARTNER_NOT_FOUND');
  if (published && p.rows[0].status !== 'approved') {
    throw new AppError(409, 'Only an approved partner can be published in the directory', 'PARTNER_NOT_APPROVED');
  }
}

const UNIQUE_PARTNER = 'partner_directory_profiles_partner_id_key';

export async function createDirectoryProfile(body: unknown): Promise<AdminDirectoryProfile> {
  const v = partnerDirectoryProfileSchema.parse(body);
  await assertPublishable(v.partnerId, v.published);
  try {
    const r = await query<{ id: string }>(
      `INSERT INTO partner_directory_profiles
         (partner_id, name, url, services, countries, languages, tag_es, tag_en, description_es, description_en, published, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
      [v.partnerId, v.name, v.url, v.services, v.countries, v.languages, v.tagEs, v.tagEn, v.descriptionEs, v.descriptionEn, v.published, v.sortOrder]
    );
    await clearDirectoryCache();
    return getDirectoryProfile(r.rows[0]!.id);
  } catch (err) {
    if ((err as { constraint?: string }).constraint === UNIQUE_PARTNER) {
      throw new AppError(409, 'This partner already has a directory profile', 'PROFILE_EXISTS');
    }
    throw err;
  }
}

export async function updateDirectoryProfile(id: string, body: unknown): Promise<AdminDirectoryProfile> {
  const v = partnerDirectoryProfileSchema.parse(body);
  await assertPublishable(v.partnerId, v.published);
  try {
    const r = await query(
      `UPDATE partner_directory_profiles
       SET partner_id = $2, name = $3, url = $4, services = $5, countries = $6, languages = $7, tag_es = $8, tag_en = $9,
           description_es = $10, description_en = $11, published = $12, sort_order = $13, updated_at = NOW()
       WHERE id = $1`,
      [id, v.partnerId, v.name, v.url, v.services, v.countries, v.languages, v.tagEs, v.tagEn, v.descriptionEs, v.descriptionEn, v.published, v.sortOrder]
    );
    if (!r.rowCount) throw new AppError(404, 'Directory profile not found', 'NOT_FOUND');
  } catch (err) {
    if ((err as { constraint?: string }).constraint === UNIQUE_PARTNER) {
      throw new AppError(409, 'This partner already has a directory profile', 'PROFILE_EXISTS');
    }
    throw err;
  }
  await clearDirectoryCache();
  return getDirectoryProfile(id);
}

export async function deleteDirectoryProfile(id: string, uploadsAvatarsDir: string, apiBase: string): Promise<void> {
  const r = await query<{ logo_es_src: string | null; logo_en_src: string | null }>(
    'DELETE FROM partner_directory_profiles WHERE id = $1 RETURNING logo_es_src, logo_en_src',
    [id]
  );
  if (!r.rows[0]) throw new AppError(404, 'Directory profile not found', 'NOT_FOUND');
  for (const src of [r.rows[0].logo_es_src, r.rows[0].logo_en_src]) {
    const name = avatarFilenameFromUrl(src, apiBase);
    if (name?.startsWith(LOGO_PREFIX)) await unlinkInside(path.join(uploadsAvatarsDir, name), uploadsAvatarsDir);
  }
  await clearDirectoryCache();
}

// ── Logos ────────────────────────────────────────────────────────────────────

export const LOGO_PREFIX = 'plogo-';
export const LOGO_MAX_BYTES = 1024 * 1024;
export const LOGO_MIME_TO_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
export const LOGO_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
/** Un logo más chico no se ve bien en la tarjeta; uno más grande se sube igual (se pinta reducido). */
export const LOGO_MIN_SIDE = 64;

/**
 * Valida el archivo que dejó multer (el contenido tiene que coincidir con el tipo declarado), lee sus
 * medidas y lo asigna al idioma. El logo anterior de ese idioma se borra si era uno subido.
 * El archivo se borra ante cualquier error.
 */
export async function setDirectoryLogo(
  id: string,
  lang: 'es' | 'en',
  file: { path: string; filename: string; mimetype: string },
  uploadsAvatarsDir: string,
  apiBase: string
): Promise<AdminDirectoryProfile> {
  const remove = (): Promise<void> => unlinkInside(file.path, uploadsAvatarsDir);
  try {
    const head = Buffer.alloc(12);
    const handle = await fs.promises.open(file.path, 'r');
    let bytesRead = 0;
    try {
      ({ bytesRead } = await handle.read(head, 0, 12, 0));
    } finally {
      await handle.close();
    }
    const sniffed = detectImageMime(head.subarray(0, bytesRead));
    if (!sniffed || sniffed !== file.mimetype || !LOGO_MIME_TO_EXT[sniffed]) {
      throw new AppError(400, 'Invalid image file', 'INVALID_IMAGE');
    }
    const meta = await sharp(file.path).metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    if (width < LOGO_MIN_SIDE || height < LOGO_MIN_SIDE) {
      throw new AppError(400, `The logo must be at least ${LOGO_MIN_SIDE} px on each side`, 'IMAGE_TOO_SMALL');
    }
    const src = `${apiBase}/uploads/avatars/${file.filename}`;
    const col = lang === 'es' ? 'logo_es' : 'logo_en';
    const prev = await query<{ src: string | null }>(
      `UPDATE partner_directory_profiles d SET ${col}_src = $2, ${col}_width = $3, ${col}_height = $4, updated_at = NOW()
       FROM (SELECT ${col}_src AS src FROM partner_directory_profiles WHERE id = $1) old
       WHERE d.id = $1 RETURNING old.src`,
      [id, src, width, height]
    );
    if (!prev.rowCount) throw new AppError(404, 'Directory profile not found', 'NOT_FOUND');
    const oldName = avatarFilenameFromUrl(prev.rows[0]?.src, apiBase);
    if (oldName?.startsWith(LOGO_PREFIX) && oldName !== file.filename) {
      await unlinkInside(path.join(uploadsAvatarsDir, oldName), uploadsAvatarsDir);
    }
    await clearDirectoryCache();
    return getDirectoryProfile(id);
  } catch (err) {
    await remove();
    throw err;
  }
}

/** Quita el logo de un idioma (el otro idioma se usa en su lugar). */
export async function removeDirectoryLogo(id: string, lang: 'es' | 'en', uploadsAvatarsDir: string, apiBase: string): Promise<AdminDirectoryProfile> {
  const col = lang === 'es' ? 'logo_es' : 'logo_en';
  const prev = await query<{ src: string | null }>(
    `UPDATE partner_directory_profiles d SET ${col}_src = NULL, ${col}_width = NULL, ${col}_height = NULL, updated_at = NOW()
     FROM (SELECT ${col}_src AS src FROM partner_directory_profiles WHERE id = $1) old
     WHERE d.id = $1 RETURNING old.src`,
    [id]
  );
  if (!prev.rowCount) throw new AppError(404, 'Directory profile not found', 'NOT_FOUND');
  const oldName = avatarFilenameFromUrl(prev.rows[0]?.src, apiBase);
  if (oldName?.startsWith(LOGO_PREFIX)) await unlinkInside(path.join(uploadsAvatarsDir, oldName), uploadsAvatarsDir);
  await clearDirectoryCache();
  return getDirectoryProfile(id);
}
