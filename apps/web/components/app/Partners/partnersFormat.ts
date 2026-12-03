/**
 * web-64: lógica pura del panel Socios (sin React), con pruebas en partnersFormat.test.ts.
 */
import type { PartnerCommissionView, PartnerMeResponse } from '@gensmart/shared';
import { SITE_PUBLIC_ORIGIN } from '@/lib/app-links';
import { formatUsd } from '../Billing/billingFormat';

/** Enlace para compartir: sirve en cualquier página del sitio. */
export function partnerLink(code: string): string {
  return `${SITE_PUBLIC_ORIGIN}/?ref=${encodeURIComponent(code)}`;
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
