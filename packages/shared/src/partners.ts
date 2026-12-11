/**
 * web-64: programa de socios. Lo comparten la API (atribución, comisiones), la plataforma (panel)
 * y el sitio (cookie `gs_ref`, términos). Los números del programa están en `PARTNER_PROGRAM`
 * (constants) y los precios en `PRICING`: aquí no se repite ninguno.
 */
import { z } from 'zod';
import { PARTNER_PROGRAM, PRICING } from './constants/index';
import { passwordSchema, signupTimezoneSchema } from './validators/index';
import { signupRefSchema } from './welcome-survey';

/** Versión de los Términos del programa de socios (`lastUpdated` de content/legal/*partner*). */
export const PARTNER_TERMS_VERSION = '2026-12-05';

/** Días de retención: una comisión nace `pending` y pasa a `approved` si no hubo reembolso. */
export const PARTNER_HOLD_DAYS = 15;

/** Cookie de primera parte con el código del último enlace de socio abierto. */
export const PARTNER_REF_COOKIE = 'gs_ref';
/** 400 días: el tope que aplica Chrome a una cookie. */
export const PARTNER_REF_COOKIE_DAYS = 400;

/**
 * web-78: formato del código de socio: 10 caracteres al azar del alfabeto sin I, O, 0 ni 1 (no se
 * confunden al dictarlo o copiarlo), sin el nombre del socio. Ej.: `K7M2QX9PRT`. Siempre en mayúsculas.
 * (Antes, web-64: `NOMBRE-XXX`; no queda ninguno: la migración 106 los regeneró.)
 */
export const PARTNER_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const PARTNER_CODE_LENGTH = 10;
export const PARTNER_CODE_REGEX = /^[A-HJ-NP-Z2-9]{10}$/;

/**
 * Normaliza un código que llega de un enlace (`?ref=k7m2qx9prt`), de la cookie o escrito a mano
 * (`k7m2 qx9p rt`, `K7M2-QX9P-RT`): sin espacios ni guiones y en mayúsculas. null si no cumple el formato.
 */
export function normalizePartnerCode(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.replace(/[\s-]+/g, '').toUpperCase();
  return PARTNER_CODE_REGEX.test(code) ? code : null;
}

/**
 * web-79: página de invitación del socio, la única entrada de atribución del sitio (ya no hay `?ref=`).
 * web-80 (pedido de Nilson): español en `/partner/CODIGO` e inglés en `/en/partner/CODIGO`. Es `noindex` y
 * no sale en el sitemap. No choca con `/partners` (la página del programa) ni con sus subpáginas.
 */
export const PARTNER_INVITE_PATHS = { es: '/partner', en: '/en/partner' } as const;

/** web-80: las rutas de web-79; redirigen con 301 a `PARTNER_INVITE_PATHS` conservando el código. */
export const LEGACY_PARTNER_INVITE_PATHS = { es: '/invitacion', en: '/en/invitation' } as const;

/** Ruta de la invitación de un socio (`/partner/K7M2QX9PRT`). El código va tal cual, codificado. */
export function partnerInvitePath(code: string, lang: 'es' | 'en'): string {
  return `${PARTNER_INVITE_PATHS[lang]}/${encodeURIComponent(code)}`;
}

/**
 * Quién invita, para el bloque "Te invita": solo el nombre (decisión de Nilson: sin logo). Nunca el correo
 * ni otros datos privados del socio.
 */
export interface PartnerInviteInfo {
  /** El nombre de la ficha publicada del directorio o, sin ficha, el del socio (Admin › Socios). */
  name: string;
}

/**
 * GET /api/partners/invite/:code. `partner` es null para un código inexistente, con formato inválido o de
 * un socio que no está aprobado (la misma respuesta en los tres casos). `trialDays`: los días de prueba de
 * la configuración (`trial_duration_days`).
 */
export interface PartnerInviteResponse {
  partner: PartnerInviteInfo | null;
  trialDays: number;
}

export const PARTNER_STATUSES = ['applied', 'approved', 'rejected', 'suspended'] as const;
export type PartnerStatus = (typeof PARTNER_STATUSES)[number];

export const PARTNER_TIERS = ['referral', 'expert', 'elite'] as const;
export type PartnerTier = (typeof PARTNER_TIERS)[number];

export const PARTNER_COMMISSION_KINDS = ['commission', 'bonus', 'adjustment'] as const;
export type PartnerCommissionKind = (typeof PARTNER_COMMISSION_KINDS)[number];

export const PARTNER_COMMISSION_STATUSES = ['pending', 'approved', 'paid', 'voided'] as const;
export type PartnerCommissionStatus = (typeof PARTNER_COMMISSION_STATUSES)[number];

export type PartnerPlan = keyof typeof PRICING;
export type PartnerInterval = 'monthly' | 'quarterly' | 'yearly';

/** Precio de lista (USD) de un plan e intervalo; null si no existe. */
export function partnerListPrice(plan: string, interval: string): number | null {
  if (!(plan in PRICING)) return null;
  if (interval !== 'monthly' && interval !== 'quarterly' && interval !== 'yearly') return null;
  return PRICING[plan as PartnerPlan][interval];
}

export interface PartnerTerms {
  percent: number;
  invoices: number;
  bonusUsd: number;
  bonusOnInvoice: number;
}

/** Condiciones de un socio: las propias (Admin, web-65) o, si no tiene, las de `PARTNER_PROGRAM`. */
export function partnerTerms(own: { commissionPercent: number | null; commissionInvoices: number | null }): PartnerTerms {
  return {
    percent: own.commissionPercent ?? PARTNER_PROGRAM.commissionPercent,
    invoices: own.commissionInvoices ?? PARTNER_PROGRAM.commissionInvoices,
    bonusUsd: PARTNER_PROGRAM.bonusUsd,
    bonusOnInvoice: PARTNER_PROGRAM.bonusOnInvoice,
  };
}

/** Comisión en USD redondeada a centavos. */
export function commissionAmount(listPriceUsd: number, percent: number): number {
  return Math.round(listPriceUsd * percent) / 100;
}

// ── web-65: países, servicios y directorio ───────────────────────────────────

/** País del directorio y de la solicitud. `latam`: lo cubre un partner que trabaja en "toda Latinoamérica". */
export interface PartnerCountry {
  code: string;
  name: { es: string; en: string };
  latam: boolean;
}

/** Los países del filtro del directorio (design/web: `PAISES`). El sitio los usa como `COUNTRIES`. */
export const PARTNER_COUNTRIES: readonly PartnerCountry[] = [
  { code: 'ar', name: { es: 'Argentina', en: 'Argentina' }, latam: true },
  { code: 'bo', name: { es: 'Bolivia', en: 'Bolivia' }, latam: true },
  { code: 'br', name: { es: 'Brasil', en: 'Brazil' }, latam: true },
  { code: 'cl', name: { es: 'Chile', en: 'Chile' }, latam: true },
  { code: 'co', name: { es: 'Colombia', en: 'Colombia' }, latam: true },
  { code: 'cr', name: { es: 'Costa Rica', en: 'Costa Rica' }, latam: true },
  { code: 'ec', name: { es: 'Ecuador', en: 'Ecuador' }, latam: true },
  { code: 'sv', name: { es: 'El Salvador', en: 'El Salvador' }, latam: true },
  { code: 'es', name: { es: 'España', en: 'Spain' }, latam: false },
  { code: 'us', name: { es: 'Estados Unidos', en: 'United States' }, latam: false },
  { code: 'gt', name: { es: 'Guatemala', en: 'Guatemala' }, latam: true },
  { code: 'hn', name: { es: 'Honduras', en: 'Honduras' }, latam: true },
  { code: 'mx', name: { es: 'México', en: 'Mexico' }, latam: true },
  { code: 'ni', name: { es: 'Nicaragua', en: 'Nicaragua' }, latam: true },
  { code: 'pa', name: { es: 'Panamá', en: 'Panama' }, latam: true },
  { code: 'py', name: { es: 'Paraguay', en: 'Paraguay' }, latam: true },
  { code: 'pe', name: { es: 'Perú', en: 'Peru' }, latam: true },
  { code: 'pr', name: { es: 'Puerto Rico', en: 'Puerto Rico' }, latam: true },
  { code: 'do', name: { es: 'República Dominicana', en: 'Dominican Republic' }, latam: true },
  { code: 'uy', name: { es: 'Uruguay', en: 'Uruguay' }, latam: true },
  { code: 've', name: { es: 'Venezuela', en: 'Venezuela' }, latam: true },
];

/** "Otro" en el selector de país de la solicitud. */
export const PARTNER_COUNTRY_OTHER = 'other';
/** Toda Latinoamérica, en los países de una ficha del directorio. */
export const PARTNER_COUNTRY_LATAM = 'latam';

export const PARTNER_SERVICES = ['implementation', 'training', 'maintenance'] as const;
export type PartnerService = (typeof PARTNER_SERVICES)[number];
export const PARTNER_LANGUAGES = ['es', 'en'] as const;
export type PartnerLanguage = (typeof PARTNER_LANGUAGES)[number];

/** País de una solicitud: un código de `PARTNER_COUNTRIES` u "other". Las solicitudes de antes (texto libre) se muestran tal cual. */
export function isPartnerCountryCode(value: string): boolean {
  return value === PARTNER_COUNTRY_OTHER || PARTNER_COUNTRIES.some((c) => c.code === value);
}

/** Nombre del país de una solicitud: el del código, "Otro"/"Other", o el texto libre de antes. */
export function partnerCountryLabel(value: string, lang: 'es' | 'en'): string {
  if (value === PARTNER_COUNTRY_OTHER) return lang === 'es' ? 'Otro' : 'Other';
  return PARTNER_COUNTRIES.find((c) => c.code === value)?.name[lang] ?? value;
}

/** Solicitud para unirse al programa (POST /api/partners/apply). */
export const partnerApplicationSchema = z.object({
  displayName: z.string().trim().min(2).max(120),
  // web-65: un código de PARTNER_COUNTRIES u "other" (el selector); las de antes eran texto libre
  country: z.string().trim().refine(isPartnerCountryCode, { message: 'Invalid country' }),
  website: z
    .string()
    .trim()
    .max(300)
    .refine((v) => v === '' || /^https?:\/\/[^\s]+\.[^\s]+$/i.test(v), { message: 'Invalid URL' })
    .optional()
    .default(''),
  promotionPlan: z.string().trim().min(10).max(2000),
  language: z.enum(['es', 'en']),
  acceptTerms: z.literal(true),
});
export type PartnerApplicationInput = z.infer<typeof partnerApplicationSchema>;

/**
 * web-65: registro de socio en un solo paso desde /partners. El nombre o empresa es a la vez el nombre de
 * la persona, el de su organización y el del socio. Acepta los Términos del servicio y la Política de
 * privacidad (`acceptServiceTerms`, como /register) y los Términos del programa (`acceptTerms`).
 */
export const partnerSignupDraftSchema = partnerApplicationSchema.extend({
  acceptServiceTerms: z.literal(true),
  /** `?ref=` o la cookie `gs_ref`: atribución, como en /register. */
  ref: signupRefSchema.optional(),
  /** web-71b: zona horaria del navegador, como en /register. */
  timezone: signupTimezoneSchema,
});
export type PartnerSignupDraft = z.infer<typeof partnerSignupDraftSchema>;

/** POST /api/auth/register-partner (correo y contraseña). */
export const partnerSignupSchema = partnerSignupDraftSchema.extend({
  email: z.string().trim().email().max(254),
  password: passwordSchema,
  turnstileToken: z.string().min(1),
});
export type PartnerSignupInput = z.infer<typeof partnerSignupSchema>;

/** POST /api/auth/partner-draft (antes de "Continuar con Google"): los datos quedan en el servidor con un token corto. */
export const partnerDraftRequestSchema = partnerSignupDraftSchema.extend({
  turnstileToken: z.string().min(1),
});

/** Clic de un enlace de socio (POST /api/partners/click, público). */
export const partnerClickSchema = z.object({
  code: z.string().max(40),
  path: z.string().max(300).optional(),
});

export interface PartnerCommissionView {
  id: string;
  kind: PartnerCommissionKind;
  status: PartnerCommissionStatus;
  /** Nombre de la organización cliente (sin correos ni datos personales). Vacío en un ajuste manual. */
  customer: string;
  /** null en un ajuste manual de Admin (no viene de una factura). */
  invoiceNumber: number | null;
  /** web-65: motivo que escribió Admin (anulación o ajuste manual). */
  note: string | null;
  amountUsd: number;
  holdUntil: string;
  voidReason: string | null;
  createdAt: string;
}

export interface PartnerPeriodStats {
  clicks: number;
  signups: number;
  payingCustomers: number;
}

/** GET /api/partners/me */
export type PartnerMeResponse =
  | { partner: null; program: PartnerTerms; termsVersion: string }
  | {
      partner: {
        status: PartnerStatus;
        tier: PartnerTier;
        code: string;
        createdAt: string;
        terms: PartnerTerms;
        termsVersion: string;
      };
      program: PartnerTerms;
      termsVersion: string;
      /** Solo con `status: 'approved'`. */
      dashboard: {
        month: PartnerPeriodStats;
        total: PartnerPeriodStats;
        totals: Record<PartnerCommissionStatus, number>;
        commissions: PartnerCommissionView[];
        /** web-65: pagos registrados por Admin (transferencias). */
        payouts: PartnerPayoutView[];
        /** web-65: su agente de demo, si ya lo creó. */
        demoAgent: PartnerDemoAgentView | null;
      } | null;
    };

export interface PartnerPayoutView {
  id: string;
  amountUsd: number;
  /** AAAA-MM-DD */
  paidAt: string;
  reference: string;
}

export interface PartnerDemoAgentView {
  id: string;
  name: string;
  status: string;
  /** Última vez que se limpiaron sus datos (como máximo una vez al día). */
  resetAt: string | null;
  messagesUsed: number;
  messagesLimit: number;
  contacts: number;
  contactsLimit: number;
}

// ── web-65: Admin › Socios ──────────────────────────────────────────────────

export const PARTNER_ADMIN_ACTIONS = ['approve', 'reject', 'suspend', 'reactivate'] as const;
export type PartnerAdminAction = (typeof PARTNER_ADMIN_ACTIONS)[number];

export const partnerStatusActionSchema = z.object({
  action: z.enum(PARTNER_ADMIN_ACTIONS),
  /** Motivo opcional (se manda por correo al rechazar). */
  reason: z.string().trim().max(1000).optional().default(''),
});

/** Nivel y condiciones propias. null = las de PARTNER_PROGRAM. */
export const partnerTermsUpdateSchema = z.object({
  tier: z.enum(PARTNER_TIERS),
  commissionPercent: z.number().gt(0).max(100).multipleOf(0.01).nullable(),
  commissionInvoices: z.number().int().min(1).max(120).nullable(),
});

export const partnerVoidSchema = z.object({ note: z.string().trim().min(3).max(500) });

/** Con centavos como mucho (no 1.005). */
export function isUsdAmount(v: number): boolean {
  return Number.isFinite(v) && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
}

/** Ajuste manual: suma o resta (nunca 0), con motivo. */
export const partnerAdjustmentSchema = z.object({
  amountUsd: z.number().refine((v) => v !== 0 && Math.abs(v) <= 100000 && isUsdAmount(v), { message: 'Invalid amount' }),
  note: z.string().trim().min(3).max(500),
});

export const partnerPayoutSchema = z.object({
  /** AAAA-MM-DD */
  paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amountUsd: z.number().positive().refine(isUsdAmount, { message: 'Invalid amount' }),
  reference: z.string().trim().min(2).max(200),
  note: z.string().trim().max(1000).optional().default(''),
});

/** Ficha pública del directorio (la edita Admin). Los logos van aparte (subida de imagen). */
export const partnerDirectoryProfileSchema = z.object({
  partnerId: z.string().uuid().nullable(),
  name: z.string().trim().min(2).max(120),
  url: z.string().trim().max(300).refine((v) => /^https?:\/\/[^\s]+\.[^\s]+$/i.test(v), { message: 'Invalid URL' }),
  services: z.array(z.enum(PARTNER_SERVICES)).max(PARTNER_SERVICES.length),
  countries: z
    .array(z.string().refine((c) => c === PARTNER_COUNTRY_LATAM || PARTNER_COUNTRIES.some((p) => p.code === c)))
    .max(PARTNER_COUNTRIES.length + 1),
  languages: z.array(z.enum(PARTNER_LANGUAGES)).min(1).max(PARTNER_LANGUAGES.length),
  tagEs: z.string().trim().min(2).max(120),
  tagEn: z.string().trim().min(2).max(120),
  descriptionEs: z.string().trim().min(10).max(600),
  descriptionEn: z.string().trim().min(10).max(600),
  published: z.boolean(),
  sortOrder: z.number().int().min(0).max(100000),
});
export type PartnerDirectoryProfileInput = z.infer<typeof partnerDirectoryProfileSchema>;

export interface PartnerDirectoryLogo {
  src: string;
  width: number;
  height: number;
}

/** Ficha pública (GET /api/partners/directory). Ya en el idioma pedido. */
export interface PublicDirectoryPartner {
  id: string;
  name: string;
  url: string;
  /** Logo en el idioma pedido (o el del otro idioma si no hay); null sin logo. */
  logo: PartnerDirectoryLogo | null;
  services: PartnerService[];
  countries: string[];
  languages: PartnerLanguage[];
  tag: string;
  description: string;
}
