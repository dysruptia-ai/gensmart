/** Utilidades de Admin › Newsletter (web-63). Sin imports de React: se prueban solas. */
export type NlLang = 'es' | 'en';
export const NL_LANGS: readonly NlLang[] = ['es', 'en'];

/** Snapshot de un artículo para la tarjeta del correo (lo que guarda la campaña). */
export interface PostCard {
  title: string;
  summary: string;
  path: string;
}

/** Un artículo del blog para el selector: la versión de cada idioma, o null si no está traducido. */
export interface BlogPostOption {
  id: string;
  es: (PostCard & { slug: string }) | null;
  en: (PostCard & { slug: string }) | null;
}

export interface CampaignForm {
  subjectEs: string;
  bodyEs: string;
  subjectEn: string;
  bodyEn: string;
  postSlugEs: string | null;
  postSlugEn: string | null;
  postCardEs: PostCard | null;
  postCardEn: PostCard | null;
}

export const EMPTY_FORM: CampaignForm = {
  subjectEs: '', bodyEs: '', subjectEn: '', bodyEn: '',
  postSlugEs: null, postSlugEn: null, postCardEs: null, postCardEn: null,
};

/** Idiomas con asunto y cuerpo (los que se envían). */
export function readyLangs(f: Pick<CampaignForm, 'subjectEs' | 'bodyEs' | 'subjectEn' | 'bodyEn'>): NlLang[] {
  const out: NlLang[] = [];
  if (f.subjectEs.trim() && f.bodyEs.trim()) out.push('es');
  if (f.subjectEn.trim() && f.bodyEn.trim()) out.push('en');
  return out;
}

/**
 * Toma (o vuelve a tomar, con "Actualizar desde el blog") el snapshot de un artículo para los dos
 * idiomas. Un idioma sin traducción queda sin tarjeta. `null` quita el artículo.
 */
export function withArticle(form: CampaignForm, post: BlogPostOption | null): CampaignForm {
  const pick = (v: BlogPostOption['es']) => (v ? { title: v.title, summary: v.summary, path: v.path } : null);
  return {
    ...form,
    postSlugEs: post?.es?.slug ?? null,
    postSlugEn: post?.en?.slug ?? null,
    postCardEs: post ? pick(post.es) : null,
    postCardEn: post ? pick(post.en) : null,
  };
}

/** Artículo elegido en la campaña (por su slug en cualquiera de los dos idiomas). */
export function selectedPost(form: CampaignForm, posts: readonly BlogPostOption[]): BlogPostOption | null {
  return posts.find((p) => (form.postSlugEs && p.es?.slug === form.postSlugEs) || (form.postSlugEn && p.en?.slug === form.postSlugEn)) ?? null;
}

/** Idiomas en los que el artículo elegido no tiene versión (esos van sin tarjeta). */
export function missingCardLangs(post: BlogPostOption | null): NlLang[] {
  if (!post) return [];
  return NL_LANGS.filter((l) => !post[l]);
}

/** ¿El snapshot guardado difiere de lo que hay hoy en el blog? */
export function snapshotOutdated(form: CampaignForm, post: BlogPostOption | null): boolean {
  if (!post) return false;
  const same = (a: PostCard | null, b: BlogPostOption['es']) =>
    (!a && !b) || (Boolean(a) && Boolean(b) && a!.title === b!.title && a!.summary === b!.summary && a!.path === b!.path);
  return !same(form.postCardEs, post.es) || !same(form.postCardEn, post.en);
}

/** Avance del envío en %, de 0 a 100. */
export function sendProgress(c: { total: number; sent: number; failed: number }): number {
  if (c.total <= 0) return 0;
  return Math.min(100, Math.round(((c.sent + c.failed) / c.total) * 100));
}

export function formatDateTime(iso: string | null, language: string): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat(language === 'es' ? 'es-CO' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

/** Rutas del editor: una campaña nueva (sin id) no tiene fila hasta el primer "Guardar", que la crea. */
export function campaignRequests(id: string | null): {
  save: { method: 'post' | 'put'; path: string };
  preview: (lang: NlLang) => string;
} {
  const base = '/api/admin/newsletter';
  return id
    ? { save: { method: 'put', path: `${base}/campaigns/${id}` }, preview: (lang) => `${base}/campaigns/${id}/preview?lang=${lang}` }
    : { save: { method: 'post', path: `${base}/campaigns` }, preview: (lang) => `${base}/preview?lang=${lang}` };
}

/** Texto del estado vacío de Suscriptores: sin búsqueda ni filtros no hay nadie todavía. */
export function subscribersEmptyKey(f: { search: string; status: string; language: string }): 'emptyNone' | 'empty' {
  return f.search.trim() || f.status || f.language ? 'empty' : 'emptyNone';
}
