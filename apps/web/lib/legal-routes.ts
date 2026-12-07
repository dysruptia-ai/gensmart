/**
 * Rutas de las páginas legales: id, clave del registro y slug por idioma.
 * Liviano a propósito (lo usan `site-routes`, `proxy.ts` y los enlaces). El texto está
 * en `content/legal/{es,en}/<slug>.md`, que lee `lib/legal.ts` solo en el servidor;
 * el `id` y el `slug` del frontmatter tienen que coincidir con estos.
 */
export type LegalId = 'privacy' | 'terms' | 'cookies' | 'partnerTerms';

/** Id de página del registro de rutas (también es la clave de `SITE_LINKS`). */
export type LegalRouteId = 'legalPrivacy' | 'legalTerms' | 'legalCookies';

/** Id de ruta de cualquier documento legal, también de los que viven fuera de `/legal` (web-64). */
export type LegalDocRouteId = LegalRouteId | 'partnerTerms';

export interface LegalRoute {
  id: LegalId;
  routeId: LegalDocRouteId;
  slug: { es: string; en: string };
}

/** Las de `/legal/<slug>`. */
export interface LegalPageRoute extends LegalRoute {
  routeId: LegalRouteId;
}

/** Orden en que se listan entre sí (y en el pie). */
export const LEGAL_ROUTES: readonly LegalPageRoute[] = [
  { id: 'privacy', routeId: 'legalPrivacy', slug: { es: 'politica-de-privacidad', en: 'privacy-policy' } },
  { id: 'terms', routeId: 'legalTerms', slug: { es: 'terminos-del-servicio', en: 'terms-of-service' } },
  { id: 'cookies', routeId: 'legalCookies', slug: { es: 'politica-de-cookies', en: 'cookie-policy' } },
];

/**
 * web-64: Términos del programa de socios. Mismo Markdown y misma página que las legales, pero en
 * `/partners/terminos` y `/en/partners/terms` (ruta propia en lib/site-routes, no en `/legal`).
 */
export const PARTNER_TERMS_DOC: LegalRoute = {
  id: 'partnerTerms',
  routeId: 'partnerTerms',
  slug: { es: 'terminos-programa-de-socios', en: 'partner-program-terms' },
};

/** Todos los documentos legales (las de `/legal` y los Términos de socios). */
export const LEGAL_DOCS: readonly LegalRoute[] = [...LEGAL_ROUTES, PARTNER_TERMS_DOC];

/**
 * web-70: ancla estable del Anexo A de los Términos (textos modelo de aviso de IA). `lib/legal.ts`
 * se la pone al título; el editor del agente enlaza a ella desde Canales.
 */
export const TERMS_ANNEX_A_ANCHOR = { es: 'anexo-a', en: 'annex-a' } as const;
export const TERMS_ANNEX_A_HEADING = { es: 'Anexo A', en: 'Annex A' } as const;
