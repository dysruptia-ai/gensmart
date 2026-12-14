/**
 * web-86: PDF de los socios (formulario fiscal y cuenta de cobro) en un bucket S3 PRIVADO
 * (PARTNER_DOCS_BUCKET). Nunca en el disco del servidor ni en una carpeta pública.
 * - Subida desde la API (no hay URL firmada de subida), con cifrado del lado del servidor: SSE-KMS si hay
 *   PARTNER_DOCS_KMS_KEY_ID, si no SSE-S3 (AES256). `If-None-Match: *`: nunca pisa un objeto.
 * - Descarga: URL firmada de 5 minutos, solo para superadmin (la ruta lo registra).
 * - Sin bucket o sin credenciales no hay almacenamiento (null): la sección dice "No disponible".
 * - Las pruebas usan un almacenamiento en memoria (`memoryPartnerDocStorage`), nunca S3.
 */
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../config/env';

export const PARTNER_DOC_URL_TTL_SECONDS = 5 * 60;

export interface PartnerDocStorage {
  put(key: string, body: Buffer, sha256Base64: string): Promise<void>;
  /** URL firmada de solo lectura que vence en `ttlSeconds`, con descarga como `filename`. */
  signedDownloadUrl(key: string, filename: string, ttlSeconds: number): Promise<string>;
}

export interface S3DocsConfig {
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  kmsKeyId: string;
}

export function s3DocsConfigFromEnv(): S3DocsConfig | null {
  if (!env.PARTNER_DOCS_BUCKET || !env.PARTNER_DOCS_AWS_ACCESS_KEY_ID || !env.PARTNER_DOCS_AWS_SECRET_ACCESS_KEY) return null;
  return {
    bucket: env.PARTNER_DOCS_BUCKET,
    region: env.PARTNER_DOCS_AWS_REGION || 'us-east-1',
    accessKeyId: env.PARTNER_DOCS_AWS_ACCESS_KEY_ID,
    secretAccessKey: env.PARTNER_DOCS_AWS_SECRET_ACCESS_KEY,
    kmsKeyId: env.PARTNER_DOCS_KMS_KEY_ID,
  };
}

export function s3PartnerDocStorage(cfg: S3DocsConfig): PartnerDocStorage {
  const client = new S3Client({ region: cfg.region, credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey } });
  return {
    async put(key, body, sha256Base64) {
      await client.send(
        new PutObjectCommand({
          Bucket: cfg.bucket,
          Key: key,
          Body: body,
          ContentType: 'application/pdf',
          ContentLength: body.length,
          ChecksumSHA256: sha256Base64,
          IfNoneMatch: '*',
          ...(cfg.kmsKeyId ? { ServerSideEncryption: 'aws:kms' as const, SSEKMSKeyId: cfg.kmsKeyId } : { ServerSideEncryption: 'AES256' as const }),
        })
      );
    },
    async signedDownloadUrl(key, filename, ttlSeconds) {
      const safe = filename.replace(/[^A-Za-z0-9._-]/g, '_');
      return getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket: cfg.bucket,
          Key: key,
          ResponseContentType: 'application/pdf',
          ResponseContentDisposition: `attachment; filename="${safe}"`,
        }),
        { expiresIn: ttlSeconds }
      );
    },
  };
}

/** Pruebas: guarda en memoria y "firma" con vencimiento verificable (`isExpired`). */
export function memoryPartnerDocStorage(now: () => number = Date.now): PartnerDocStorage & {
  objects: Map<string, Buffer>;
  isExpired(url: string): boolean;
} {
  const objects = new Map<string, Buffer>();
  return {
    objects,
    async put(key, body) {
      if (objects.has(key)) throw new Error('PreconditionFailed');
      objects.set(key, Buffer.from(body));
    },
    async signedDownloadUrl(key, filename, ttlSeconds) {
      if (!objects.has(key)) throw new Error('NoSuchKey');
      const expires = now() + ttlSeconds * 1000;
      return `memory://${encodeURIComponent(key)}?filename=${encodeURIComponent(filename)}&expires=${expires}`;
    },
    isExpired(url) {
      const m = /expires=(\d+)/.exec(url);
      return !m || Number(m[1]) <= now();
    },
  };
}

let cached: PartnerDocStorage | null | undefined;

export function partnerDocStorage(): PartnerDocStorage | null {
  if (cached === undefined) {
    const cfg = s3DocsConfigFromEnv();
    cached = cfg ? s3PartnerDocStorage(cfg) : null;
  }
  return cached;
}

/** Solo pruebas: usa este almacenamiento (p. ej. `memoryPartnerDocStorage()`) en vez de S3; `undefined` vuelve a leer el entorno. */
export function setPartnerDocStorageForTests(storage: PartnerDocStorage | null | undefined): void {
  cached = storage;
}
