/**
 * web-77: aviso de método de pago de la cuenta de WhatsApp Business en Ajustes › Plantillas.
 *
 * Meta deja las plantillas en revisión sin fin si el WABA no tiene método de pago.
 * La Graph API no tiene un campo documentado "tiene método de pago", pero sí expone:
 * - `health_status` del WABA (y de sus nodos): `can_send_message` y `errors[]` con `error_code` y
 *   `error_description`. Un problema de pago aparece ahí como error (códigos de pago o texto "payment").
 * - `primary_funding_id`: el método de pago principal del WABA (vacío = sin método de pago).
 * Con alguno de los dos: aviso firme (`missing`). Si Meta no lo dice (o no responde), y una plantilla
 * lleva más de 48 h en revisión: aviso como posible causa (`possible`).
 * El resultado de Meta se guarda 6 h en Redis por WABA: no se consulta en cada carga.
 */
import { redis } from '../config/redis';
import { META_BASE_URL } from './whatsapp.service';

export type WabaPaymentWarning = 'missing' | 'possible' | null;

export const WABA_PAYMENT_CACHE_SECONDS = 6 * 60 * 60;
export const PENDING_SUSPECT_MS = 48 * 60 * 60 * 1000;
/** Códigos de pago que Meta documenta para envíos y salud de la cuenta. */
const PAYMENT_ERROR_CODES = new Set([131042, 141006, 402]);

interface HealthError {
  error_code?: number;
  error_description?: string;
}
interface HealthEntity {
  can_send_message?: string;
  errors?: HealthError[];
}
export interface WabaHealthResponse {
  primary_funding_id?: string | null;
  health_status?: { can_send_message?: string; entities?: HealthEntity[] } | null;
}

/** `true`: Meta dice que falta el pago. `false`: Meta responde y no hay problema de pago. `null`: no se sabe. */
export function paymentMissingFrom(r: WabaHealthResponse | null): boolean | null {
  if (!r) return null;
  const errors = (r.health_status?.entities ?? []).flatMap((e) => e.errors ?? []);
  const paymentError = errors.some(
    (e) => (typeof e.error_code === 'number' && PAYMENT_ERROR_CODES.has(e.error_code)) || /payment/i.test(e.error_description ?? '')
  );
  if (paymentError) return true;
  if ('primary_funding_id' in r && !r.primary_funding_id) return true;
  if ('primary_funding_id' in r || r.health_status) return false;
  return null;
}

/** La decisión: firme si Meta lo dice; posible causa si no se sabe y hay una plantilla > 48 h en revisión. */
export function wabaPaymentWarning(
  missing: boolean | null,
  pendingSince: Array<string | null>,
  now = Date.now()
): WabaPaymentWarning {
  if (missing === true) return 'missing';
  if (missing === false) return null;
  const old = pendingSince.some((at) => at && now - new Date(at).getTime() > PENDING_SUSPECT_MS);
  return old ? 'possible' : null;
}

/** Lee Meta (con caché de 6 h). Nunca lanza: con error, `null` (no se sabe). */
export async function wabaPaymentMissing(wabaId: string, token: string | null): Promise<boolean | null> {
  const key = `wa:waba:payment:${wabaId}`;
  const cached = await redis.get(key).catch(() => null);
  if (cached !== null) return cached === 'unknown' ? null : cached === '1';
  let missing: boolean | null = null;
  if (token) {
    try {
      const res = await fetch(`${META_BASE_URL}/${encodeURIComponent(wabaId)}?fields=primary_funding_id,health_status`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5000),
      });
      const data = (await res.json().catch(() => null)) as (WabaHealthResponse & { error?: unknown }) | null;
      missing = res.ok && data && !data.error ? paymentMissingFrom(data) : null;
    } catch {
      missing = null;
    }
  }
  const value = missing === null ? 'unknown' : missing ? '1' : '0';
  await redis.set(key, value, 'EX', missing === null ? 60 * 60 : WABA_PAYMENT_CACHE_SECONDS).catch(() => undefined);
  return missing;
}
