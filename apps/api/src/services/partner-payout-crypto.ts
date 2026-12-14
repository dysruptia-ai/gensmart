/**
 * web-86: cifrado de los datos de pago de los socios. Mismo patrón que `config/encryption.ts` (secretos de
 * funciones personalizadas, `encrypt:cf-secrets`): AES-256-GCM con IV aleatorio y etiqueta de autenticación,
 * pero con una llave propia, PARTNER_PAYOUT_ENCRYPTION_KEY (base64 de 32 bytes), distinta de ENCRYPTION_KEY.
 *
 * - IV de 12 bytes (el recomendado para GCM). La etiqueta (16 bytes) va al final del texto cifrado.
 * - Dato autenticado adicional (AAD) = `partner-payout:v<versión>:<id del socio>`: una fila copiada a otro
 *   socio, o con otra versión de llave, no se descifra.
 * - Versión de llave: la actual es PARTNER_PAYOUT_ENCRYPTION_KEY_VERSION (1 por defecto). Para rotar, la
 *   llave vieja queda como PARTNER_PAYOUT_ENCRYPTION_KEY_V<n> y las filas se leen con la de su versión.
 * - Sin llave válida no hay llavero (null): la sección muestra "No disponible" y la app arranca igual.
 * Ningún mensaje de error ni de log lleva el dato ni la llave.
 */
import crypto from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;

export interface PayoutKeyring {
  currentVersion: number;
  keys: ReadonlyMap<number, Buffer>;
}

export interface SealedPayout {
  ciphertext: Buffer;
  iv: Buffer;
  keyVersion: number;
}

export type KeyringProblem = 'missing' | 'invalid' | 'same_as_encryption_key';

/** Decodifica una llave base64 de exactamente 32 bytes; null si no lo es. */
export function decodePayoutKey(raw: string | undefined): Buffer | null {
  const v = (raw ?? '').trim();
  if (!v || !/^[A-Za-z0-9+/]+={0,2}$/.test(v)) return null;
  const buf = Buffer.from(v, 'base64');
  return buf.length === 32 ? buf : null;
}

/**
 * Arma el llavero desde las variables de entorno. Devuelve el problema (sin la llave) cuando no se puede:
 * falta, no es base64 de 32 bytes, o es la misma ENCRYPTION_KEY.
 */
export function loadPayoutKeyring(
  source: Record<string, string | undefined> = process.env
): { keyring: PayoutKeyring; problem: null } | { keyring: null; problem: KeyringProblem } {
  const rawCurrent = (source['PARTNER_PAYOUT_ENCRYPTION_KEY'] ?? '').trim();
  if (!rawCurrent) return { keyring: null, problem: 'missing' };
  const current = decodePayoutKey(rawCurrent);
  if (!current) return { keyring: null, problem: 'invalid' };
  const general = source['ENCRYPTION_KEY'] ? Buffer.from(source['ENCRYPTION_KEY'], 'hex') : null;
  if (general && general.length === 32 && crypto.timingSafeEqual(general, current)) {
    return { keyring: null, problem: 'same_as_encryption_key' };
  }
  const currentVersion = Math.max(1, parseInt(source['PARTNER_PAYOUT_ENCRYPTION_KEY_VERSION'] ?? '1', 10) || 1);
  const keys = new Map<number, Buffer>([[currentVersion, current]]);
  for (const [name, value] of Object.entries(source)) {
    const m = /^PARTNER_PAYOUT_ENCRYPTION_KEY_V(\d{1,4})$/.exec(name);
    if (!m) continue;
    const version = Number(m[1]);
    const key = decodePayoutKey(value);
    if (version !== currentVersion && key) keys.set(version, key);
  }
  return { keyring: { currentVersion, keys }, problem: null };
}

function aad(partnerId: string, version: number): Buffer {
  return Buffer.from(`partner-payout:v${version}:${partnerId}`, 'utf8');
}

export function sealPayoutDetails(details: unknown, partnerId: string, ring: PayoutKeyring): SealedPayout {
  const key = ring.keys.get(ring.currentVersion);
  if (!key) throw new Error('Payout encryption key not available');
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(aad(partnerId, ring.currentVersion));
  const body = Buffer.concat([cipher.update(JSON.stringify(details), 'utf8'), cipher.final()]);
  return { ciphertext: Buffer.concat([body, cipher.getAuthTag()]), iv, keyVersion: ring.currentVersion };
}

export function openPayoutDetails<T = unknown>(sealed: SealedPayout, partnerId: string, ring: PayoutKeyring): T {
  const key = ring.keys.get(sealed.keyVersion);
  if (!key) throw new Error(`Payout encryption key version ${sealed.keyVersion} not available`);
  if (sealed.iv.length !== IV_BYTES || sealed.ciphertext.length <= TAG_BYTES) throw new Error('Invalid sealed payout data');
  const body = sealed.ciphertext.subarray(0, sealed.ciphertext.length - TAG_BYTES);
  const tag = sealed.ciphertext.subarray(sealed.ciphertext.length - TAG_BYTES);
  const decipher = crypto.createDecipheriv(ALGORITHM, key, sealed.iv, { authTagLength: TAG_BYTES });
  decipher.setAAD(aad(partnerId, sealed.keyVersion));
  decipher.setAuthTag(tag);
  try {
    const plain = Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
    return JSON.parse(plain) as T;
  } catch {
    // Sin el detalle de OpenSSL: solo que no se pudo
    throw new Error('Payout data could not be decrypted');
  }
}

let cached: PayoutKeyring | null | undefined;

/** El llavero del proceso (se lee una vez). Avisa en el log una sola vez si falta o no sirve, sin la llave. */
export function payoutKeyring(): PayoutKeyring | null {
  if (cached !== undefined) return cached;
  const r = loadPayoutKeyring();
  if (r.problem && r.problem !== 'missing') {
    console.warn(`[partners] PARTNER_PAYOUT_ENCRYPTION_KEY not usable (${r.problem}): payout methods unavailable`);
  }
  cached = r.keyring;
  return cached;
}

/** Solo pruebas: vuelve a leer las variables de entorno. */
export function resetPayoutKeyringForTests(): void {
  cached = undefined;
}
