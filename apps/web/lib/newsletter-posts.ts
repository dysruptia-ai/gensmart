import type { BlogPostOption } from '@/components/app/Admin/newsletterFormat';
import { getAllPosts } from '@/lib/blog';
import { publicPath } from '@/lib/site-routes';
import { blogPostRouteId } from '@/lib/blog-routes';

/**
 * Artículos que el editor de campañas puede elegir, con el snapshot posible de cada uno (título,
 * resumen y ruta por idioma). Lo leen las páginas del editor en el servidor: la API no lee el blog.
 */
export function newsletterPostOptions(): BlogPostOption[] {
  const byId = new Map<string, BlogPostOption>();
  for (const lang of ['es', 'en'] as const) {
    for (const p of getAllPosts(lang)) {
      const entry = byId.get(p.id) ?? { id: p.id, es: null, en: null };
      entry[lang] = { slug: p.slug, title: p.title, summary: p.description, path: publicPath(blogPostRouteId(p.id), lang) };
      byId.set(p.id, entry);
    }
  }
  // El orden del blog en español (del más nuevo al más viejo); los que solo están en inglés al final
  return [...byId.values()];
}
