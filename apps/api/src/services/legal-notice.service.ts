/**
 * web-82 (generalizado en web-89): envío de los avisos legales a los clientes y su registro en `legal_notice_sends` (prueba del aviso).
 * La CLI es `src/scripts/send-legal-notice.ts`; aquí está la lógica, con dependencias inyectables para
 * las pruebas. Nada de este módulo imprime datos de clientes.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getLegalNotice, legalNoticeEmail, type LegalNoticeDefinition } from '../emails/templates/legal-notice';
import type { EmailLang, RenderedEmail } from '../emails/types';

export type QueryFn = <T>(text: string, params?: unknown[]) => Promise<{ rows: T[] }>;
export type SendFn = (to: string, email: RenderedEmail) => Promise<{ messageId: string | null }>;

export interface LegalNoticeRecipient {
  userId: string;
  organizationId: string;
  email: string;
  name: string | null;
  language: EmailLang;
  organizationName: string;
  organizationCreatedAt: Date;
}

/**
 * Dueños (`user_organizations.role = 'owner'`) de las organizaciones creadas antes del corte, activas o
 * no, sin mirar el newsletter. Un correo por persona (sin distinguir mayúsculas): el de su organización
 * más antigua, que también decide el idioma: `es` si esa organización está en español **o** si el dueño
 * usa español (`users.language`); si no, `en`. Lo segundo cubre las organizaciones que nacieron con 'en'
 * y que la migración 095 no pasó a 'es' (web-82b).
 * Los usuarios eliminados ya no tienen fila; se excluyen además los correos vacíos.
 * $2 = true excluye las cuentas internas de web-88 (`billing_source = 'internal'`): un dueño con una
 * interna y otra normal recibe el aviso por la normal.
 */
export const LEGAL_NOTICE_RECIPIENTS_SQL = `
SELECT DISTINCT ON (lower(trim(u.email)))
       u.id AS user_id,
       o.id AS organization_id,
       lower(trim(u.email)) AS email,
       u.name,
       CASE WHEN o.settings->>'language' = 'es' OR u.language = 'es' THEN 'es' ELSE 'en' END AS language,
       o.name AS organization_name,
       o.created_at AS organization_created_at
  FROM user_organizations uo
  JOIN users u ON u.id = uo.user_id
  JOIN organizations o ON o.id = uo.organization_id
 WHERE uo.role = 'owner'
   AND o.created_at < $1
   AND u.email IS NOT NULL
   AND trim(u.email) <> ''
   AND ($2::boolean IS NOT TRUE OR o.billing_source IS DISTINCT FROM 'internal')
 ORDER BY lower(trim(u.email)), o.created_at ASC, o.id ASC`;

interface RecipientRow {
  user_id: string;
  organization_id: string;
  email: string;
  name: string | null;
  language: string;
  organization_name: string | null;
  organization_created_at: Date;
}

export interface RecipientOptions {
  excludeInternal?: boolean;
}

export async function getRecipients(query: QueryFn, cutoff: Date, opts: RecipientOptions = {}): Promise<LegalNoticeRecipient[]> {
  const { rows } = await query<RecipientRow>(LEGAL_NOTICE_RECIPIENTS_SQL, [cutoff, opts.excludeInternal === true]);
  return rows.map((r) => ({
    userId: r.user_id,
    organizationId: r.organization_id,
    email: r.email,
    name: r.name,
    language: r.language === 'es' ? 'es' : 'en',
    organizationName: r.organization_name ?? '',
    organizationCreatedAt: r.organization_created_at,
  }));
}

/** Correos que ya tienen el aviso con `status = 'sent'`. */
export async function getSentEmails(query: QueryFn, noticeId: string): Promise<Set<string>> {
  const { rows } = await query<{ email: string }>(
    `SELECT email FROM legal_notice_sends WHERE notice_id = $1 AND status = 'sent'`,
    [noticeId]
  );
  return new Set(rows.map((r) => r.email.toLowerCase()));
}

export interface SendRecord {
  noticeId: string;
  userId: string | null;
  organizationId: string | null;
  email: string;
  language: EmailLang;
  status: 'sent' | 'failed' | 'test';
  providerMessageId: string | null;
  error: string | null;
  sentAt: Date;
}

/** Guarda un intento. Nunca pisa una fila `sent`: lo ya enviado queda tal cual. */
export async function recordSend(query: QueryFn, r: SendRecord): Promise<void> {
  await query(
    `INSERT INTO legal_notice_sends
       (notice_id, user_id, organization_id, email, language, status, provider_message_id, error, sent_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (notice_id, email) DO UPDATE
        SET user_id = EXCLUDED.user_id,
            organization_id = EXCLUDED.organization_id,
            language = EXCLUDED.language,
            status = EXCLUDED.status,
            provider_message_id = EXCLUDED.provider_message_id,
            error = EXCLUDED.error,
            sent_at = EXCLUDED.sent_at
      WHERE legal_notice_sends.status <> 'sent'`,
    [r.noticeId, r.userId, r.organizationId, r.email.toLowerCase(), r.language, r.status, r.providerMessageId, r.error, r.sentAt]
  );
}

export interface DryRunSummary {
  total: number;
  es: number;
  en: number;
  alreadySent: number;
  pending: number;
}

export function summarize(recipients: LegalNoticeRecipient[], sent: Set<string>): DryRunSummary {
  const alreadySent = recipients.filter((r) => sent.has(r.email)).length;
  return {
    total: recipients.length,
    es: recipients.filter((r) => r.language === 'es').length,
    en: recipients.filter((r) => r.language === 'en').length,
    alreadySent,
    pending: recipients.length - alreadySent,
  };
}

export interface SendDeps {
  query: QueryFn;
  send: SendFn;
  sleep: (ms: number) => Promise<void>;
  now: () => Date;
}

export interface SendOptions {
  noticeId: string;
  cutoff: Date;
  /** Por defecto false (como `terms-2026-12-12`). */
  excludeInternal?: boolean;
  /** Aviso del registro cuyo texto se manda; por defecto `noticeId` (otro solo en las pruebas). */
  templateNoticeId?: string;
  max: number;
  /** Pausa entre envíos (límite de peticiones por segundo del proveedor). */
  delayMs: number;
}

export interface SendSummary {
  attempted: number;
  sent: number;
  failed: number;
  /** Pendientes que quedan tras esta corrida (por `--max` o por fallos). */
  remaining: number;
  errors: string[];
}

function errorMessage(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 1000);
}

/** Manda el aviso a los pendientes (los que no están en `sent`), como mucho `max`. */
export async function sendPending(deps: SendDeps, opts: SendOptions): Promise<SendSummary> {
  // Falla antes de enviar nada si el aviso no existe.
  legalNoticeEmail({ name: null }, 'es', opts.templateNoticeId ?? opts.noticeId);
  const recipients = await getRecipients(deps.query, opts.cutoff, { excludeInternal: opts.excludeInternal });
  const sentSet = await getSentEmails(deps.query, opts.noticeId);
  const pending = recipients.filter((r) => !sentSet.has(r.email));
  const batch = pending.slice(0, Math.max(0, opts.max));
  const summary: SendSummary = { attempted: 0, sent: 0, failed: 0, remaining: 0, errors: [] };

  for (const [i, r] of batch.entries()) {
    if (i > 0 && opts.delayMs > 0) await deps.sleep(opts.delayMs);
    summary.attempted++;
    const base = { noticeId: opts.noticeId, userId: r.userId, organizationId: r.organizationId, email: r.email, language: r.language };
    try {
      const result = await deps.send(r.email, legalNoticeEmail({ name: r.name }, r.language, opts.templateNoticeId ?? opts.noticeId));
      await recordSend(deps.query, { ...base, status: 'sent', providerMessageId: result.messageId, error: null, sentAt: deps.now() });
      summary.sent++;
    } catch (err) {
      const message = errorMessage(err);
      await recordSend(deps.query, { ...base, status: 'failed', providerMessageId: null, error: message, sentAt: deps.now() });
      summary.failed++;
      summary.errors.push(message);
    }
  }
  summary.remaining = pending.length - summary.sent;
  return summary;
}

/** Copias de prueba (una en español y otra en inglés por dirección), con nombre de ejemplo y `status = 'test'`. */
export async function sendTests(
  deps: SendDeps,
  noticeId: string,
  addresses: string[],
  delayMs: number,
  templateNoticeId: string = noticeId
): Promise<{ sent: number; failed: number; errors: string[] }> {
  const out = { sent: 0, failed: 0, errors: [] as string[] };
  let first = true;
  for (const address of addresses) {
    for (const lang of ['es', 'en'] as const) {
      if (!first && delayMs > 0) await deps.sleep(delayMs);
      first = false;
      const email = legalNoticeEmail({ name: 'Ana' }, lang, templateNoticeId);
      try {
        const result = await deps.send(address, { ...email, subject: `[Prueba ${lang.toUpperCase()}] ${email.subject}` });
        out.sent++;
        // Una fila por dirección (índice único): queda la del último idioma enviado.
        await recordSend(deps.query, {
          noticeId, userId: null, organizationId: null, email: address, language: lang,
          status: 'test', providerMessageId: result.messageId, error: null, sentAt: deps.now(),
        });
      } catch (err) {
        out.failed++;
        out.errors.push(errorMessage(err));
      }
    }
  }
  return out;
}

// ── Argumento --notice ────────────────────────────────────────────────────────

export type NoticeArg =
  | { kind: 'missing' }
  | { kind: 'unknown'; id: string }
  | { kind: 'ok'; notice: LegalNoticeDefinition };

/** `--notice=<id>` es obligatorio: sin él (o con `--notice` sin valor) el script solo lista los avisos. */
export function resolveNoticeArg(argv: readonly string[]): NoticeArg {
  const hit = argv.find((a) => a.startsWith('--notice='));
  const id = hit?.slice('--notice='.length).trim();
  if (!id) return { kind: 'missing' };
  const notice = getLegalNotice(id);
  return notice ? { kind: 'ok', notice } : { kind: 'unknown', id };
}

// ── CSV ───────────────────────────────────────────────────────────────────────

function csvCell(value: string): string {
  // Comillas siempre; un valor que empieza por = + - @ va con apóstrofo (inyección de fórmulas).
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function toCsv(header: string[], rows: string[][]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n') + '\n';
}

export function recipientsCsv(recipients: LegalNoticeRecipient[]): string {
  return toCsv(
    ['email', 'idioma', 'organizacion', 'fecha_creacion_org'],
    recipients.map((r) => [r.email, r.language, r.organizationName, r.organizationCreatedAt.toISOString()])
  );
}

export async function sendsCsv(query: QueryFn, noticeId: string): Promise<string> {
  const { rows } = await query<{ email: string; language: string; status: string; provider_message_id: string | null; sent_at: Date }>(
    `SELECT email, language, status, provider_message_id, sent_at
       FROM legal_notice_sends WHERE notice_id = $1 ORDER BY sent_at ASC, email ASC`,
    [noticeId]
  );
  return toCsv(
    ['email', 'idioma', 'status', 'provider_message_id', 'sent_at'],
    rows.map((r) => [r.email, r.language, r.status, r.provider_message_id ?? '', r.sent_at.toISOString()])
  );
}

export function expandHome(p: string): string {
  return p === '~' || p.startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p;
}

/** Escribe un archivo solo legible por su dueño (600), también si ya existía. */
export async function writePrivateFile(file: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await fs.writeFile(file, content, { mode: 0o600 });
  await fs.chmod(file, 0o600);
}
