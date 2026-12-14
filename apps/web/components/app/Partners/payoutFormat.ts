/**
 * web-86: lógica pura de la pestaña Pagos del socio (sin React): el formulario del método de pago, sus
 * errores por campo (los mismos códigos que devuelve la API) y qué aviso mostrar en Inicio.
 */
import {
  partnerPayoutMethodSchema,
  usesIban,
  type PartnerBankAccountType,
  type PartnerPayoutBlocker,
  type PartnerPayoutMethod,
} from '@gensmart/shared';

export interface PayoutMethodForm {
  method: PartnerPayoutMethod;
  email: string;
  holderName: string;
  bankName: string;
  country: string;
  accountType: PartnerBankAccountType;
  accountNumber: string;
  iban: string;
  swift: string;
  aba: string;
}

export const EMPTY_PAYOUT_FORM: PayoutMethodForm = {
  method: 'wise',
  email: '',
  holderName: '',
  bankName: '',
  country: '',
  accountType: 'checking',
  accountNumber: '',
  iban: '',
  swift: '',
  aba: '',
};

export type PayoutField = Exclude<keyof PayoutMethodForm, 'method'>;

/** Qué campos del banco pide el país: IBAN (+ SWIFT opcional), EE. UU. (cuenta + ABA) o el resto (cuenta + SWIFT). */
export function bankFieldsFor(country: string): { iban: boolean; accountNumber: boolean; aba: boolean; swift: 'required' | 'optional' } {
  const c = country.trim().toUpperCase();
  if (usesIban(c)) return { iban: true, accountNumber: false, aba: false, swift: 'optional' };
  if (c === 'US') return { iban: false, accountNumber: true, aba: true, swift: 'optional' };
  return { iban: false, accountNumber: true, aba: false, swift: 'required' };
}

/** El cuerpo que se envía: solo los campos del método elegido. */
export function payoutMethodBody(f: PayoutMethodForm): Record<string, string> {
  if (f.method !== 'bank') return { method: f.method, email: f.email.trim() };
  const need = bankFieldsFor(f.country);
  return {
    method: 'bank',
    holderName: f.holderName.trim(),
    bankName: f.bankName.trim(),
    country: f.country.trim().toUpperCase(),
    accountType: f.accountType,
    accountNumber: need.accountNumber ? f.accountNumber.trim() : '',
    iban: need.iban ? f.iban.trim() : '',
    swift: f.swift.trim(),
    aba: need.aba ? f.aba.trim() : '',
  };
}

/** Código de error por campo → clave de i18n (`partners.payout.errors.<code>`). */
export type PayoutFieldErrors = Partial<Record<PayoutField, string>>;

const KNOWN_CODES = new Set(['INVALID_IBAN', 'IBAN_COUNTRY_MISMATCH', 'INVALID_ABA', 'INVALID_SWIFT', 'INVALID_ACCOUNT_NUMBER']);

function codeFor(field: string, code: string): string {
  if (KNOWN_CODES.has(code)) return code;
  if (field === 'email') return 'INVALID_EMAIL';
  if (field === 'country') return 'INVALID_COUNTRY';
  return 'REQUIRED';
}

/** Validación en el navegador con el mismo esquema que la API (los mensajes salen de i18n). */
export function validatePayoutForm(f: PayoutMethodForm): PayoutFieldErrors {
  const r = partnerPayoutMethodSchema.safeParse(payoutMethodBody(f));
  if (r.success) return {};
  return fieldErrors(r.error.issues.map((i) => ({ field: String(i.path[0] ?? ''), code: i.code === 'custom' ? i.message : i.code })));
}

/** Los `details.fields` de un 400 de la API (solo campo y código, nunca el valor). */
export function fieldErrors(fields: ReadonlyArray<{ field: string; code: string }>): PayoutFieldErrors {
  const out: PayoutFieldErrors = {};
  for (const { field, code } of fields) {
    if (!field || field === 'method') continue;
    const key = field as PayoutField;
    if (!out[key]) out[key] = codeFor(field, code);
  }
  return out;
}

/** El aviso de Inicio: el primer bloqueo (documento antes que método), o null si está todo listo. */
export function homePayoutNotice(blockers: ReadonlyArray<PartnerPayoutBlocker>): { key: PartnerPayoutBlocker; kind: 'warning' | 'info'; extra: number } | null {
  const first = blockers[0];
  if (!first) return null;
  return { key: first, kind: first === 'document_in_review' && blockers.length === 1 ? 'info' : 'warning', extra: blockers.length - 1 };
}

/** Tamaño legible de un archivo (KB / MB, en el idioma). */
export function formatFileSize(bytes: number, language: string): string {
  const locale = language === 'es' ? 'es' : 'en-US';
  if (bytes < 1024 * 1024) return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Math.max(1, Math.round(bytes / 1024)))} KB`;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bytes / (1024 * 1024))} MB`;
}
