/**
 * web-67: convención única de UTM. Todo enlace con UTM que sale de GenSmart hacia el sitio pasa por aquí.
 *
 * - Valores en minúsculas, con guiones y sin tildes (`UTM_VALUE`).
 * - Nunca en enlaces internos del sitio: GA4 abriría una sesión nueva y perdería la fuente real.
 */

/** Valores de UTM permitidos: minúsculas, números y guiones (sin tildes, ni `_`, ni guiones dobles). */
export const UTM_VALUE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Fuentes, medios y campañas que ya usamos. */
export const UTM = {
  /** Correos de la plataforma (`gensmart / email / welcome`…). `utm_content` = qué enlace del correo. */
  platformEmail: {
    source: 'gensmart',
    medium: 'email',
    campaigns: { welcome: 'welcome' },
  },
  /** Newsletter: la campaña es el id corto de cada envío (`newsletter / email / <id>`). */
  newsletter: {
    source: 'newsletter',
    medium: 'email',
  },
  /** «Funciona con GenSmart» del widget (`widget / referral / powered-by`, `utm_content` = slug de la org). */
  widget: {
    source: 'widget',
    medium: 'referral',
    campaigns: { poweredBy: 'powered-by' },
  },
} as const;

export interface UtmTag {
  source: string;
  medium: string;
  campaign: string;
  content?: string;
}

/** `utm_source=…&utm_medium=…&utm_campaign=…[&utm_content=…]`, cada valor con `encodeURIComponent`. */
export function utmQuery({ source, medium, campaign, content }: UtmTag): string {
  const pairs: Array<[string, string]> = [
    ['utm_source', source],
    ['utm_medium', medium],
    ['utm_campaign', campaign],
  ];
  if (content) pairs.push(['utm_content', content]);
  return pairs.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
}

/** Agrega los UTM a una URL absoluta, antes del `#` si lo hay. */
export function withUtmTag(url: string, tag: UtmTag): string {
  const [base, hash] = url.split('#', 2) as [string, string | undefined];
  return `${base}${base.includes('?') ? '&' : '?'}${utmQuery(tag)}${hash !== undefined ? `#${hash}` : ''}`;
}
