import { revalidatePath, revalidateTag } from 'next/cache';
import { timingSafeEqual } from 'node:crypto';
import { DIRECTORY_CACHE_TAG } from '@/lib/partner-directory';

/**
 * web-65: la API avisa aquí al publicar, despublicar, editar o borrar una ficha del directorio (o al
 * cambiar el estado de un socio): la caché de Next se invalida al momento, sin esperar los 5 minutos.
 * Solo con `REVALIDATE_SECRET` (cabecera `x-revalidate-secret`); sin el secreto configurado, 503.
 */
export const runtime = 'nodejs';

function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: Request): Promise<Response> {
  const secret = process.env['REVALIDATE_SECRET'] ?? '';
  if (!secret) return Response.json({ error: 'not_configured' }, { status: 503 });
  if (!sameSecret(req.headers.get('x-revalidate-secret') ?? '', secret)) {
    return Response.json({ error: 'forbidden' }, { status: 403 });
  }
  // Vence ya (expire: 0): el siguiente pedido trae las fichas nuevas, no la versión guardada
  revalidateTag(DIRECTORY_CACHE_TAG, { expire: 0 });
  // Las dos páginas (ES y EN) son la misma ruta interna `/[lang]/partners/directory`
  revalidatePath('/[lang]/partners/directory', 'page');
  return Response.json({ revalidated: true });
}
