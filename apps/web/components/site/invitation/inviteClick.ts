/**
 * web-85: clic propio. El panel de Socios guarda en este navegador el código del socio
 * (`PARTNER_SELF_CODE_KEY`); la invitación de ese mismo código no avisa el clic. La API además lo
 * descarta si llega la sesión del socio (cookie o token).
 */
export const PARTNER_SELF_CODE_KEY = 'gs_partner_self_code';

export function shouldReportClick(code: string, selfCode: string | null): boolean {
  return !selfCode || selfCode.toUpperCase() !== code.toUpperCase();
}

/** El código guardado por el panel, o null (sin localStorage, como en modo privado estricto). */
export function readSelfCode(): string | null {
  try {
    return window.localStorage.getItem(PARTNER_SELF_CODE_KEY);
  } catch {
    return null;
  }
}
