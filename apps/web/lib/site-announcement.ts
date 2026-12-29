/**
 * Barra de anuncio del sitio público (`components/site/AnnounceBar`).
 *
 * web-66b: promoción de Navidad (código NAVIDAD25, decisión de GenSmart). La barra solo se pinta si
 * `NEXT_PUBLIC_CHRISTMAS_PROMO_CODE` tiene un código válido Y la fecha está entre `startsAt` y `endsAt`
 * (del 10 de diciembre de 2026 00:00 al 15 de enero de 2027 23:59 en Bogotá). Sin código no hay barra. El botón lleva a `/register?promo=…`:
 * el código viaja por el registro, queda en la organización y el checkout lo aplica (la API lo valida
 * contra `CHRISTMAS_PROMO_CODE` y contra Stripe).
 *
 * El porcentaje, los planes y la fecha salen de `CHRISTMAS_PROMO` (@gensmart/shared), igual que en la API.
 */
import { CHRISTMAS_PROMO, checkoutPromoCodeSchema, isPromoWindowOpen } from '@gensmart/shared';
import type { SiteLanguage } from './site-routes';

export interface SiteAnnouncementCopy {
  /** Etiqueta corta. */
  tag: string;
  /** Texto corto; empieza por `{percent}%` (CHRISTMAS_PROMO.percent), que la barra pinta aparte. */
  text: string;
  /** Fin, corto ("Hasta el 15 de enero"); `{endDay}` = último día, sin año. */
  until: string;
  /** Texto del botón. */
  cta: string;
  /** Condiciones completas (barra y Precios); `{startDate}`, `{endDate}`, `{percent}`, `{plans}`. */
  terms: string;
}

export interface SiteAnnouncement {
  /** Código de promoción de Stripe (de la variable de entorno). Vacío = no hay barra. */
  promoCode: string;
  copy: Record<SiteLanguage, SiteAnnouncementCopy>;
  /** Inicio (incluido) y fin (exclusivo) en ISO 8601 con zona. */
  startsAt: string;
  endsAt: string;
}

export const SITE_ANNOUNCEMENT: SiteAnnouncement = {
  // Next.js reemplaza NEXT_PUBLIC_* al compilar (las páginas del sitio son estáticas)
  promoCode: process.env.NEXT_PUBLIC_CHRISTMAS_PROMO_CODE ?? '',
  copy: {
    es: {
      tag: 'Navidad',
      text: '{percent}% de descuento en tu primer pago',
      until: 'Hasta el {endDay}',
      cta: 'Usar el descuento',
      terms:
        'Del {startDate} al {endDate}. {percent}% en el primer pago de los planes {plans} (mensual, trimestral o anual). No aplica a Enterprise.',
    },
    en: {
      tag: 'Christmas',
      text: '{percent}% off your first payment',
      until: 'Until {endDay}',
      cta: 'Get the discount',
      terms:
        'From {startDate} to {endDate}. {percent}% off the first payment of the {plans} plans (monthly, quarterly or yearly). Does not apply to Enterprise.',
    },
  },
  startsAt: CHRISTMAS_PROMO.startsAt,
  endsAt: CHRISTMAS_PROMO.endsAt,
};

function hasCode(announcement: SiteAnnouncement): boolean {
  return checkoutPromoCodeSchema.safeParse(announcement.promoCode).success;
}

/** ¿Se muestra el anuncio en este momento? Código con formato válido y fecha entre `startsAt` y `endsAt`. */
export function isAnnouncementActive(announcement: SiteAnnouncement, now: number = Date.now()): boolean {
  return hasCode(announcement) && isPromoWindowOpen(announcement.startsAt, announcement.endsAt, now);
}

/**
 * ¿Va en el HTML generado ahora? Hay código y no terminó, aunque no haya empezado: las páginas son estáticas
 * y pueden compilarse antes del inicio. Un script en línea lo oculta antes del primer pintado mientras no
 * esté vigente (`promoGateScript`), así el día del inicio aparece sin salto de diseño y sin volver a compilar.
 */
export function shouldPrerenderAnnouncement(announcement: SiteAnnouncement, now: number = Date.now()): boolean {
  const end = Date.parse(announcement.endsAt);
  return hasCode(announcement) && Number.isFinite(end) && now < end;
}

/** Script en línea: oculta el elemento antes del primer pintado si la promoción no está vigente en el navegador. */
export function promoGateScript(announcement: SiteAnnouncement, elementId: string): string {
  const start = Date.parse(announcement.startsAt);
  const end = Date.parse(announcement.endsAt);
  return `(function(){var e=document.getElementById(${JSON.stringify(elementId)}),n=Date.now();if(e&&(n<${start}||n>=${end}))e.style.display='none';})();`;
}

const PLAN_LABELS: Record<string, string> = { solo: 'Solo', starter: 'Starter', pro: 'Pro' };

/** Textos ya resueltos, con la oferta partida para la barra: el porcentaje va aparte, en grande. */
export interface AnnouncementText extends SiteAnnouncementCopy {
  /** "25%", de `CHRISTMAS_PROMO.percent`. */
  percent: string;
  /** `text` sin el porcentaje: "de descuento en tu primer pago". */
  offer: string;
}

/** Textos del anuncio en un idioma, con el porcentaje, los planes y la fecha de fin (en Bogotá) ya puestos. */
export function announcementCopy(announcement: SiteAnnouncement, lang: SiteLanguage): AnnouncementText {
  const c = announcement.copy[lang];
  const names = CHRISTMAS_PROMO.plans.map((p) => PLAN_LABELS[p] ?? p);
  const plans = `${names.slice(0, -1).join(', ')} ${lang === 'es' ? 'y' : 'and'} ${names[names.length - 1]}`;
  const zone = { timeZone: 'America/Bogota' } as const;
  const start = new Date(Date.parse(announcement.startsAt));
  // endsAt es exclusivo (00:00 del día siguiente): se muestra el último día válido
  const last = new Date(Date.parse(announcement.endsAt) - 1);
  const values: Record<string, string> = {
    percent: String(CHRISTMAS_PROMO.percent),
    plans,
    startDate: new Intl.DateTimeFormat(lang, { ...zone, dateStyle: 'long' }).format(start),
    endDate: new Intl.DateTimeFormat(lang, { ...zone, dateStyle: 'long' }).format(last),
    endDay: new Intl.DateTimeFormat(lang, { ...zone, day: 'numeric', month: 'long' }).format(last),
  };
  const fill = (s: string) => s.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);
  return {
    tag: c.tag,
    text: fill(c.text),
    percent: `${values.percent}%`,
    offer: fill(c.text.replace(/^\{percent\}%\s*/, '')),
    until: fill(c.until),
    cta: c.cta,
    terms: fill(c.terms),
  };
}
