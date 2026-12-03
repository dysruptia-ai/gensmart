/**
 * web-64: programa de socios. Lo comparten la API (atribución, comisiones), la plataforma (panel)
 * y el sitio (cookie `gs_ref`, términos). Los números del programa están en `PARTNER_PROGRAM`
 * (constants) y los precios en `PRICING`: aquí no se repite ninguno.
 */
import { z } from 'zod';
import { PARTNER_PROGRAM, PRICING } from './constants/index';

/** Versión de los Términos del programa de socios (`lastUpdated` de content/legal/*partner*). */
export const PARTNER_TERMS_VERSION = '2026-12-03';

/** Días de retención: una comisión nace `pending` y pasa a `approved` si no hubo reembolso. */
export const PARTNER_HOLD_DAYS = 15;

/** Cookie de primera parte con el código del último enlace de socio abierto. */
export const PARTNER_REF_COOKIE = 'gs_ref';
/** 400 días: el tope que aplica Chrome a una cookie. */
export const PARTNER_REF_COOKIE_DAYS = 400;

/**
 * Formato: `NOMBRE-XXX`. El nombre son solo letras (2–12), así que una O o una I no se confunden con
 * un dígito; el sufijo aleatorio mezcla letras y dígitos y por eso va sin 0/O ni 1/I.
 */
export const PARTNER_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const PARTNER_CODE_REGEX = /^[A-Z]{2,12}-[A-HJ-NP-Z2-9]{3,4}$/;

/** Normaliza lo que llega de un enlace (`?ref=genner-4k7`) y valida el formato; null si no sirve. */
export function normalizePartnerCode(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toUpperCase();
  return PARTNER_CODE_REGEX.test(code) ? code : null;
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

/** Solicitud para unirse al programa (POST /api/partners/apply). */
export const partnerApplicationSchema = z.object({
  displayName: z.string().trim().min(2).max(120),
  country: z.string().trim().min(2).max(80),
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

/** Clic de un enlace de socio (POST /api/partners/click, público). */
export const partnerClickSchema = z.object({
  code: z.string().max(40),
  path: z.string().max(300).optional(),
});

export interface PartnerCommissionView {
  id: string;
  kind: PartnerCommissionKind;
  status: PartnerCommissionStatus;
  /** Nombre de la organización cliente (sin correos ni datos personales). */
  customer: string;
  invoiceNumber: number;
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
      } | null;
    };
