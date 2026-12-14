/**
 * web-86: datos de pago y documento fiscal de los socios.
 *
 * Socio aprobado (`requireApprovedPartner`; si no, 403):
 * - getPartnerPayoutSetup: estado del documento, método enmascarado, historial (sin datos en claro) y qué
 *   falta para que salga el pago.
 * - savePartnerPayoutMethod: valida, CIFRA (partner-payout-crypto.ts) y deja una sola cuenta activa.
 * - uploadPartnerDocument: PDF (por los bytes, máx. 5 MB) a S3 privado con nombre nuestro; el anterior
 *   queda como histórico (replaced_at), nunca se borra. Aviso a hello@gensmart.co.
 *
 * Superadmin (routes/admin-partners.ts):
 * - getAdminPayoutSetup, revealPayoutMethod (registrado), documentDownloadUrl (URL firmada de 5 min,
 *   registrada), reviewPartnerDocument (aprobar / rechazar con motivo; correo al socio).
 * - partnerPayoutReadiness: lo usan la lista, el corte y registrar un pago (sin documento aprobado o sin
 *   método no sale el pago; las comisiones aprobadas siguen acumulándose).
 *
 * Nada de este archivo escribe en el log el dato de pago, el PDF ni la llave.
 */
import crypto from 'crypto';
import {
  holderMatchesPartner,
  maskPayoutDetails,
  partnerDocumentReviewSchema,
  partnerPayoutBlockers,
  partnerPayoutMethodSchema,
  partnerTaxDocumentMetaSchema,
  PARTNER_DOCUMENT_MAX_BYTES,
  type AdminPartnerDocumentView,
  type AdminPayoutRevealResponse,
  type AdminPayoutSetupResponse,
  type PartnerDocumentKind,
  type PartnerDocumentStatus,
  type PartnerDocumentView,
  type PartnerEntityType,
  type PartnerPayoutDetails,
  type PartnerPayoutMethod,
  type PartnerPayoutMethodHistoryItem,
  type PartnerPayoutMethodView,
  type PartnerPayoutSetupResponse,
  type PartnerTaxForm,
  type PartnerPayoutBlocker,
} from '@gensmart/shared';
import { getClient, query } from '../config/database';
import { AppError } from '../middleware/errorHandler';
import { escapeHtml } from '../utils/html';
import { requireApprovedPartner, type ApprovedPartner } from './partner-panel.service';
import { openPayoutDetails, payoutKeyring, sealPayoutDetails, type PayoutKeyring } from './partner-payout-crypto';
import { partnerDocStorage, PARTNER_DOC_URL_TTL_SECONDS, type PartnerDocStorage } from './partner-docs-storage';

export interface PayoutSetupDeps {
  keyring: PayoutKeyring | null;
  storage: PartnerDocStorage | null;
}

export function defaultPayoutSetupDeps(): PayoutSetupDeps {
  return { keyring: payoutKeyring(), storage: partnerDocStorage() };
}

// ── PDF ──────────────────────────────────────────────────────────────────────

/**
 * ¿Es un PDF? Por los bytes, no por la extensión ni el tipo que manda el navegador: empieza con `%PDF-1.x`
 * o `%PDF-2.x` y tiene `%%EOF` en el último KB.
 */
export function isPdfBuffer(buf: Buffer): boolean {
  if (buf.length < 16) return false;
  if (!/^%PDF-[12]\.\d/.test(buf.subarray(0, 8).toString('latin1'))) return false;
  return buf.subarray(Math.max(0, buf.length - 1024)).toString('latin1').includes('%%EOF');
}

// ── Lectura ──────────────────────────────────────────────────────────────────

interface DocRow {
  id: string;
  kind: PartnerDocumentKind;
  status: 'in_review' | 'approved' | 'rejected';
  form_type: PartnerTaxForm | null;
  entity_type: PartnerEntityType | null;
  us_person: boolean | null;
  size_bytes: number;
  rejection_reason: string | null;
  created_at: Date;
  reviewed_at: Date | null;
  replaced_at: Date | null;
  reviewer_name: string | null;
  storage_key: string;
}

interface MethodRow {
  id: string;
  method: PartnerPayoutMethod;
  masked: string;
  holder_mismatch: boolean;
  created_at: Date;
  replaced_at: Date | null;
}

function docView(d: DocRow): PartnerDocumentView {
  return {
    id: d.id,
    kind: d.kind,
    status: d.status,
    formType: d.form_type,
    entityType: d.entity_type,
    usPerson: d.us_person,
    sizeBytes: d.size_bytes,
    rejectionReason: d.status === 'rejected' ? d.rejection_reason : null,
    uploadedAt: d.created_at.toISOString(),
    reviewedAt: d.reviewed_at?.toISOString() ?? null,
  };
}

function methodView(m: MethodRow): PartnerPayoutMethodView {
  return { method: m.method, masked: m.masked, holderMismatch: m.holder_mismatch, updatedAt: m.created_at.toISOString() };
}

function historyItem(m: MethodRow): PartnerPayoutMethodHistoryItem {
  return { method: m.method, masked: m.masked, createdAt: m.created_at.toISOString(), replacedAt: m.replaced_at?.toISOString() ?? null };
}

async function readDocs(partnerId: string, currentOnly: boolean): Promise<DocRow[]> {
  const r = await query<DocRow>(
    `SELECT d.id, d.kind, d.status, d.form_type, d.entity_type, d.us_person, d.size_bytes, d.rejection_reason, d.created_at,
            d.reviewed_at, d.replaced_at, d.storage_key, u.name AS reviewer_name
     FROM partner_documents d LEFT JOIN users u ON u.id = d.reviewed_by
     WHERE d.partner_id = $1 ${currentOnly ? 'AND d.replaced_at IS NULL' : ''}
     ORDER BY d.created_at DESC LIMIT 100`,
    [partnerId]
  );
  return r.rows;
}

async function readMethods(partnerId: string): Promise<MethodRow[]> {
  // Nunca se leen ciphertext ni iv aquí: solo lo que se puede mostrar
  const r = await query<MethodRow>(
    `SELECT id, method, masked, holder_mismatch, created_at, replaced_at
     FROM partner_payout_methods WHERE partner_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [partnerId]
  );
  return r.rows;
}

function taxStatusOf(docs: DocRow[]): PartnerDocumentStatus {
  return docs.find((d) => d.kind === 'tax_form' && !d.replaced_at)?.status ?? 'pending';
}

function available(deps: PayoutSetupDeps): { method: boolean; documents: boolean } {
  return { method: !!deps.keyring, documents: !!deps.storage };
}

export async function getPartnerPayoutSetup(userId: string, deps: PayoutSetupDeps = defaultPayoutSetupDeps()): Promise<PartnerPayoutSetupResponse> {
  const partner = await requireApprovedPartner(userId);
  const [docs, methods] = await Promise.all([readDocs(partner.id, true), readMethods(partner.id)]);
  const current = methods.find((m) => !m.replaced_at) ?? null;
  const taxStatus = taxStatusOf(docs);
  const tax = docs.find((d) => d.kind === 'tax_form');
  const invoice = docs.find((d) => d.kind === 'invoice');
  return {
    available: available(deps),
    taxStatus,
    taxDocument: tax ? docView(tax) : null,
    invoiceDocument: invoice ? docView(invoice) : null,
    method: current ? methodView(current) : null,
    history: methods.map(historyItem),
    blockers: partnerPayoutBlockers({ taxStatus, hasMethod: !!current }),
  };
}

// ── Método de pago ───────────────────────────────────────────────────────────

/** Los errores de validación: solo el campo y el código, nunca el valor que llegó. */
function payoutValidationError(issues: ReadonlyArray<{ path: ReadonlyArray<string | number>; message: string; code: string }>): AppError {
  const fields = issues.map((i) => ({ field: String(i.path[0] ?? ''), code: i.code === 'custom' ? i.message : i.code }));
  return new AppError(400, 'Invalid payout method', 'VALIDATION_ERROR', { fields });
}

export async function savePartnerPayoutMethod(
  userId: string,
  body: unknown,
  deps: PayoutSetupDeps = defaultPayoutSetupDeps()
): Promise<PartnerPayoutMethodView> {
  const partner = await requireApprovedPartner(userId);
  if (!deps.keyring) throw new AppError(503, 'Payout methods are not available right now', 'PAYOUT_METHOD_UNAVAILABLE');
  const parsed = partnerPayoutMethodSchema.safeParse(body);
  if (!parsed.success) throw payoutValidationError(parsed.error.issues);
  const details: PartnerPayoutDetails = parsed.data;
  const masked = maskPayoutDetails(details);
  const holderMismatch = details.method === 'bank' && !holderMatchesPartner(details.holderName, [partner.name, partner.displayName]);
  const sealed = sealPayoutDetails(details, partner.id, deps.keyring);

  const client = await getClient();
  try {
    await client.query('BEGIN');
    // Serializa dos guardados del mismo socio
    await client.query('SELECT id FROM partners WHERE id = $1 FOR UPDATE', [partner.id]);
    await client.query('UPDATE partner_payout_methods SET replaced_at = NOW() WHERE partner_id = $1 AND replaced_at IS NULL', [partner.id]);
    const r = await client.query<MethodRow>(
      `INSERT INTO partner_payout_methods (partner_id, method, masked, holder_mismatch, ciphertext, iv, key_version, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, method, masked, holder_mismatch, created_at, replaced_at`,
      [partner.id, details.method, masked, holderMismatch, sealed.ciphertext, sealed.iv, sealed.keyVersion, userId]
    );
    await client.query('COMMIT');
    return methodView(r.rows[0]!);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

// ── Documentos ───────────────────────────────────────────────────────────────

export interface UploadedPdf {
  buffer: Buffer;
  size: number;
}

export interface DocumentUploadNotice {
  partner: Pick<ApprovedPartner, 'code' | 'displayName' | 'name' | 'email'>;
  kind: PartnerDocumentKind;
  formType: PartnerTaxForm | null;
}

/** El aviso interno de una subida (a hello@gensmart.co): quién y qué, sin el PDF. */
export function buildDocumentUploadedEmail(n: DocumentUploadNotice): { subject: string; html: string } {
  const what = n.kind === 'tax_form' ? `Formulario fiscal ${n.formType ?? ''}`.trim() : 'Cuenta de cobro / factura';
  const html = `
    <h2 style="color: #0c1014; font-size: 18px; margin: 0 0 16px;">Socios · documento por revisar</h2>
    <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
      <tr><td style="padding: 8px 0; color: #4b5753; width: 140px;">Documento</td><td style="padding: 8px 0; color: #0c1014;"><strong>${escapeHtml(what)}</strong></td></tr>
      <tr><td style="padding: 8px 0; color: #4b5753;">Código</td><td style="padding: 8px 0; color: #0c1014;">${escapeHtml(n.partner.code)}</td></tr>
      <tr><td style="padding: 8px 0; color: #4b5753;">Socio</td><td style="padding: 8px 0; color: #0c1014;">${escapeHtml(n.partner.displayName)}</td></tr>
      <tr><td style="padding: 8px 0; color: #4b5753;">Usuario</td><td style="padding: 8px 0; color: #0c1014;">${escapeHtml(n.partner.name)} &lt;${escapeHtml(n.partner.email)}&gt;</td></tr>
    </table>
    <p style="color: #4b5753; font-size: 14px;">Revísalo en Admin › Socios › ficha del socio › Pagos.</p>
  `;
  return { subject: `[Socios ${n.partner.code.replace(/[\r\n]/g, '')}] ${what} por revisar`, html };
}

export async function uploadPartnerDocument(
  userId: string,
  kind: PartnerDocumentKind,
  fields: unknown,
  file: UploadedPdf | undefined,
  notify: (notice: DocumentUploadNotice) => Promise<unknown>,
  deps: PayoutSetupDeps = defaultPayoutSetupDeps()
): Promise<PartnerDocumentView> {
  const partner = await requireApprovedPartner(userId);
  if (!deps.storage) throw new AppError(503, 'Document upload is not available right now', 'PARTNER_DOCS_UNAVAILABLE');
  if (!file) throw new AppError(400, 'No file uploaded', 'MISSING_FILE');
  if (file.size > PARTNER_DOCUMENT_MAX_BYTES || file.buffer.length > PARTNER_DOCUMENT_MAX_BYTES) {
    throw new AppError(413, 'The file must be 5 MB or less', 'FILE_TOO_LARGE');
  }
  if (!isPdfBuffer(file.buffer)) throw new AppError(400, 'Only PDF files are allowed', 'INVALID_PDF');

  let meta: { entityType: PartnerEntityType; usPerson: boolean; formType: PartnerTaxForm } | null = null;
  if (kind === 'tax_form') {
    const parsed = partnerTaxDocumentMetaSchema.safeParse(fields ?? {});
    if (!parsed.success) throw payoutValidationError(parsed.error.issues);
    meta = parsed.data;
  }

  // Nombre generado por nosotros: nada del nombre del archivo del socio
  const key = `partners/${partner.id}/${kind}/${crypto.randomUUID()}.pdf`;
  const digest = crypto.createHash('sha256').update(file.buffer).digest();
  await deps.storage.put(key, file.buffer, digest.toString('base64'));

  const client = await getClient();
  let row: DocRow;
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM partners WHERE id = $1 FOR UPDATE', [partner.id]);
    // El anterior queda como histórico (no se borra el objeto ni la fila)
    await client.query('UPDATE partner_documents SET replaced_at = NOW() WHERE partner_id = $1 AND kind = $2 AND replaced_at IS NULL', [partner.id, kind]);
    const r = await client.query<DocRow>(
      `INSERT INTO partner_documents (partner_id, kind, form_type, entity_type, us_person, storage_key, size_bytes, sha256, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, kind, status, form_type, entity_type, us_person, size_bytes, rejection_reason, created_at, reviewed_at,
                 replaced_at, storage_key, NULL::text AS reviewer_name`,
      [partner.id, kind, meta?.formType ?? null, meta?.entityType ?? null, meta?.usPerson ?? null, key, file.buffer.length, digest.toString('hex'), userId]
    );
    await client.query('COMMIT');
    row = r.rows[0]!;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  await Promise.resolve(notify({ partner, kind, formType: meta?.formType ?? null })).catch((err: unknown) =>
    console.error('[partners] Document notice email failed:', (err as Error).message)
  );
  return docView(row);
}

// ── Admin ────────────────────────────────────────────────────────────────────

async function partnerExists(partnerId: string): Promise<void> {
  const r = await query('SELECT 1 FROM partners WHERE id = $1', [partnerId]);
  if (!r.rowCount) throw new AppError(404, 'Partner not found', 'NOT_FOUND');
}

export async function getAdminPayoutSetup(partnerId: string, deps: PayoutSetupDeps = defaultPayoutSetupDeps()): Promise<AdminPayoutSetupResponse> {
  await partnerExists(partnerId);
  const [docs, methods, reveals] = await Promise.all([
    readDocs(partnerId, false),
    readMethods(partnerId),
    query<{ admin_name: string | null; created_at: Date }>(
      `SELECT u.name AS admin_name, r.created_at FROM partner_payout_method_reveals r LEFT JOIN users u ON u.id = r.admin_id
       WHERE r.partner_id = $1 ORDER BY r.created_at DESC LIMIT 20`,
      [partnerId]
    ),
  ]);
  const current = methods.find((m) => !m.replaced_at) ?? null;
  const taxStatus = taxStatusOf(docs);
  const documents: AdminPartnerDocumentView[] = docs.map((d) => ({
    ...docView(d),
    rejectionReason: d.rejection_reason,
    reviewedBy: d.reviewer_name,
    replacedAt: d.replaced_at?.toISOString() ?? null,
  }));
  return {
    available: available(deps),
    taxStatus,
    documents,
    method: current ? methodView(current) : null,
    history: methods.map(historyItem),
    blockers: partnerPayoutBlockers({ taxStatus, hasMethod: !!current }),
    reveals: reveals.rows.map((r) => ({ adminName: r.admin_name ?? '—', createdAt: r.created_at.toISOString() })),
  };
}

/** "Ver datos de pago": descifra el método activo y deja registrado quién y cuándo (antes de responder). */
export async function revealPayoutMethod(
  partnerId: string,
  adminId: string,
  deps: PayoutSetupDeps = defaultPayoutSetupDeps()
): Promise<AdminPayoutRevealResponse> {
  if (!deps.keyring) throw new AppError(503, 'Payout methods are not available right now', 'PAYOUT_METHOD_UNAVAILABLE');
  const r = await query<{ id: string; ciphertext: Buffer; iv: Buffer; key_version: number }>(
    `SELECT id, ciphertext, iv, key_version FROM partner_payout_methods WHERE partner_id = $1 AND replaced_at IS NULL`,
    [partnerId]
  );
  const row = r.rows[0];
  if (!row) throw new AppError(404, 'This partner has no payout method', 'NO_PAYOUT_METHOD');
  let details: PartnerPayoutDetails;
  try {
    details = openPayoutDetails<PartnerPayoutDetails>({ ciphertext: row.ciphertext, iv: row.iv, keyVersion: row.key_version }, partnerId, deps.keyring);
  } catch (err) {
    console.error('[partners] Payout method decrypt failed:', (err as Error).message);
    throw new AppError(500, 'The payout method could not be read', 'PAYOUT_METHOD_UNREADABLE');
  }
  const log = await query<{ created_at: Date }>(
    'INSERT INTO partner_payout_method_reveals (partner_id, method_id, admin_id) VALUES ($1, $2, $3) RETURNING created_at',
    [partnerId, row.id, adminId]
  );
  return { details, revealedAt: log.rows[0]!.created_at.toISOString() };
}

export async function documentDownloadUrl(
  partnerId: string,
  documentId: string,
  adminId: string,
  deps: PayoutSetupDeps = defaultPayoutSetupDeps(),
  now: () => number = Date.now
): Promise<{ url: string; expiresAt: string }> {
  if (!deps.storage) throw new AppError(503, 'Document storage is not available right now', 'PARTNER_DOCS_UNAVAILABLE');
  const r = await query<{ storage_key: string; kind: PartnerDocumentKind; form_type: string | null; code: string; created_at: Date }>(
    `SELECT d.storage_key, d.kind, d.form_type, p.code, d.created_at FROM partner_documents d JOIN partners p ON p.id = d.partner_id
     WHERE d.id = $1 AND d.partner_id = $2`,
    [documentId, partnerId]
  );
  const doc = r.rows[0];
  if (!doc) throw new AppError(404, 'Document not found', 'NOT_FOUND');
  const day = doc.created_at.toISOString().slice(0, 10);
  const filename = `gensmart-${doc.code}-${doc.kind === 'tax_form' ? (doc.form_type ?? 'tax-form') : 'invoice'}-${day}.pdf`;
  const url = await deps.storage.signedDownloadUrl(doc.storage_key, filename, PARTNER_DOC_URL_TTL_SECONDS);
  await query('INSERT INTO partner_document_downloads (document_id, admin_id) VALUES ($1, $2)', [documentId, adminId]);
  return { url, expiresAt: new Date(now() + PARTNER_DOC_URL_TTL_SECONDS * 1000).toISOString() };
}

export interface DocumentReviewMailer {
  reviewed(
    to: { email: string; name: string; language: 'es' | 'en' },
    review: { approved: boolean; kind: PartnerDocumentKind; formType: PartnerTaxForm | null; reason: string | null }
  ): Promise<void>;
}

export async function reviewPartnerDocument(
  partnerId: string,
  documentId: string,
  body: unknown,
  adminId: string,
  mailer: DocumentReviewMailer
): Promise<PartnerDocumentView> {
  const v = partnerDocumentReviewSchema.parse(body);
  const approved = v.decision === 'approve';
  const r = await query<DocRow>(
    `UPDATE partner_documents SET status = $3, rejection_reason = $4, reviewed_by = $5, reviewed_at = NOW()
     WHERE id = $1 AND partner_id = $2 AND replaced_at IS NULL
     RETURNING id, kind, status, form_type, entity_type, us_person, size_bytes, rejection_reason, created_at, reviewed_at,
               replaced_at, storage_key, NULL::text AS reviewer_name`,
    [documentId, partnerId, approved ? 'approved' : 'rejected', approved ? null : v.reason, adminId]
  );
  const doc = r.rows[0];
  if (!doc) throw new AppError(404, 'Document not found or already replaced', 'NOT_FOUND');
  const to = (
    await query<{ email: string; name: string; language: 'es' | 'en' }>(
      'SELECT u.email, u.name, p.language FROM partners p JOIN users u ON u.id = p.user_id WHERE p.id = $1',
      [partnerId]
    )
  ).rows[0];
  if (to) {
    await mailer
      .reviewed(to, { approved, kind: doc.kind, formType: doc.form_type, reason: approved ? null : v.reason })
      .catch((err: unknown) => console.error('[partners] Document review email failed:', (err as Error).message));
  }
  return docView(doc);
}

// ── ¿Puede salir el pago? ────────────────────────────────────────────────────

export interface PayoutReadiness {
  taxStatus: PartnerDocumentStatus;
  method: PartnerPayoutMethod | null;
  blockers: PartnerPayoutBlocker[];
}

type Queryable = { query: typeof query } | { query: (text: string, params?: unknown[]) => Promise<{ rows: unknown[] }> };

/** Por socio: el estado del formulario fiscal vigente y el método activo. */
export async function partnerPayoutReadiness(partnerIds: string[], db: Queryable = { query }): Promise<Map<string, PayoutReadiness>> {
  const out = new Map<string, PayoutReadiness>();
  if (!partnerIds.length) return out;
  const r = (await db.query(
    `SELECT p.id,
            (SELECT d.status FROM partner_documents d WHERE d.partner_id = p.id AND d.kind = 'tax_form' AND d.replaced_at IS NULL) AS tax_status,
            (SELECT m.method FROM partner_payout_methods m WHERE m.partner_id = p.id AND m.replaced_at IS NULL) AS method
     FROM partners p WHERE p.id = ANY($1::uuid[])`,
    [partnerIds]
  )) as { rows: Array<{ id: string; tax_status: PartnerDocumentStatus | null; method: PartnerPayoutMethod | null }> };
  for (const row of r.rows) {
    const taxStatus = row.tax_status ?? 'pending';
    out.set(row.id, { taxStatus, method: row.method, blockers: partnerPayoutBlockers({ taxStatus, hasMethod: !!row.method }) });
  }
  return out;
}
