/**
 * web-91 · SOLO DESARROLLO LOCAL. Envejece una conversación de Messenger/Instagram para probar (y grabar
 * para App Review) la respuesta con la etiqueta HUMAN_AGENT sin esperar 24 horas.
 *
 * Corre todos los mensajes de la conversación hacia atrás (conserva el orden) para que el último mensaje
 * del cliente quede hace `--hours` horas, y ajusta `last_message_at`. No toca nada más ni llama a Meta.
 *
 * Se niega a correr con NODE_ENV=production o si DATABASE_URL no apunta a localhost / 127.0.0.1.
 *
 * Run:  npm run dev:meta-window-age --workspace=apps/api -- --conversation <uuid> [--hours 30]
 */
import { pool, query } from '../config/database';
import { withSystemContext } from '../config/rls-context';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

export function isLocalDatabase(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  if (process.env['NODE_ENV'] === 'production' || !isLocalDatabase(process.env['DATABASE_URL'])) {
    throw new Error('Solo para la base local (DATABASE_URL en localhost y NODE_ENV distinto de production).');
  }
  const conversationId = arg('conversation');
  const hours = Number(arg('hours') ?? '30');
  if (!conversationId || !/^[0-9a-f-]{36}$/i.test(conversationId)) throw new Error('Falta --conversation <uuid>.');
  if (!Number.isFinite(hours) || hours <= 0 || hours >= 24 * 30) throw new Error('--hours debe estar entre 0 y 720.');

  const conv = await query<{ channel: string }>('SELECT channel FROM conversations WHERE id = $1', [conversationId]);
  const channel = conv.rows[0]?.channel;
  if (!channel) throw new Error('No existe la conversación.');
  if (channel !== 'facebook' && channel !== 'instagram') throw new Error(`La conversación es de ${channel}; solo Messenger o Instagram.`);

  const last = await query<{ at: string | null }>(
    `SELECT MAX(created_at) AS at FROM messages WHERE conversation_id = $1 AND role = 'user'`,
    [conversationId]
  );
  if (!last.rows[0]?.at) throw new Error('La conversación no tiene mensajes del cliente.');

  // Desplazamiento = (último del cliente) − (ahora − hours)
  const shifted = await query<{ n: string }>(
    `WITH d AS (SELECT ($2::timestamptz - (NOW() - make_interval(hours => $3))) AS delta),
          up AS (UPDATE messages SET created_at = created_at - (SELECT delta FROM d) WHERE conversation_id = $1 RETURNING 1)
     SELECT COUNT(*)::text AS n FROM up`,
    [conversationId, last.rows[0].at, hours]
  );
  await query(
    `UPDATE conversations SET last_message_at = (SELECT MAX(created_at) FROM messages WHERE conversation_id = $1), updated_at = NOW()
     WHERE id = $1`,
    [conversationId]
  );
  console.log(`Listo: ${shifted.rows[0]!.n} mensajes corridos; el último del cliente quedó hace ${hours} h (${channel}).`);
}

if (require.main === module) {
  withSystemContext('script:dev-meta-window-age', main)
    .catch((err: unknown) => {
      console.error((err as Error).message);
      process.exitCode = 1;
    })
    .finally(() => void pool.end());
}
