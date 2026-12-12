/**
 * web-82: aviso legal del 12 dic. 2026 a los dueños de las organizaciones creadas antes del 8 dic. 2026.
 * Corre con tsx, como la API en PM2. Desde apps/api:
 *
 *   npm run legal-notice -- --dry-run                      (por defecto: solo conteos + CSV de destinatarios)
 *   npm run legal-notice -- --test=hello@gensmart.co,legal@gensmart.co
 *   npm run legal-notice -- --send [--max=90] [--delay-ms=600]
 *   Opcional: --out=<carpeta> (por defecto ~/respaldos)
 *
 * Solo imprime conteos y errores; el detalle va a los CSV (permisos 600). Cada envío queda en
 * `legal_notice_sends`; un segundo `--send` solo manda a quien no tiene `sent`.
 */
import path from 'node:path';
import { env } from '../config/env';
import { pool, query } from '../config/database';
import { sendRendered } from '../config/email';
import { LEGAL_NOTICE_ID, LEGAL_NOTICE_REPLY_TO } from '../emails/templates/legal-notice';
import {
  expandHome,
  getRecipients,
  getSentEmails,
  recipientsCsv,
  sendPending,
  sendsCsv,
  sendTests,
  summarize,
  writePrivateFile,
  type QueryFn,
  type SendDeps,
} from '../services/legal-notice.service';

/** 8 dic. 2026, 00:00 en Bogotá (UTC-5): incluye las cuentas creadas el 7 por la noche en América. */
const CUTOFF = new Date('2026-12-08T05:00:00Z');
const FILE_PREFIX = 'aviso-legal-2026-12-12';
const EMAIL_RE = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

function intArg(name: string, fallback: number): number {
  const raw = arg(name);
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    console.error(`--${name} must be a non-negative integer`);
    process.exit(1);
  }
  return n;
}

const log = (msg: string) => console.log(`[legal-notice] ${msg}`);
const runQuery: QueryFn = (text, params) => query(text, params);

async function main(): Promise<void> {
  const testArg = arg('test');
  const mode = flag('send') ? 'send' : testArg !== undefined ? 'test' : 'dry-run';
  const outDir = expandHome(arg('out') ?? '~/respaldos');
  const deps: SendDeps = {
    query: runQuery,
    send: (to, email) => sendRendered(to, email, { replyTo: LEGAL_NOTICE_REPLY_TO }),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => new Date(),
  };
  const delayMs = intArg('delay-ms', 600);

  if (mode === 'dry-run') {
    const recipients = await getRecipients(runQuery, CUTOFF);
    const s = summarize(recipients, await getSentEmails(runQuery, LEGAL_NOTICE_ID));
    const file = path.join(outDir, `${FILE_PREFIX}-destinatarios.csv`);
    await writePrivateFile(file, recipientsCsv(recipients));
    log(`dry-run (nothing sent). Recipients: ${s.total} (es: ${s.es}, en: ${s.en}); already sent: ${s.alreadySent}; pending: ${s.pending}`);
    log(`CSV: ${file}`);
    return;
  }

  if (mode === 'test') {
    const addresses = (testArg ?? '').split(',').map((a) => a.trim().toLowerCase()).filter(Boolean);
    if (!addresses.length || !addresses.every((a) => EMAIL_RE.test(a))) {
      console.error('Usage: --test=<email>[,<email>]');
      process.exit(1);
    }
    if (!env.SMTP_HOST) log('SMTP not configured: test emails are only logged, not sent');
    const r = await sendTests(deps, LEGAL_NOTICE_ID, addresses, delayMs);
    log(`test: ${r.sent} ${env.SMTP_HOST ? 'sent' : 'processed (not sent)'}, ${r.failed} failed (ES + EN to ${addresses.length} address(es))`);
    for (const e of r.errors) log(`error: ${e}`);
    return;
  }

  if (!env.SMTP_HOST) {
    console.error('[legal-notice] SMTP not configured: --send refuses to run (nothing would be delivered)');
    process.exit(1);
  }
  const max = intArg('max', 90);
  const r = await sendPending(deps, { noticeId: LEGAL_NOTICE_ID, cutoff: CUTOFF, max, delayMs });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(outDir, `${FILE_PREFIX}-envios-${stamp}.csv`);
  await writePrivateFile(file, await sendsCsv(runQuery, LEGAL_NOTICE_ID));
  log(`send: attempted ${r.attempted}, sent ${r.sent}, failed ${r.failed}; still pending: ${r.remaining}`);
  for (const e of r.errors) log(`error: ${e}`);
  log(`CSV: ${file}`);
}

main()
  .then(async () => {
    await pool.end();
    process.exit(0);
  })
  .catch(async (err: unknown) => {
    console.error('[legal-notice] Failed:', err instanceof Error ? err.message : 'unknown error');
    await pool.end().catch(() => undefined);
    process.exit(1);
  });
