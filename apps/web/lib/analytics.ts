/**
 * web-67: eventos al `dataLayer`. `track` solo hace `dataLayer.push`; GTM decide qué manda y a dónde
 * (y respeta el consentimiento). Sin datos personales: cada evento tiene una lista cerrada de parámetros
 * y cada valor un formato. Lo demás (correo, nombre, teléfono, ids de usuario, texto escrito por la
 * persona) se descarta antes de llegar al `dataLayer`.
 */
import { storageGet, storageSet } from './safe-storage';
import { readConsent } from './consent';

type Rule = 'yesno' | 'slug' | 'source' | 'number' | 'currency' | 'stripeSession' | 'linkAction';

/** Valores que pasan: `yes`/`no`; ids internos en minúsculas; números; `USD`; `cs_…` de Stripe. */
const RULES: Record<Rule, (v: unknown) => boolean> = {
  yesno: (v) => v === 'yes' || v === 'no',
  slug: (v) => typeof v === 'string' && /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(v) && v.length <= 40,
  // web-77: de dónde llega un formulario (`blog-category-<id>`, `blog-post-<slug>`): slug más largo que 40
  source: (v) => typeof v === 'string' && /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(v) && v.length <= 100,
  // web-108: lista cerrada (un número de teléfono también tiene formato de slug)
  linkAction: (v) => v === 'copy' || v === 'open' || v === 'qr',
  number: (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0,
  currency: (v) => typeof v === 'string' && /^[A-Z]{3}$/.test(v),
  stripeSession: (v) => typeof v === 'string' && /^cs_(test|live)_[A-Za-z0-9]{10,200}$/.test(v),
};

/**
 * Eventos y sus parámetros permitidos (tabla de web-67, con `start_trial` desde web-73). Dónde salen:
 * - sign_up: /register (method email, flow normal), /register/google (method google, flow normal|partner|
 *   partner_invite), formulario de socios del sitio (method email, flow partner), web-79: invitación del socio
 *   (method email|google, flow partner_invite). `promo` yes|no.
 * - email_verified: /verify-email al confirmar el correo.
 * - onboarding_completed: último paso del cuestionario de bienvenida.
 * - begin_checkout: Plan y facturación, al pedir el Checkout de Stripe.
 * - start_trial: Plan y facturación al volver de Stripe (`?success=1…`), una vez por sesión de Stripe.
 * - newsletter_subscribe / newsletter_confirmed: banda del blog / página de confirmación.
 * - partner_apply: formulario de socios del sitio (flow site) o Socios en la plataforma (flow platform).
 * - promo_banner_click: barra de anuncio del sitio.
 * - contact_sales: /contacto (type demo|partner|directorio|recomendacion|comunidad) y diálogo de ventas (type sales).
 * - agent_created: asistente de agentes (`template` = plantilla elegida, si hay).
 * - whatsapp_click (web-90): enlace de WhatsApp del sitio. `location` = header (solo escritorio) | footer | contact |
 *   faq (web-108: botón de las preguntas del chatbot, la API y el link de WhatsApp).
 * - chat_widget_open (web-90): la persona abre el widget de chat del sitio (clic o teclado en la burbuja;
 *   `widget.js` emite `gensmart:widget-open`). `page` = tipo de página (`sitePageType`), nunca la ruta.
 * - whatsapp_link_generated (web-108): herramienta "Link de WhatsApp", al copiar, probar o descargar el QR.
 *   `action` = copy | open | qr. Nunca el número, el mensaje ni el link.
 * `purchase` NO sale del navegador: lo manda la API cuando Stripe cobra (Measurement Protocol).
 */
export const EVENTS = {
  sign_up: { method: 'slug', flow: 'slug', promo: 'yesno' },
  email_verified: {},
  onboarding_completed: {},
  begin_checkout: { plan: 'slug', interval: 'slug', value: 'number', currency: 'currency' },
  /**
   * web-73: al volver de Stripe Checkout (empieza la prueba o el plan; el cobro aún no ocurrió). Antes se
   * llamaba `purchase`: el cobro real lo manda la API como `purchase` por Measurement Protocol
   * (apps/api/src/services/ga4-purchase.service.ts) cuando Stripe cobra.
   */
  start_trial: { plan: 'slug', interval: 'slug', value: 'number', currency: 'currency', transaction_id: 'stripeSession' },
  newsletter_subscribe: { source: 'source' },
  newsletter_confirmed: {},
  partner_apply: { flow: 'slug' },
  promo_banner_click: { promo: 'slug' },
  contact_sales: { type: 'slug' },
  agent_created: { template: 'slug' },
  whatsapp_click: { location: 'slug' },
  chat_widget_open: { page: 'slug' },
  whatsapp_link_generated: { action: 'linkAction' },
} as const satisfies Record<string, Record<string, Rule>>;

export type TrackEvent = keyof typeof EVENTS;
export type TrackParams<E extends TrackEvent> = { [K in keyof (typeof EVENTS)[E]]?: string | number };

/** Deja solo los parámetros del evento con un valor válido. Exportada para las pruebas. */
export function cleanParams(event: TrackEvent, params: Record<string, unknown> = {}): Record<string, string | number> {
  const allowed: Record<string, Rule> = EVENTS[event];
  const out: Record<string, string | number> = {};
  for (const [key, rule] of Object.entries(allowed)) {
    const v = params[key];
    if (v !== undefined && RULES[rule](v)) out[key] = v as string | number;
  }
  return out;
}

/** Empuja el evento al `dataLayer` (aunque GTM no esté cargado: lo lee al cargar, si hay consentimiento). */
export function track<E extends TrackEvent>(event: E, params?: TrackParams<E>): void {
  if (typeof window === 'undefined') return;
  window.dataLayer = window.dataLayer ?? [];
  window.dataLayer.push({ event, ...cleanParams(event, params as Record<string, unknown> | undefined) });
}

/** Clave de almacenamiento local (el nombre se conserva: la Política de cookies lo lista así). */
const PURCHASE_KEY = 'gs_purchase_tracked';

/** `start_trial` una sola vez por sesión de Stripe (aunque recargue o vuelva con Atrás). */
export function trackStartTrialOnce(params: TrackParams<'start_trial'> & { transaction_id: string }): boolean {
  const seen = (storageGet(PURCHASE_KEY) ?? '').split(',').filter(Boolean);
  if (!RULES.stripeSession(params.transaction_id) || seen.includes(params.transaction_id)) return false;
  storageSet(PURCHASE_KEY, [...seen.slice(-9), params.transaction_id].join(','));
  track('start_trial', params);
  return true;
}

/** web-77: `source` del newsletter en la forma nueva (`blog-category-<id>`), aunque llegue la vieja con `:`. */
export function newsletterSourceSlug(source: string): string {
  return source.replace(/^(blog-post|blog-category):/, '$1-');
}

/** Texto interno (por ejemplo, el nombre de una plantilla) a slug: minúsculas, sin tildes, con guiones. */
export function analyticsSlug(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

// ── web-76: `sign_up` con el correo cifrado (conversiones mejoradas) y registro con Google ──────────────

/**
 * Correo normalizado como pide Google para las conversiones mejoradas: sin espacios y en minúsculas; en
 * gmail.com / googlemail.com, sin puntos ni lo que va después de `+` en la parte local.
 * https://support.google.com/google-ads/answer/13262500 (normalización de los datos proporcionados por el usuario)
 */
export function normalizeEmailForHash(email: string): string {
  const e = email.replace(/\s+/g, '').toLowerCase();
  const at = e.lastIndexOf('@');
  if (at <= 0) return e;
  let local = e.slice(0, at);
  const domain = e.slice(at + 1);
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    local = local.split('+')[0]!.replace(/\./g, '');
  }
  return `${local}@${domain}`;
}

/** SHA-256 en hexadecimal (minúsculas) con `crypto.subtle`. Null si el navegador no lo ofrece. */
export async function sha256Hex(text: string): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** ¿Aceptó la publicidad (`ads` en `gs_consent`)? */
function adsConsent(): boolean {
  if (typeof document === 'undefined') return false;
  return readConsent(document.cookie)?.ads === true;
}

/**
 * `sign_up` con los mismos parámetros de `track` y, solo con consentimiento de publicidad,
 * `user_data.sha256_email_address` (el correo normalizado y cifrado en el navegador). El correo en claro
 * nunca llega al `dataLayer`. Sin consentimiento o sin `crypto.subtle`, sale sin `user_data`.
 */
export async function trackSignUp(params: TrackParams<'sign_up'>, email?: string): Promise<void> {
  if (typeof window === 'undefined') return;
  let hash: string | null = null;
  if (email && adsConsent()) {
    hash = await sha256Hex(normalizeEmailForHash(email)).catch(() => null);
  }
  window.dataLayer = window.dataLayer ?? [];
  window.dataLayer.push({
    event: 'sign_up',
    ...cleanParams('sign_up', params as Record<string, unknown>),
    ...(hash && /^[a-f0-9]{64}$/.test(hash) ? { user_data: { sha256_email_address: hash } } : {}),
  });
}

/** Marcador en la URL de destino tras crear la cuenta con Google (`?signup=google`, `signup_promo=yes`). */
export const SIGNUP_MARKER = 'signup';
export const SIGNUP_PROMO_MARKER = 'signup_promo';
/** web-79: `signup_flow=partner_invite` cuando la cuenta con Google nació en la invitación del socio. */
export const SIGNUP_FLOW_MARKER = 'signup_flow';
export type GoogleSignupFlow = 'normal' | 'partner' | 'partner_invite';

/** Agrega el marcador al destino de siempre (`/welcome`, `/dashboard`, inicio de socio…) sin cambiarlo. */
export function withGoogleSignupMarker(href: string, promo: boolean, inviteFlow = false): string {
  const hashAt = href.indexOf('#');
  const path = hashAt === -1 ? href : href.slice(0, hashAt);
  const hash = hashAt === -1 ? '' : href.slice(hashAt);
  const extra = `${SIGNUP_MARKER}=google${promo ? `&${SIGNUP_PROMO_MARKER}=yes` : ''}${inviteFlow ? `&${SIGNUP_FLOW_MARKER}=partner_invite` : ''}`;
  return `${path}${path.includes('?') ? '&' : '?'}${extra}${hash}`;
}

/** La URL sin los marcadores (para `history.replaceState`). Null si no tenía `signup=google`. */
export function stripGoogleSignupMarker(
  pathname: string,
  search: string,
  hash = ''
): { url: string; promo: boolean; inviteFlow: boolean } | null {
  const p = new URLSearchParams(search);
  if (p.get(SIGNUP_MARKER) !== 'google') return null;
  const promo = p.get(SIGNUP_PROMO_MARKER) === 'yes';
  const inviteFlow = p.get(SIGNUP_FLOW_MARKER) === 'partner_invite';
  p.delete(SIGNUP_MARKER);
  p.delete(SIGNUP_PROMO_MARKER);
  p.delete(SIGNUP_FLOW_MARKER);
  const q = p.toString();
  return { url: `${pathname}${q ? `?${q}` : ''}${hash}`, promo, inviteFlow };
}

/**
 * `sign_up` del registro con Google una sola vez por usuario (aunque recargue antes de limpiar la URL).
 * Usa la misma clave de almacenamiento que `start_trial` (ya listada en la Política de cookies), con el
 * prefijo `su_`.
 */
export function trackGoogleSignUpOnce(
  userId: string,
  params: { flow: GoogleSignupFlow; promo: boolean },
  email?: string
): boolean {
  const mark = `su_${userId}`;
  if (!/^su_[A-Za-z0-9-]{1,64}$/.test(mark)) return false;
  const seen = (storageGet(PURCHASE_KEY) ?? '').split(',').filter(Boolean);
  if (seen.includes(mark)) return false;
  storageSet(PURCHASE_KEY, [...seen.slice(-9), mark].join(','));
  void trackSignUp({ method: 'google', flow: params.flow, promo: params.promo ? 'yes' : 'no' }, email);
  return true;
}
