/**
 * web-76: textos que escribe la IA y se pintan tal cual en la app (Bandeja, campana, Contactos, ficha,
 * Embudo, Entrenamiento). Sin el prefijo técnico "Customer message:" y sin el servicio `unknown`.
 */

const CUSTOMER_MESSAGE_PREFIX = /^\s*customer message\s*:\s*/i;

/** El resumen para el equipo sin el prefijo "Customer message:" que se ponía cuando faltaba team_summary. */
export function cleanHandoffSummary(text: string | null | undefined): string {
  return (text ?? '').replace(CUSTOMER_MESSAGE_PREFIX, '').trim();
}

const UNKNOWN_SERVICES = new Set(['unknown', 'desconocido', 'n/a', 'none', 'null']);

/** El servicio que detectó la IA, o null si no detectó ninguno ("unknown", vacío). */
export function knownService(service: string | null | undefined): string | null {
  const s = (service ?? '').trim();
  if (!s || UNKNOWN_SERVICES.has(s.toLowerCase())) return null;
  return s;
}
