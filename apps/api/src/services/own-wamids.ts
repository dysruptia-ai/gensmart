/**
 * web-96: wamids que GenSmart envió por la API. La guardia anti-bucle de los ecos de coexistencia mira
 * `messages.external_id`, pero el worker guarda esa columna después de enviar (los textos intermedios, al
 * final del turno). Por eso cada envío exitoso también deja su wamid aquí por 24 h: un eco que llegue antes
 * de que la fila tenga `external_id` igual se reconoce como propio. Nunca falla a quien envía.
 */
const KEY = (wamid: string): string => `wa:own:${wamid}`;
const TTL_SECONDS = 24 * 60 * 60;

export async function markOwnWamid(wamid: string | null | undefined): Promise<void> {
  if (!wamid) return;
  try {
    const { redis } = await import('../config/redis');
    await redis.set(KEY(wamid), '1', 'EX', TTL_SECONDS);
  } catch (err) {
    console.warn('[whatsapp] Could not remember sent wamid:', (err as Error).message);
  }
}

export async function isOwnWamid(wamid: string): Promise<boolean> {
  try {
    const { redis } = await import('../config/redis');
    return (await redis.exists(KEY(wamid))) === 1;
  } catch {
    return false;
  }
}
