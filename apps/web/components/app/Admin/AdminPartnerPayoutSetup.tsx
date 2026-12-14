'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Download, Eye, Lock } from 'lucide-react';
import type {
  AdminPartnerDocumentView,
  AdminPayoutRevealResponse,
  AdminPayoutSetupResponse,
  PartnerDocumentStatus,
} from '@gensmart/shared';
import { api, ApiError } from '@/lib/api';
import { useToast } from '@/components/ui/Toast';
import { useTranslation } from '@/hooks/useTranslation';
import AppButton from '@/components/app/AppButton/AppButton';
import InboxDialog from '@/components/app/Inbox/InboxDialog';
import { formatFileSize } from '@/components/app/Partners/payoutFormat';
import { revealRows } from './partnersAdminFormat';
import styles from './Admin.module.css';
import ps from './AdminPartners.module.css';

const TONE: Record<PartnerDocumentStatus, string> = { pending: 'neutral', in_review: 'info', approved: 'ok', rejected: 'err' };

type Dialog = { kind: 'reject'; doc: AdminPartnerDocumentView } | { kind: 'reveal'; data: AdminPayoutRevealResponse };

/**
 * web-86: en la ficha del socio, documento fiscal (ver/descargar con URL firmada, aprobar o rechazar con
 * motivo), cuenta de cobro, método de pago enmascarado y "Ver datos de pago" (queda registrado).
 * Los datos completos solo viven en el diálogo: al cerrarlo se descartan.
 */
export default function AdminPartnerPayoutSetup({ partnerId, date }: { partnerId: string; date: (iso: string) => string }) {
  const { t, language } = useTranslation();
  const toast = useToast();
  const [data, setData] = useState<AdminPayoutSetupResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const base = `/api/admin/partners/${encodeURIComponent(partnerId)}`;

  const load = useCallback(() => {
    api
      .get<AdminPayoutSetupResponse>(`${base}/payout-setup`)
      .then((r) => {
        setData(r);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, [base]);
  useEffect(() => load(), [load]);

  async function download(doc: AdminPartnerDocumentView) {
    setBusy(`dl-${doc.id}`);
    try {
      const r = await api.post<{ url: string; expiresAt: string }>(`${base}/documents/${doc.id}/download`, {});
      // URL firmada de 5 minutos: se abre de una vez, no se guarda
      window.open(r.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      toast.error(err instanceof ApiError && err.code === 'PARTNER_DOCS_UNAVAILABLE' ? t('admin.partners.payoutSetup.unavailable') : t('admin.common.loadError'));
    } finally {
      setBusy(null);
    }
  }

  async function reviewDoc(doc: AdminPartnerDocumentView, decision: 'approve' | 'reject') {
    setBusy(`rv-${doc.id}`);
    setError('');
    try {
      await api.post(`${base}/documents/${doc.id}/review`, { decision, reason: decision === 'reject' ? reason.trim() : '' });
      toast.success(t(decision === 'approve' ? 'admin.partners.payoutSetup.approvedDone' : 'admin.partners.payoutSetup.rejectedDone'));
      setDialog(null);
      load();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('admin.common.loadError');
      if (decision === 'reject') setError(msg);
      else toast.error(msg);
    } finally {
      setBusy(null);
    }
  }

  async function reveal() {
    setBusy('reveal');
    try {
      const r = await api.post<AdminPayoutRevealResponse>(`${base}/payout-method/reveal`, {});
      setDialog({ kind: 'reveal', data: r });
      load();
    } catch (err) {
      toast.error(err instanceof ApiError && err.status === 429 ? t('admin.partners.payoutSetup.tooMany') : err instanceof ApiError ? err.message : t('admin.common.loadError'));
    } finally {
      setBusy(null);
    }
  }

  if (!data) {
    return (
      <section className={styles.card} aria-labelledby="partner-payout-setup">
        <h2 id="partner-payout-setup" className={styles.cardTitle}>{t('admin.partners.payoutSetup.title')}</h2>
        <p className={styles.muted}>{failed ? t('admin.common.loadError') : '…'}</p>
      </section>
    );
  }

  const current = data.documents.filter((d) => !d.replacedAt);
  const older = data.documents.filter((d) => d.replacedAt);
  const docName = (d: AdminPartnerDocumentView) => (d.kind === 'tax_form' ? `${t('admin.partners.payoutSetup.taxForm')} ${d.formType ?? ''}` : t('admin.partners.payoutSetup.invoice'));

  return (
    <section className={styles.card} aria-labelledby="partner-payout-setup">
      <div className={styles.cardHead}>
        <h2 id="partner-payout-setup" className={styles.cardTitle}>{t('admin.partners.payoutSetup.title')}</h2>
        <span className={`${styles.pill} ${styles[`tone_${data.blockers.length ? 'warn' : 'ok'}`]}`}>
          {data.blockers.length ? t('admin.partners.payoutSetup.blocked') : t('admin.partners.payoutSetup.ready')}
        </span>
      </div>

      {(!data.available.method || !data.available.documents) && (
        <p className={styles.warnBox} role="alert">
          {!data.available.method && t('admin.partners.payoutSetup.missingKey')} {!data.available.documents && t('admin.partners.payoutSetup.missingBucket')}
        </p>
      )}
      {data.blockers.length > 0 && (
        <p className={styles.cardHelp}>
          {t('admin.partners.payoutSetup.excluded')} {data.blockers.map((b) => t(`admin.partners.payoutBlockers.${b}`)).join(' · ')}
        </p>
      )}

      <div className={styles.twoCol}>
        <div className={styles.stack}>
          <h3 className={styles.cardTitle}>{t('admin.partners.payoutSetup.documents')}</h3>
          {current.length === 0 && <p className={styles.muted}>{t('admin.partners.payoutSetup.noDocument')}</p>}
          {current.map((d) => (
            <div key={d.id} className={ps.alert}>
              <p className={ps.alertText}>
                <strong>{docName(d)}</strong>{' '}
                <span className={`${styles.pill} ${styles[`tone_${TONE[d.status]}`]}`}>{t(`admin.partners.docStatuses.${d.status}`)}</span>
                <br />
                <span className={styles.muted}>
                  {date(d.uploadedAt)} · {formatFileSize(d.sizeBytes, language)}
                  {d.entityType && ` · ${t(`admin.partners.payoutSetup.entity.${d.entityType}`)}`}
                  {d.usPerson !== null && ` · ${t(d.usPerson ? 'admin.partners.payoutSetup.us' : 'admin.partners.payoutSetup.nonUs')}`}
                  {d.reviewedAt && ` · ${t('admin.partners.payoutSetup.reviewedBy', { name: d.reviewedBy ?? '—', date: date(d.reviewedAt) })}`}
                </span>
                {d.status === 'rejected' && d.rejectionReason && (
                  <>
                    <br />
                    <span>{t('admin.partners.payoutSetup.reason', { reason: d.rejectionReason })}</span>
                  </>
                )}
              </p>
              <div className={ps.alertActions}>
                <button type="button" className={styles.ghostBtn} disabled={!data.available.documents || busy !== null} onClick={() => void download(d)}>
                  <Download size={14} aria-hidden="true" /> {t('admin.partners.payoutSetup.download')}
                </button>
                {d.status !== 'approved' && (
                  <button type="button" className={styles.ghostBtn} disabled={busy !== null} onClick={() => void reviewDoc(d, 'approve')}>
                    {t('admin.partners.payoutSetup.approve')}
                  </button>
                )}
                {d.status !== 'rejected' && (
                  <button
                    type="button"
                    className={styles.dangerBtn}
                    disabled={busy !== null}
                    onClick={() => {
                      setReason('');
                      setError('');
                      setDialog({ kind: 'reject', doc: d });
                    }}
                  >
                    {t('admin.partners.payoutSetup.reject')}
                  </button>
                )}
              </div>
            </div>
          ))}
          {older.length > 0 && (
            <details>
              <summary className={styles.muted}>{t('admin.partners.payoutSetup.older', { n: older.length })}</summary>
              <ul className={styles.stack}>
                {older.map((d) => (
                  <li key={d.id} className={styles.muted}>
                    {docName(d)} · {t(`admin.partners.docStatuses.${d.status}`)} · {date(d.uploadedAt)}{' '}
                    <button type="button" className={styles.ghostBtn} disabled={!data.available.documents || busy !== null} onClick={() => void download(d)}>
                      <Download size={14} aria-hidden="true" /> {t('admin.partners.payoutSetup.download')}
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <p className={styles.cardHelp}>{t('admin.partners.payoutSetup.downloadHint')}</p>
        </div>

        <div className={styles.stack}>
          <h3 className={styles.cardTitle}>{t('admin.partners.payoutSetup.method')}</h3>
          {data.method ? (
            <>
              <p>
                <Lock size={13} aria-hidden="true" /> {t(`admin.partners.payoutMethods.${data.method.method}`)} · <span className={styles.mono}>{data.method.masked}</span>
              </p>
              <p className={styles.muted}>{t('admin.partners.payoutSetup.since', { date: date(data.method.updatedAt) })}</p>
              {data.method.holderMismatch && <p className={styles.warnBox}>{t('admin.partners.payoutSetup.holderMismatch')}</p>}
              <div>
                <AppButton size="sm" variant="secondary" fullWidth={false} loading={busy === 'reveal'} disabled={!data.available.method || busy !== null} onClick={() => void reveal()}>
                  <Eye size={14} aria-hidden="true" /> {t('admin.partners.payoutSetup.reveal')}
                </AppButton>
              </div>
              <p className={styles.cardHelp}>{t('admin.partners.payoutSetup.revealHint')}</p>
            </>
          ) : (
            <p className={styles.muted}>{t('admin.partners.payoutSetup.noMethod')}</p>
          )}
          {data.history.length > 1 && (
            <details>
              <summary className={styles.muted}>{t('admin.partners.payoutSetup.history', { n: data.history.length })}</summary>
              <ul className={styles.stack}>
                {data.history.map((h) => (
                  <li key={h.createdAt} className={styles.muted}>
                    {t(`admin.partners.payoutMethods.${h.method}`)} · <span className={styles.mono}>{h.masked}</span> · {date(h.createdAt)}
                    {h.replacedAt ? ` → ${date(h.replacedAt)}` : ` (${t('admin.partners.payoutSetup.current')})`}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {data.reveals.length > 0 && (
            <details>
              <summary className={styles.muted}>{t('admin.partners.payoutSetup.reveals', { n: data.reveals.length })}</summary>
              <ul className={styles.stack}>
                {data.reveals.map((r) => (
                  <li key={`${r.createdAt}-${r.adminName}`} className={styles.muted}>{r.adminName} · {date(r.createdAt)}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </div>

      {dialog?.kind === 'reject' && (
        <InboxDialog
          title={t('admin.partners.payoutSetup.rejectTitle', { doc: docName(dialog.doc) })}
          role="alertdialog"
          onClose={() => setDialog(null)}
          footer={
            <div className={styles.footer}>
              <AppButton size="sm" variant="secondary" fullWidth={false} onClick={() => setDialog(null)} disabled={busy !== null}>{t('admin.common.cancel')}</AppButton>
              <AppButton size="sm" fullWidth={false} loading={busy !== null} disabled={busy !== null || reason.trim().length < 3} onClick={() => void reviewDoc(dialog.doc, 'reject')}>
                {t('admin.partners.payoutSetup.reject')}
              </AppButton>
            </div>
          }
        >
          <p className={styles.dialogText}>{t('admin.partners.payoutSetup.rejectText')}</p>
          <label className={ps.label}>
            {t('admin.partners.payoutSetup.reasonLabel')}
            <textarea className={ps.textarea} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
          </label>
          {error && <p className={ps.error} role="alert">{error}</p>}
        </InboxDialog>
      )}

      {dialog?.kind === 'reveal' && (
        <InboxDialog title={t('admin.partners.payoutSetup.revealTitle')} onClose={() => setDialog(null)}>
          <p className={styles.warnBox}>{t('admin.partners.payoutSetup.revealLogged', { date: date(dialog.data.revealedAt) })}</p>
          <dl className={ps.previewFacts}>
            {revealRows(dialog.data.details).map((row) => (
              <React.Fragment key={row.key}>
                <dt>{t(`admin.partners.payoutFields.${row.key}`)}</dt>
                <dd className={styles.mono}>{row.key === 'method' ? t(`admin.partners.payoutMethods.${row.value}`) : row.key === 'accountType' ? t(`admin.partners.accountTypes.${row.value}`) : row.value}</dd>
              </React.Fragment>
            ))}
          </dl>
        </InboxDialog>
      )}
    </section>
  );
}
