/**
 * web-78: herramienta "Botón con enlace" (`link_button`). El agente manda un mensaje con un botón que abre
 * un enlace, pero solo a enlaces de la lista que configuró el dueño. Lo usan el servidor (validar lo que
 * pide el modelo y la configuración) y el editor web (validar el formulario).
 *
 * Una entrada de la lista es:
 *   - un dominio (`baulito.co`): ese dominio, sus subdominios y todas sus rutas;
 *   - una URL completa (`https://baulito.co/productos/`): ese host exacto y lo que cuelga de esa ruta.
 * Un enlace se acepta solo si es `https://`, sin usuario ni contraseña, sin puerto distinto del 443 y su
 * host (normalizado: minúsculas, punycode, sin punto final) cumple alguna entrada.
 */

export const LINK_BUTTON_TOOL_TYPE = 'link_button';
/** Nombre de la herramienta que ve el modelo. */
export const LINK_BUTTON_TOOL_NAME = 'send_link_button';
/** Límites de WhatsApp para un mensaje `cta_url`. */
export const LINK_BUTTON_TEXT_MAX = 20;
export const LINK_BUTTON_BODY_MAX = 1024;
export const LINK_BUTTON_MAX_ALLOWED = 50;
export const LINK_BUTTON_ENTRY_MAX = 300;

export interface LinkButtonConfig {
  /** Texto del botón cuando el modelo no manda otro (máx. 20). */
  defaultButtonText: string;
  /** Dominios o URL completas permitidas. */
  allowedLinks: string[];
}

export type AllowedLink = { kind: 'domain'; host: string } | { kind: 'url'; host: string; path: string };

function cleanHost(host: string): string {
  return host.toLowerCase().replace(/\.+$/, '');
}

/** Un host de verdad: con punto, sin IP literal ni `localhost`. */
function isPublicLikeHost(host: string): boolean {
  if (!host || !host.includes('.')) return false;
  if (host.startsWith('[') || /^[0-9.]+$/.test(host)) return false;
  return true;
}

function parseHttps(raw: string): URL | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  // `new URL` borra el :443 de https; cualquier otro puerto queda escrito
  if (u.port !== '') return null;
  const host = cleanHost(u.hostname);
  if (!isPublicLikeHost(host)) return null;
  return u;
}

/** Lee una entrada de la lista del dueño; null si no sirve (http://, IP, credenciales, puerto, etc.). */
export function parseAllowedLink(entry: string): AllowedLink | null {
  const raw = entry.trim();
  if (!raw || raw.length > LINK_BUTTON_ENTRY_MAX || /\s/.test(raw)) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    // Con esquema: URL completa (solo https)
    const u = parseHttps(raw);
    if (!u) return null;
    const host = cleanHost(u.hostname);
    const path = u.pathname || '/';
    return path === '/' && !u.search ? { kind: 'domain', host } : { kind: 'url', host, path };
  }
  // Sin esquema: un dominio (se admite que escriban `baulito.co/` o `*.baulito.co`)
  const bare = raw.replace(/^\*\./, '').replace(/\/+$/, '');
  if (bare.includes('/') || bare.includes('@') || bare.includes(':') || bare.includes('?') || bare.includes('#')) return null;
  const u = parseHttps(`https://${bare}`);
  if (!u) return null;
  return { kind: 'domain', host: cleanHost(u.hostname) };
}

function pathMatches(path: string, allowed: string): boolean {
  if (path === allowed) return true;
  const base = allowed.endsWith('/') ? allowed : `${allowed}/`;
  return path.startsWith(base);
}

/**
 * El enlace normalizado (`URL.href`) si está permitido por la lista; si no, null. Nunca acepta http,
 * credenciales, puertos raros ni hosts que solo "contienen" el dominio (`baulito.co.evil.com`).
 */
export function allowedLinkUrl(url: string, allowedLinks: readonly string[]): string | null {
  if (typeof url !== 'string') return null;
  const u = parseHttps(url.trim());
  if (!u) return null;
  const host = cleanHost(u.hostname);
  for (const entry of allowedLinks) {
    const a = parseAllowedLink(entry);
    if (!a) continue;
    if (a.kind === 'domain') {
      if (host === a.host || host.endsWith(`.${a.host}`)) return u.href;
    } else if (host === a.host && pathMatches(u.pathname, a.path)) {
      return u.href;
    }
  }
  return null;
}

/** Texto del botón: sin espacios de más y recortado a 20 caracteres; si queda vacío, el por defecto. */
export function linkButtonText(requested: unknown, fallback: string): string {
  const clean = (s: string) => Array.from(s.replace(/\s+/g, ' ').trim()).slice(0, LINK_BUTTON_TEXT_MAX).join('').trim();
  const fromModel = typeof requested === 'string' ? clean(requested) : '';
  return fromModel || clean(fallback) || 'Abrir';
}

/** La configuración guardada de la herramienta, con valores seguros si falta algo. */
export function readLinkButtonConfig(config: unknown): LinkButtonConfig {
  const c = (config && typeof config === 'object' ? config : {}) as Record<string, unknown>;
  const text = typeof c['defaultButtonText'] === 'string' ? c['defaultButtonText'] : '';
  const links = Array.isArray(c['allowedLinks']) ? c['allowedLinks'].filter((x): x is string => typeof x === 'string') : [];
  return { defaultButtonText: text, allowedLinks: links };
}

/** Errores de la configuración (para el formulario y el servidor). Vacío = válida. */
export function linkButtonConfigErrors(config: LinkButtonConfig): Array<'buttonText' | 'allowedLinks' | 'allowedLinkInvalid'> {
  const errors: Array<'buttonText' | 'allowedLinks' | 'allowedLinkInvalid'> = [];
  const text = config.defaultButtonText.trim();
  if (!text || Array.from(text).length > LINK_BUTTON_TEXT_MAX) errors.push('buttonText');
  const links = config.allowedLinks.map((l) => l.trim()).filter(Boolean);
  if (links.length === 0 || links.length > LINK_BUTTON_MAX_ALLOWED) errors.push('allowedLinks');
  if (links.some((l) => parseAllowedLink(l) === null)) errors.push('allowedLinkInvalid');
  return errors;
}
