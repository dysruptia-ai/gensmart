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

// ── web-85 ───────────────────────────────────────────────────────────────────

/**
 * Variación contra el mes anterior: `{ kind: 'up' | 'down', percent }`, `same` (igual) o `new` (el mes
 * anterior fue 0 y este no). El porcentaje va redondeado a entero.
 */
export type PeriodChange = { kind: 'up' | 'down'; percent: number } | { kind: 'same' } | { kind: 'new' };

export function periodChange(current: number, previous: number): PeriodChange {
  if (current === previous) return { kind: 'same' };
  if (previous === 0) return { kind: 'new' };
  const percent = Math.round((Math.abs(current - previous) / previous) * 100);
  return { kind: current > previous ? 'up' : 'down', percent };
}

/** "Compartir por WhatsApp": `https://wa.me/?text=` con el texto ya codificado (sin número: elige el socio). */
export function whatsappShareHref(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/** WhatsApp de soporte (`NEXT_PUBLIC_SUPPORT_WHATSAPP`, solo dígitos); null si no está configurado. */
export function supportWhatsappHref(rawNumber: string | undefined, text: string): string | null {
  const digits = (rawNumber ?? '').replace(/\D/g, '');
  if (digits.length < 8) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/** Marca local de "este navegador es del socio": la página de invitación no avisa el clic propio. */
export { PARTNER_SELF_CODE_KEY } from '../../site/invitation/inviteClick';

/** Query string de los filtros (sin vacíos). */
export function filterQuery(filters: Record<string, string | number | undefined | null>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : '';
}

/** Páginas de una lista paginada (al menos 1). */
export function pageCount(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
}

/** Descarga un CSV autenticado de la API (el token va en memoria: no sirve un enlace normal). */
export async function downloadCsv(path: string, fallbackName: string): Promise<void> {
  const { api } = await import('@/lib/api');
  const { blob, filename } = await api.download(path);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename ?? fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
