/**
 * web-86: datos de pago y documento fiscal de los socios.
 * - Asistente del formulario fiscal del IRS (W-9, W-8BEN, W-8BEN-E).
 * - Método de pago (Wise, PayPal, cuenta bancaria) con validaciones: correo, IBAN (dígito de control
 *   mod 97), ABA (9 dígitos con su dígito de control), SWIFT/BIC (8 u 11) y número de cuenta.
 * - Máscaras: lo único que el navegador del socio vuelve a ver después de guardar.
 * Los datos completos se cifran en la API (partner-payout-crypto.ts); aquí no hay nada secreto.
 */
import { z } from 'zod';

// ── Documento fiscal ─────────────────────────────────────────────────────────

export const PARTNER_ENTITY_TYPES = ['person', 'company'] as const;
export type PartnerEntityType = (typeof PARTNER_ENTITY_TYPES)[number];

export const PARTNER_TAX_FORMS = ['W-9', 'W-8BEN', 'W-8BEN-E'] as const;
export type PartnerTaxForm = (typeof PARTNER_TAX_FORMS)[number];

/** Formularios oficiales del IRS (PDF rellenable) y su página de instrucciones. */
export const IRS_FORM_LINKS: Record<PartnerTaxForm, { pdf: string; about: string }> = {
  'W-9': { pdf: 'https://www.irs.gov/pub/irs-pdf/fw9.pdf', about: 'https://www.irs.gov/forms-pubs/about-form-w-9' },
  'W-8BEN': { pdf: 'https://www.irs.gov/pub/irs-pdf/fw8ben.pdf', about: 'https://www.irs.gov/forms-pubs/about-form-w-8-ben' },
  'W-8BEN-E': { pdf: 'https://www.irs.gov/pub/irs-pdf/fw8bene.pdf', about: 'https://www.irs.gov/forms-pubs/about-form-w-8-ben-e' },
};

/**
 * Las dos preguntas del asistente: ¿persona o empresa? y ¿ciudadano/residente de EE. UU. (o empresa
 * constituida en EE. UU.)? → W-9 para cualquiera de EE. UU.; fuera de EE. UU., W-8BEN (persona) o W-8BEN-E (empresa).
 */
export function partnerTaxFormFor(entity: PartnerEntityType, usPerson: boolean): PartnerTaxForm {
  if (usPerson) return 'W-9';
  return entity === 'company' ? 'W-8BEN-E' : 'W-8BEN';
}

/** `tax_form`: el formulario del IRS (obligatorio para cobrar). `invoice`: cuenta de cobro o factura (opcional). */
export const PARTNER_DOCUMENT_KINDS = ['tax_form', 'invoice'] as const;
export type PartnerDocumentKind = (typeof PARTNER_DOCUMENT_KINDS)[number];

/** `pending` = no hay documento vigente (no se guarda: es la ausencia de fila). */
export const PARTNER_DOCUMENT_STATUSES = ['pending', 'in_review', 'approved', 'rejected'] as const;
export type PartnerDocumentStatus = (typeof PARTNER_DOCUMENT_STATUSES)[number];

export const PARTNER_DOCUMENT_MAX_BYTES = 5 * 1024 * 1024;

/** Campos del formulario (multipart) que acompañan al PDF del formulario fiscal. */
export const partnerTaxDocumentMetaSchema = z
  .object({
    entityType: z.enum(PARTNER_ENTITY_TYPES),
    usPerson: z.enum(['true', 'false']).transform((v) => v === 'true'),
    formType: z.enum(PARTNER_TAX_FORMS),
  })
  .refine((v) => partnerTaxFormFor(v.entityType, v.usPerson) === v.formType, {
    message: 'The form does not match the answers',
    path: ['formType'],
  });

export const partnerDocumentReviewSchema = z
  .object({
    decision: z.enum(['approve', 'reject']),
    reason: z.string().trim().max(500).optional().default(''),
  })
  .refine((v) => v.decision === 'approve' || v.reason.length >= 3, { message: 'A reason is required to reject', path: ['reason'] });

// ── Método de pago ───────────────────────────────────────────────────────────

export const PARTNER_PAYOUT_METHODS = ['wise', 'paypal', 'bank'] as const;
export type PartnerPayoutMethod = (typeof PARTNER_PAYOUT_METHODS)[number];

export const PARTNER_BANK_ACCOUNT_TYPES = ['checking', 'savings'] as const;
export type PartnerBankAccountType = (typeof PARTNER_BANK_ACCOUNT_TYPES)[number];

/** Largo del IBAN por país (registro SWIFT del IBAN). Un país de esta lista pide IBAN en vez de número + SWIFT. */
export const IBAN_LENGTHS: Readonly<Record<string, number>> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BR: 29, BY: 28, CH: 21, CR: 22, CY: 28,
  CZ: 24, DE: 22, DK: 18, DO: 28, EE: 20, EG: 29, ES: 24, FI: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18,
  GR: 27, GT: 28, HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32,
  LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MD: 24, ME: 22, MK: 19, MR: 27, MT: 31, MU: 30, NL: 18, NO: 15, PK: 24,
  PL: 28, PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, SA: 24, SC: 31, SE: 24, SI: 19, SK: 24, SM: 27, ST: 25, SV: 28,
  TL: 23, TN: 24, TR: 26, UA: 29, VA: 22, VG: 24, XK: 20,
};

export function usesIban(country: string): boolean {
  return Object.prototype.hasOwnProperty.call(IBAN_LENGTHS, country.toUpperCase());
}

/** Quita espacios y guiones y pasa a mayúsculas (como se escribe un IBAN o un SWIFT a mano). */
export function compactCode(v: string): string {
  return v.replace(/[\s-]+/g, '').toUpperCase();
}

/** IBAN: país conocido, largo del país y dígito de control (mod 97 = 1). */
export function isValidIban(raw: string): boolean {
  const iban = compactCode(raw);
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  const len = IBAN_LENGTHS[iban.slice(0, 2)];
  if (!len || iban.length !== len) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const n = ch >= 'A' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of n) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
}

/** ABA (routing number de EE. UU.): 9 dígitos y 3·(d1+d4+d7) + 7·(d2+d5+d8) + (d3+d6+d9) múltiplo de 10. */
export function isValidAba(raw: string): boolean {
  const aba = raw.replace(/\s+/g, '');
  if (!/^[0-9]{9}$/.test(aba)) return false;
  const d = aba.split('').map(Number) as number[];
  const sum = 3 * (d[0]! + d[3]! + d[6]!) + 7 * (d[1]! + d[4]! + d[7]!) + (d[2]! + d[5]! + d[8]!);
  return sum % 10 === 0;
}

/** SWIFT/BIC: 4 letras de banco, 2 de país, 2 de ubicación y, opcional, 3 de sucursal (8 u 11). */
export function isValidSwift(raw: string): boolean {
  return /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(compactCode(raw));
}

/** Número de cuenta: solo dígitos, con guiones entre grupos si el banco los usa; de 4 a 34 dígitos. */
export function isValidAccountNumber(raw: string): boolean {
  const v = raw.replace(/\s+/g, '');
  if (!/^[0-9]+(-[0-9]+)*$/.test(v)) return false;
  const digits = v.replace(/-/g, '').length;
  return digits >= 4 && digits <= 34;
}

const emailField = z.string().trim().toLowerCase().max(254).email();

const bankMethodObject = z.object({
  method: z.literal('bank'),
  holderName: z.string().trim().min(2).max(120),
  bankName: z.string().trim().min(2).max(120),
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/),
  accountType: z.enum(PARTNER_BANK_ACCOUNT_TYPES),
  accountNumber: z.string().trim().max(60).optional().default(''),
  iban: z.string().trim().max(60).optional().default(''),
  swift: z.string().trim().max(20).optional().default(''),
  aba: z.string().trim().max(20).optional().default(''),
});

/**
 * El método de pago. Unión por `method` (los errores quedan en su campo, no en un `invalid_union`); las
 * reglas del banco por país van después: país con IBAN → IBAN válido y del mismo país (SWIFT opcional);
 * EE. UU. → cuenta + ABA; el resto → cuenta + SWIFT. Los códigos de error son los de `message`.
 */
export const partnerPayoutMethodSchema = z
  .discriminatedUnion('method', [
    z.object({ method: z.literal('wise'), email: emailField }),
    z.object({ method: z.literal('paypal'), email: emailField }),
    bankMethodObject,
  ])
  .superRefine((v, ctx) => {
    if (v.method !== 'bank') return;
    const issue = (path: string, message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
    if (usesIban(v.country)) {
      // País con IBAN: el IBAN (que ya lleva el número de cuenta) y el SWIFT opcional
      if (!isValidIban(v.iban)) issue('iban', 'INVALID_IBAN');
      else if (compactCode(v.iban).slice(0, 2) !== v.country) issue('iban', 'IBAN_COUNTRY_MISMATCH');
      if (v.accountNumber && !isValidAccountNumber(v.accountNumber)) issue('accountNumber', 'INVALID_ACCOUNT_NUMBER');
      if (v.swift && !isValidSwift(v.swift)) issue('swift', 'INVALID_SWIFT');
      return;
    }
    if (!isValidAccountNumber(v.accountNumber)) issue('accountNumber', 'INVALID_ACCOUNT_NUMBER');
    if (v.country === 'US') {
      if (!isValidAba(v.aba)) issue('aba', 'INVALID_ABA');
      if (v.swift && !isValidSwift(v.swift)) issue('swift', 'INVALID_SWIFT');
    } else if (!isValidSwift(v.swift)) {
      issue('swift', 'INVALID_SWIFT');
    }
  })
  .transform((v) =>
    v.method !== 'bank'
      ? v
      : {
          ...v,
          iban: v.iban ? compactCode(v.iban) : '',
          swift: v.swift ? compactCode(v.swift) : '',
          aba: v.aba.replace(/\s+/g, ''),
          accountNumber: v.accountNumber.replace(/\s+/g, ''),
        }
  );

export type PartnerPayoutMethodInput = z.input<typeof partnerPayoutMethodSchema>;
/** Lo que se cifra: el método completo, ya validado y normalizado. */
export type PartnerPayoutDetails = z.output<typeof partnerPayoutMethodSchema>;

/** `p***@gmail.com`: la primera letra y el dominio. */
export function maskPayoutEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0 || at === email.length - 1) return '***';
  return `${Array.from(email.slice(0, at))[0]!.toLowerCase()}***@${email.slice(at + 1).toLowerCase()}`;
}

/** `****1234`: los últimos 4 dígitos o caracteres de la cuenta (o del IBAN). */
export function maskAccount(value: string): string {
  const compact = value.replace(/[\s-]+/g, '');
  if (compact.length < 4) return '****';
  return `****${compact.slice(-4)}`;
}

/** Lo que se guarda en claro y se muestra: nunca el dato completo. */
export function maskPayoutDetails(d: PartnerPayoutDetails): string {
  if (d.method === 'bank') return maskAccount(d.iban || d.accountNumber);
  return maskPayoutEmail(d.email);
}

function nameTokens(v: string): string[] {
  return v
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1);
}

/**
 * ¿El titular coincide con alguno de los nombres del socio (el de la persona o el de su ficha)? Coincide
 * si todas las palabras del más corto están en el otro ("Ana Pérez" ↔ "ANA MARIA PEREZ GOMEZ"). Si no, se
 * guarda igual y se muestra un aviso (a Admin también).
 */
export function holderMatchesPartner(holder: string, names: ReadonlyArray<string | null | undefined>): boolean {
  const h = nameTokens(holder);
  if (!h.length) return false;
  return names.some((n) => {
    const t = nameTokens(n ?? '');
    if (!t.length) return false;
    const [short, long] = t.length <= h.length ? [t, new Set(h)] : [h, new Set(t)];
    return short.every((x) => long.has(x));
  });
}

// ── Lo que ve el socio y lo que ve Admin ─────────────────────────────────────

export interface PartnerDocumentView {
  id: string;
  kind: PartnerDocumentKind;
  status: Exclude<PartnerDocumentStatus, 'pending'>;
  formType: PartnerTaxForm | null;
  entityType: PartnerEntityType | null;
  usPerson: boolean | null;
  sizeBytes: number;
  rejectionReason: string | null;
  uploadedAt: string;
  reviewedAt: string | null;
}

export interface PartnerPayoutMethodView {
  method: PartnerPayoutMethod;
  /** `p***@gmail.com` / `****1234`. */
  masked: string;
  /** Solo banco: el titular no coincide con el nombre del socio. */
  holderMismatch: boolean;
  updatedAt: string;
}

export interface PartnerPayoutMethodHistoryItem {
  method: PartnerPayoutMethod;
  masked: string;
  createdAt: string;
  replacedAt: string | null;
}

/** Qué falta para que salga el pago (el orden es el del aviso). */
export const PARTNER_PAYOUT_BLOCKERS = ['missing_document', 'document_in_review', 'document_rejected', 'missing_method'] as const;
export type PartnerPayoutBlocker = (typeof PARTNER_PAYOUT_BLOCKERS)[number];

export function partnerPayoutBlockers(state: { taxStatus: PartnerDocumentStatus; hasMethod: boolean }): PartnerPayoutBlocker[] {
  const out: PartnerPayoutBlocker[] = [];
  if (state.taxStatus === 'pending') out.push('missing_document');
  else if (state.taxStatus === 'in_review') out.push('document_in_review');
  else if (state.taxStatus === 'rejected') out.push('document_rejected');
  if (!state.hasMethod) out.push('missing_method');
  return out;
}

export interface PartnerPayoutSetupResponse {
  /** false sin la llave de cifrado (método) o sin el bucket (documentos): la sección dice "No disponible". */
  available: { method: boolean; documents: boolean };
  taxStatus: PartnerDocumentStatus;
  taxDocument: PartnerDocumentView | null;
  invoiceDocument: PartnerDocumentView | null;
  method: PartnerPayoutMethodView | null;
  history: PartnerPayoutMethodHistoryItem[];
  blockers: PartnerPayoutBlocker[];
}

export interface AdminPartnerDocumentView extends PartnerDocumentView {
  reviewedBy: string | null;
  replacedAt: string | null;
}

export interface AdminPayoutSetupResponse {
  available: { method: boolean; documents: boolean };
  taxStatus: PartnerDocumentStatus;
  /** Vigentes y anteriores (histórico), del más nuevo al más viejo. */
  documents: AdminPartnerDocumentView[];
  method: PartnerPayoutMethodView | null;
  history: PartnerPayoutMethodHistoryItem[];
  blockers: PartnerPayoutBlocker[];
  /** Quién vio los datos completos y cuándo (los 20 últimos). */
  reveals: Array<{ adminName: string; createdAt: string }>;
}

/** Lo que recibe un superadmin con "Ver datos de pago" (queda registrado). */
export interface AdminPayoutRevealResponse {
  details: PartnerPayoutDetails;
  revealedAt: string;
}

/** Filtro de la lista de socios en Admin. */
export const PARTNER_PAYOUT_FILTERS = ['missing_document', 'in_review', 'missing_method'] as const;
export type PartnerPayoutFilter = (typeof PARTNER_PAYOUT_FILTERS)[number];
