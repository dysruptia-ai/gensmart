/**
 * web-64: lógica pura del panel Socios (sin React), con pruebas en partnersFormat.test.ts.
 */
import { partnerInvitePath, type PartnerCommissionView, type PartnerMeResponse } from '@gensmart/shared';
import { SITE_PUBLIC_ORIGIN } from '@/lib/app-links';
import { formatUsd } from '../Billing/billingFormat';

/**
 * web-79: enlace para compartir, la página de invitación del socio (web-80: `/partner/CODIGO` o, en inglés,
 * `/en/partner/CODIGO`). Ya no hay `?ref=`: es la única entrada de atribución.
 */
export function partnerLink(code: string, lang: 'es' | 'en' = 'es'): string {
  return `${SITE_PUBLIC_ORIGIN}${partnerInvitePath(code, lang)}`;
}

/** Monto en USD siempre con dos decimales, como Facturación ("US$7,25" / "$7.25"); los ajustes, con signo menos. */
export function formatPartnerUsd(amount: number, language: string): string {
  return formatUsd(amount, language, 2);
}

export type PartnerView = 'loading' | 'error' | 'join' | 'applied' | 'rejected' | 'suspended' | 'approved';

/** Qué pinta la pantalla según la respuesta de GET /api/partners/me. */
/** Mientras recarga se mantiene lo último que llegó (useApiData). */
export function partnerView(data: PartnerMeResponse | null, error: boolean): PartnerView {
  if (!data) return error ? 'error' : 'loading';
  if (!data.partner) return 'join';
  return data.partner.status;
}

/** Clave de i18n del estado de una fila y si lleva la fecha "se aprueba el…". */
export function commissionStatusInfo(c: Pick<PartnerCommissionView, 'status' | 'kind' | 'voidReason'>): {
  key: string;
  showHoldDate: boolean;
} {
  if (c.status === 'pending') return { key: c.kind === 'adjustment' ? 'adjustmentPending' : 'pending', showHoldDate: c.kind !== 'adjustment' };
  if (c.status === 'voided') return { key: c.voidReason === 'refunded' ? 'voidedRefunded' : 'voided', showHoldDate: false };
  return { key: c.status, showHoldDate: false };
}

/** Nombre del archivo del QR descargable. */
export function qrFileName(code: string, ext: 'png' | 'svg'): string {
  return `gensmart-${code.toLowerCase()}.${ext}`;
}

/** web-65: "Limpiar datos de la demo", una vez cada 24 horas. */
export const DEMO_RESET_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** Cuándo se puede volver a limpiar (ISO), o null si ya se puede. */
export function demoResetAvailableAt(resetAt: string | null, now: number): string | null {
  if (!resetAt) return null;
  const next = new Date(resetAt).getTime() + DEMO_RESET_INTERVAL_MS;
  return Number.isFinite(next) && next > now ? new Date(next).toISOString() : null;
}

export const PARTNER_KIT_ITEMS = ['whatsapp', 'email', 'social', 'bio'] as const;
export type PartnerKitItem = (typeof PARTNER_KIT_ITEMS)[number];
