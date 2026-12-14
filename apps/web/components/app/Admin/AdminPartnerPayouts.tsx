'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Download } from 'lucide-react';
import type { PartnerPayoutBlocker, PartnerStatus } from '@gensmart/shared';
import { api, ApiError } from '@/lib/api';
import { useToast } from '@/components/ui/Toast';
import { useTranslation } from '@/hooks/useTranslation';
import Spinner from '@/components/ui/Spinner';
import PageHeader from '@/components/app/PageHeader/PageHeader';
import AppButton from '@/components/app/AppButton/AppButton';
import InboxDialog from '@/components/app/Inbox/InboxDialog';
import { formatPartnerUsd } from '@/components/app/Partners/partnersFormat';
import AdminPartnersTabs from './AdminPartnersTabs';
import { ADMIN_PARTNERS_COUNT_EVENT } from './AdminRail';
import { parseUsdInput, payoutAmountMatches, todayInput } from './partnersAdminFormat';
import styles from './Admin.module.css';
import ps from './AdminPartners.module.css';

interface CutRow {
  partnerId: string;
  displayName: string;
  userEmail: string;
  code: string;
  status: PartnerStatus;
  commissionsUsd: number;
  bonusesUsd: number;
  adjustmentsUsd: number;
  totalUsd: number;
  items: number;
  payable: boolean;
  openRefundAlerts: number;
  /** web-86: sin documento fiscal aprobado o sin método de pago, no sale (se acumula). */
  payoutBlockers: PartnerPayoutBlocker[];
  method: 'wise' | 'paypal' | 'bank' | null;
}

interface CutAlert {
  id: string;
  partnerId: string;
  partnerName: string;
  organizationName: string;
  invoiceNumber: number | null;
  amountRefundedUsd: number;
}

/**
 * web-65: corte de pagos. Por socio, el total `approved` sin pagar (comisiones + bonos + ajustes, que
 * pueden restar). "Registrar pago" solo con total positivo y con el monto exacto; un total cero o
 * negativo se arrastra al siguiente corte. Las alertas de reembolso parcial se ven aquí también.
 */
export default function AdminPartnerPayouts() {
  const { t, language } = useTranslation();
  const toast = useToast();
  const [rows, setRows] = useState<CutRow[] | null>(null);
  const [alerts, setAlerts] = useState<CutAlert[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [paying, setPaying] = useState<CutRow | null>(null);
  const [paidAt, setPaidAt] = useState(todayInput());
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);

  const load = useCallback(() => {
    api
      .get<{ rows: CutRow[]; refundAlerts: CutAlert[] }>('/api/admin/partners/payouts')
      .then((r) => {
        setRows(r.rows);
        setAlerts(r.refundAlerts);
        setState('ready');
      })
      .catch(() => setState('error'));
  }, []);
  useEffect(() => load(), [load]);

  const usd = (v: number) => formatPartnerUsd(v, language);
  const parsed = parseUsdInput(amount);
  const matches = paying ? payoutAmountMatches(parsed, paying.totalUsd) : false;

  function openPay(row: CutRow) {
    setPaying(row);
    setPaidAt(todayInput());
    setAmount(row.totalUsd.toFixed(2));
    setReference('');
    setNote('');
    setError('');
  }

  async function pay() {
    if (!paying || !matches || reference.trim().length < 2) return;
    setBusy(true);
    setError('');
    try {
      await api.post(`/api/admin/partners/${paying.partnerId}/payouts`, { paidAt, amountUsd: parsed, reference: reference.trim(), note: note.trim() });
      toast.success(t('admin.partners.cut.paid', { name: paying.displayName, amount: usd(paying.totalUsd) }));
      setPaying(null);
      load();
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === 'AMOUNT_MISMATCH'
          ? t('admin.partners.cut.mismatchServer')
          : err instanceof ApiError && err.code === 'NOTHING_TO_PAY'
            ? t('admin.partners.cut.nothing')
            : err instanceof ApiError && err.code === 'PAYOUT_NOT_READY'
              ? t('admin.partners.cut.notReady')
              : t('admin.common.loadError')
      );
      load();
    } finally {
      setBusy(false);
    }
  }

  async function exportCsv() {
    setExporting(true);
    try {
      const { blob, filename } = await api.download('/api/admin/partners/payouts.csv');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename ?? 'gensmart-partner-payouts.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      toast.error(t('admin.common.loadError'));
    } finally {
      setExporting(false);
    }
  }

  const payableTotal = rows?.filter((r) => r.payable).reduce((acc, r) => acc + Math.round(r.totalUsd * 100), 0) ?? 0;

  return (
    <>
      <PageHeader
        title={t('admin.partners.cut.title')}
        subtitle={rows ? t('admin.partners.cut.subtitle', { total: usd(payableTotal / 100), count: rows.filter((r) => r.payable).length }) : undefined}
      />
      <div className={styles.body}>
        <AdminPartnersTabs active="payouts" />

        {alerts.length > 0 && (
          <section className={ps.alerts} aria-label={t('admin.partners.alerts.title')}>
            {alerts.map((a) => (
              <div key={a.id} className={ps.alert} role="status">
                <p className={ps.alertText}>
                  <AlertTriangle size={14} aria-hidden="true" />{' '}
                  <b>{a.partnerName}</b> · {t('admin.partners.alerts.text', { n: a.invoiceNumber ?? '—', org: a.organizationName, amount: usd(a.amountRefundedUsd) })}
                </p>
                <Link className={styles.ghostBtn} href={`/admin/partners/${a.partnerId}`} onClick={() => window.dispatchEvent(new Event(ADMIN_PARTNERS_COUNT_EVENT))}>
                  {t('admin.partners.alerts.open')}
                </Link>
              </div>
            ))}
          </section>
        )}

        <section className={`${styles.card} ${styles.cardFlush}`} aria-labelledby="cut-title" aria-busy={state === 'loading'}>
          <div className={`${styles.cardHead} ${ps.flushHead}`}>
            <h2 id="cut-title" className={styles.cardTitle}>{t('admin.partners.cut.table')}</h2>
            <button type="button" className={styles.ghostBtn} onClick={() => void exportCsv()} disabled={exporting || !rows?.length}>
              <Download size={15} aria-hidden="true" /> {t('admin.partners.cut.export')}
            </button>
          </div>
          <p className={`${styles.legend} ${ps.flushPad}`}>{t('admin.partners.cut.legend')}</p>
          {rows && rows.some((r) => r.totalUsd > 0 && r.payoutBlockers.length > 0) && (
            <p className={`${styles.warnBox} ${ps.flushPad}`} role="status">
              {t('admin.partners.cut.excludedNotice', { count: rows.filter((r) => r.totalUsd > 0 && r.payoutBlockers.length > 0).length })}
            </p>
          )}
          {state === 'loading' && !rows ? (
            <div className={styles.center}><Spinner size="md" /></div>
          ) : state === 'error' ? (
            <div className={styles.empty} role="alert">
              <p>{t('admin.common.loadError')}</p>
              <AppButton size="sm" variant="secondary" onClick={load}>{t('admin.common.retry')}</AppButton>
            </div>
          ) : !rows || rows.length === 0 ? (
            <p className={styles.empty}>{t('admin.partners.cut.empty')}</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">{t('admin.partners.colPartner')}</th>
                    <th scope="col" className={styles.num}>{t('admin.partners.cut.commissions')}</th>
                    <th scope="col" className={styles.num}>{t('admin.partners.cut.bonuses')}</th>
                    <th scope="col" className={styles.num}>{t('admin.partners.cut.adjustments')}</th>
                    <th scope="col" className={styles.num}>{t('admin.partners.cut.total')}</th>
                    <th scope="col"><span className="gsSr">{t('admin.partners.commissions.actions')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.partnerId}>
                      <td>
                        <Link href={`/admin/partners/${r.partnerId}`} className={styles.rowLink}>
                          {r.displayName}
                          <span className={styles.slug}>{r.code} · {r.userEmail}</span>
                        </Link>
                        {r.status !== 'approved' && <span className={styles.sub}>{t(`admin.partners.statuses.${r.status}`)}</span>}
                        {r.openRefundAlerts > 0 && (
                          <span className={styles.sub}><AlertTriangle size={12} aria-hidden="true" /> {t('admin.partners.alertsCount', { count: r.openRefundAlerts })}</span>
                        )}
                        {r.method && <span className={styles.sub}>{t('admin.partners.cut.via', { method: t(`admin.partners.payoutMethods.${r.method}`) })}</span>}
                      </td>
                      <td className={styles.num}>{usd(r.commissionsUsd)}</td>
                      <td className={styles.num}>{usd(r.bonusesUsd)}</td>
                      <td className={`${styles.num} ${r.adjustmentsUsd < 0 ? ps.negative : ''}`}>{usd(r.adjustmentsUsd)}</td>
                      <td className={`${styles.num} ${r.totalUsd < 0 ? ps.negative : ''}`}><b>{usd(r.totalUsd)}</b></td>
                      <td>
                        {r.payable ? (
                          <AppButton size="sm" fullWidth={false} onClick={() => openPay(r)}>{t('admin.partners.cut.register')}</AppButton>
                        ) : r.totalUsd > 0 && r.payoutBlockers.length > 0 ? (
                          <span className={styles.muted}>
                            {t('admin.partners.cut.excluded')}{' '}
                            {r.payoutBlockers.map((b) => t(`admin.partners.payoutBlockers.${b}`)).join(' · ')}
                          </span>
                        ) : (
                          <span className={styles.muted}>{t('admin.partners.cut.carries')}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {paying && (
        <InboxDialog
          title={t('admin.partners.cut.dialogTitle', { name: paying.displayName })}
          onClose={() => setPaying(null)}
          footer={
            <div className={styles.footer}>
              <AppButton size="sm" variant="secondary" fullWidth={false} onClick={() => setPaying(null)} disabled={busy}>{t('admin.common.cancel')}</AppButton>
              <AppButton size="sm" fullWidth={false} loading={busy} disabled={busy || !matches || reference.trim().length < 2 || !paidAt} onClick={() => void pay()}>
                {t('admin.partners.cut.save')}
              </AppButton>
            </div>
          }
        >
          <p className={styles.dialogText}>{t('admin.partners.cut.dialogText', { total: usd(paying.totalUsd), items: paying.items })}</p>
          <div className={ps.formGrid}>
            <label className={ps.label}>
              {t('admin.partners.cut.date')}
              <input className={styles.input} type="date" value={paidAt} onChange={(e) => setPaidAt(e.target.value)} />
            </label>
            <label className={ps.label}>
              {t('admin.partners.cut.amount')}
              <input className={styles.input} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
              {!matches && <span className={ps.error}>{t('admin.partners.cut.mismatch', { total: usd(paying.totalUsd) })}</span>}
            </label>
            <label className={ps.label}>
              {t('admin.partners.cut.reference')}
              <input className={styles.input} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={200} />
            </label>
            <label className={ps.label}>
              {t('admin.partners.cut.note')}
              <textarea className={ps.textarea} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
            </label>
          </div>
          <p className={styles.note}>{t('admin.partners.cut.mailNote')}</p>
          {error && <p className={ps.error} role="alert">{error}</p>}
        </InboxDialog>
      )}
    </>
  );
}
