/**
 * web-67: eventos al `dataLayer`. `track` solo hace `dataLayer.push`; GTM decide qué manda y a dónde
 * (y respeta el consentimiento). Sin datos personales: cada evento tiene una lista cerrada de parámetros
 * y cada valor un formato. Lo demás (correo, nombre, teléfono, ids de usuario, texto escrito por la
 * persona) se descarta antes de llegar al `dataLayer`.
 */
import { storageGet, storageSet } from './safe-storage';

type Rule = 'yesno' | 'slug' | 'number' | 'currency' | 'stripeSession';

/** Valores que pasan: `yes`/`no`; ids internos en minúsculas; números; `USD`; `cs_…` de Stripe. */
const RULES: Record<Rule, (v: unknown) => boolean> = {
  yesno: (v) => v === 'yes' || v === 'no',
  slug: (v) => typeof v === 'string' && /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(v) && v.length <= 40,
  number: (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0,
  currency: (v) => typeof v === 'string' && /^[A-Z]{3}$/.test(v),
  stripeSession: (v) => typeof v === 'string' && /^cs_(test|live)_[A-Za-z0-9]{10,200}$/.test(v),
};

/**
 * Eventos y sus parámetros permitidos (tabla de web-67, con `start_trial` desde web-73). Dónde salen:
 * - sign_up: /register (method email, flow normal), /register/google (method google, flow normal|partner),
 *   formulario de socios del sitio (method email, flow partner). `promo` yes|no.
 * - email_verified: /verify-email al confirmar el correo.
 * - onboarding_completed: último paso del cuestionario de bienvenida.
 * - begin_checkout: Plan y facturación, al pedir el Checkout de Stripe.
 * - start_trial: Plan y facturación al volver de Stripe (`?success=1…`), una vez por sesión de Stripe.
 * - newsletter_subscribe / newsletter_confirmed: banda del blog / página de confirmación.
 * - partner_apply: formulario de socios del sitio (flow site) o Socios en la plataforma (flow platform).
 * - promo_banner_click: barra de anuncio del sitio.
 * - contact_sales: /contacto (type demo|partner|directorio|recomendacion|comunidad) y diálogo de ventas (type sales).
 * - agent_created: asistente de agentes (`template` = plantilla elegida, si hay).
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
  newsletter_subscribe: { source: 'slug' },
  newsletter_confirmed: {},
  partner_apply: { flow: 'slug' },
  promo_banner_click: { promo: 'slug' },
  contact_sales: { type: 'slug' },
  agent_created: { template: 'slug' },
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
