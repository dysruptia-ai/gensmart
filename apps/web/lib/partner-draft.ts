/**
 * web-65: lo que la persona escribió en el formulario de socio de /partners, guardado en la pestaña
 * (sessionStorage) cuando su correo ya tenía cuenta: al iniciar sesión, Socios lo prellena. Sin la
 * contraseña, el token de Turnstile ni las casillas de aceptación (se marcan al enviar desde Socios, que
 * es cuando se guarda la aceptación). Se borra al enviar la solicitud.
 */
export const PARTNER_DRAFT_KEY = 'gs_partner_draft';

export interface PartnerDraftFields {
  displayName?: string;
  country?: string;
  website?: string;
  promotionPlan?: string;
}

export function savePartnerDraft(draft: PartnerDraftFields): void {
  try {
    sessionStorage.setItem(PARTNER_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // sin almacenamiento: Socios aparece vacío
  }
}

export function readPartnerDraft(): PartnerDraftFields | null {
  try {
    const raw = sessionStorage.getItem(PARTNER_DRAFT_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== 'object') return null;
    const o = v as Record<string, unknown>;
    const str = (k: string): string | undefined => (typeof o[k] === 'string' ? (o[k] as string).slice(0, 2000) : undefined);
    return {
      displayName: str('displayName'),
      country: str('country'),
      website: str('website'),
      promotionPlan: str('promotionPlan'),
    };
  } catch {
    return null;
  }
}

export function clearPartnerDraft(): void {
  try {
    sessionStorage.removeItem(PARTNER_DRAFT_KEY);
  } catch {
    // nada que borrar
  }
}
