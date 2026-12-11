/**
 * Metadata filter for the public widget endpoints. messages.metadata also carries internal data
 * (tool calls with their arguments, token usage, model, error details, dashboard user ids) that
 * only the dashboard needs.
 *
 * Exclusion list (not allow list): only known sensitive keys (toolsCalled, toolTrace, tokensUsed,
 * model, latencyMs, error, errorMessage) and actor keys are removed. toolTrace holds the arguments
 * and RAW results of every tool of the turn (custom functions and MCP providers included). Unknown or harmless keys pass through
 * because clients outside this repository (the Tiendanube/NubeSDK widget) consume keys such as
 * cart_action and cart_query from the long-poll and we cannot enumerate everything they read.
 * images, hasImages, imageCount and isVoiceMessage (human messages) pass on purpose: they are
 * content the dashboard user sends to the customer.
 */

const INTERNAL_KEYS = new Set([
  'toolsCalled',
  'toolTrace',
  'tokensUsed',
  'model',
  'latencyMs',
  'error',
  'errorMessage',
]);

/** Keys that identify the dashboard user (or any internal actor) who wrote a message. */
const INTERNAL_ACTOR_KEY = /user_?id|sent_?by|sender|author|staff|operator|agent_?id|created_?by|human_?id/i;

const HANDOFF_URL_PREFIX = 'https://wa.me/';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function sanitizeWidgetMessageMetadata(
  metadata: Record<string, unknown> | null
): Record<string, unknown> | null {
  if (!isPlainObject(metadata)) return null;

  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (INTERNAL_KEYS.has(key) || INTERNAL_ACTOR_KEY.test(key)) continue;
    if (key === 'handoff') {
      if (
        isPlainObject(value) &&
        typeof value['url'] === 'string' &&
        value['url'].startsWith(HANDOFF_URL_PREFIX) &&
        typeof value['buttonText'] === 'string'
      ) {
        clean['handoff'] = { url: value['url'], buttonText: value['buttonText'] };
      }
      continue;
    }
    // web-78: botón de la herramienta "Botón con enlace": solo https, url y texto (nada más pasa)
    if (key === 'link_button') {
      if (isPlainObject(value) && typeof value['url'] === 'string' && value['url'].startsWith('https://') && typeof value['text'] === 'string') {
        clean['link_button'] = { url: value['url'], text: value['text'] };
      }
      continue;
    }
    clean[key] = value;
  }
  return clean;
}

/**
 * web-77: cómo ve el cliente del widget a la persona del equipo que le escribe: solo su nombre de pila e
 * iniciales. Nunca apellidos ni correo. Si no hay nombre, o el nombre es la parte local del correo (así
 * nacen los invitados, `organization.service.ts`), no se muestra nombre y el widget dice solo «Equipo».
 */
export interface WidgetTeamSender {
  name: string | null;
  initials: string;
}

export function widgetTeamSender(name: string | null | undefined, email: string | null | undefined): WidgetTeamSender {
  const clean = (name ?? '').trim();
  const local = (email ?? '').split('@')[0]?.trim().toLowerCase() ?? '';
  if (!clean || clean.includes('@') || (local && clean.toLowerCase() === local)) {
    return { name: null, initials: '' };
  }
  const words = clean.split(/\s+/);
  const first = words[0]!;
  const last = words.length > 1 ? words[words.length - 1]! : '';
  return { name: first, initials: (first.charAt(0) + last.charAt(0)).toUpperCase() };
}

/** El id de quien escribió un mensaje `human` (metadata.sentBy.id, web-41). */
export function sentByUserId(metadata: Record<string, unknown> | null): string | null {
  const sentBy = isPlainObject(metadata) ? metadata['sentBy'] : null;
  return isPlainObject(sentBy) && typeof sentBy['id'] === 'string' ? sentBy['id'] : null;
}
