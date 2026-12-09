import { revalidateTag } from 'next/cache';
import { after } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { invalidateDirectory, warmDirectory } from '@/lib/partner-directory-revalidate';

/**
 * web-65: la API avisa aquí al publicar, despublicar, editar o borrar una ficha del directorio (o al
 * cambiar el estado de un socio): la caché de Next se invalida al momento, sin esperar los 5 minutos.
 * Solo con `REVALIDATE_SECRET` (cabecera `x-revalidate-secret`); sin el secreto configurado, 503.
 *
 * web-72: antes vencía la caché (`expire: 0` + `revalidatePath`) y, con `dynamicParams = false` en
 * `app/(site)/[lang]`, Next respondía 404 para siempre. Ahora solo la marca como desactualizada y, ya
 * respondida la API, pide las dos páginas para que se regeneren enseguida.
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
  invalidateDirectory({ revalidateTag });
  after(() => warmDirectory());
  return Response.json({ revalidated: true });
}
