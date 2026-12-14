'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AlertTriangle, ArrowLeft, Check, ExternalLink } from 'lucide-react';
import { partnerCountryLabel, type PartnerStatus, type PartnerTier } from '@gensmart/shared';
import { api, ApiError } from '@/lib/api';
import { useToast } from '@/components/ui/Toast';
import { useTranslation } from '@/hooks/useTranslation';
import Spinner from '@/components/ui/Spinner';
import AppButton from '@/components/app/AppButton/AppButton';
import InboxDialog from '@/components/app/Inbox/InboxDialog';
import { formatPartnerUsd, partnerLink } from '@/components/app/Partners/partnersFormat';
import { ADMIN_PARTNERS_COUNT_EVENT } from './AdminRail';
import AdminPartnerPayoutSetup from './AdminPartnerPayoutSetup';
import { formatNumber, planLabel, shortDate } from './adminFormat';
import {
  PARTNER_TIERS,
  commissionTone,
  parseInvoicesInput,
  parsePercentInput,
  parseUsdInput,
  partnerStatusTone,
  statusActions,
} from './partnersAdminFormat';
import styles from './Admin.module.css';
import ps from './AdminPartners.module.css';

type CommissionStatus = 'pending' | 'approved' | 'paid' | 'voided';

interface Commission {
  id: string;
  kind: 'commission' | 'bonus' | 'adjustment';
  status: CommissionStatus;
  organizationId: string | null;
  organizationName: string;
  invoiceNumber: number | null;
  percent: number | null;
  amountUsd: number;
  holdUntil: string;
  voidReason: string | null;
  note: string | null;
  createdAt: string;
}

interface RefundAlert {
  id: string;
  organizationId: string | null;
  organizationName: string;
  invoiceNumber: number | null;
  stripeInvoiceId: string;
  amountRefundedUsd: number;
  createdAt: string;
}

interface PartnerDetail {
  id: string;
  userName: string;
  userEmail: string;
  organizationId: string | null;
  organizationName: string | null;
  organizationPlan: string | null;
  code: string;
  status: PartnerStatus;
  statusReason: string | null;
  tier: PartnerTier;
  commissionPercent: number | null;
  commissionInvoices: number | null;
  effectiveTerms: { percent: number; invoices: number };
  displayName: string;
  country: string;
  website: string | null;
  promotionPlan: string;
  language: 'es' | 'en';
  termsVersion: string;
  termsAcceptedAt: string;
  signupFromPartners: boolean;
  createdAt: string;
  stats: { clicks: number; signups: number; payingCustomers: number };
  totals: Record<CommissionStatus, number>;
  referred: Array<{ id: string; name: string; plan: string; isSuspended: boolean; subscriptionStatus: string | null; paidInvoices: number }>;
  commissions: Commission[];
  refundAlerts: RefundAlert[];
  payouts: Array<{ id: string; amountUsd: number; paidAt: string; reference: string; note: string | null; method: 'wise' | 'paypal' | 'bank' | null }>;
  directoryProfileId: string | null;
  demoAgent: { id: string; name: string; status: string } | null;
}

type Dialog =
  | { kind: 'status'; action: 'approve' | 'reject' | 'suspend' | 'reactivate' }
  | { kind: 'terms' }
  | { kind: 'void'; commission: Commission }
  | { kind: 'adjust'; preset?: string; note?: string };

/** web-65: ficha del socio en Admin (solicitud, estado, condiciones, referidos, comisiones, pagos y alertas). */
export default function AdminPartner() {
  const { t, language } = useTranslation();
  const toast = useToast();
  const params = useParams<{ id: string }>();
  const id = params.id;
  const [data, setData] = useState<PartnerDetail | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error' | 'notFound'>('loading');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reason, setReason] = useState('');
  const [tier, setTier] = useState<PartnerTier>('referral');
  const [percent, setPercent] = useState('');
  const [invoices, setInvoices] = useState('');
  const [amount, setAmount] = useState('');

  const load = useCallback(() => {
    api
      .get<{ partner: PartnerDetail }>(`/api/admin/partners/${encodeURIComponent(id)}`)
      .then((r) => {
        setData(r.partner);
        setState('ready');
      })
      .catch((err) => setState(err instanceof ApiError && err.status === 404 ? 'notFound' : 'error'));
  }, [id]);
  useEffect(() => load(), [load]);

  const usd = (v: number) => formatPartnerUsd(v, language);
  const n = (v: number) => formatNumber(v, language);
  const date = (iso: string) => shortDate(iso, language);
  const day = (d: string) => shortDate(`${d}T12:00:00Z`, language);

  function open(d: Dialog) {
    setError('');
    setReason(d.kind === 'adjust' ? (d.note ?? '') : '');
    if (d.kind === 'terms' && data) {
      setTier(data.tier);
      setPercent(data.commissionPercent === null ? '' : String(data.commissionPercent));
      setInvoices(data.commissionInvoices === null ? '' : String(data.commissionInvoices));
    }
    if (d.kind === 'adjust') setAmount(d.preset ?? '');
    setDialog(d);
  }

  async function run(fn: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError('');
    try {
      await fn();
      setDialog(null);
      toast.success(done);
      window.dispatchEvent(new Event(ADMIN_PARTNERS_COUNT_EVENT));
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('admin.common.loadError'));
    } finally {
      setBusy(false);
    }
  }

  async function review(alert: RefundAlert) {
    try {
      await api.post(`/api/admin/partners/${id}/refund-alerts/${alert.id}/review`, {});
      toast.success(t('admin.partners.alerts.reviewed'));
      window.dispatchEvent(new Event(ADMIN_PARTNERS_COUNT_EVENT));
      load();
    } catch {
      toast.error(t('admin.common.loadError'));
    }
  }

  if (state === 'loading') return <div className={styles.center}><Spinner size="md" /></div>;
  if (state === 'notFound' || state === 'error' || !data) {
    return (
      <div className={styles.body}>
        <div className={styles.card} role="alert">
          <p>{t(state === 'notFound' ? 'admin.partners.notFound' : 'admin.common.loadError')}</p>
          <Link href="/admin/partners" className={styles.link}>{t('admin.partners.back')}</Link>
        </div>
      </div>
    );
  }

  const p = data;
  const parsedPercent = parsePercentInput(percent);
  const parsedInvoices = parseInvoicesInput(invoices);
  const parsedAmount = parseUsdInput(amount);
  const alertForCommission = (c: Commission) => p.refundAlerts.find((a) => a.invoiceNumber === c.invoiceNumber && a.organizationId === c.organizationId);

  return (
    <div className={styles.body}>
      <Link href="/admin/partners" className={styles.backLink}>
        <ArrowLeft size={15} aria-hidden="true" />
        {t('admin.partners.back')}
      </Link>

      <header className={styles.orgHead}>
        <div className={styles.orgTitle}>
          <div className={styles.orgTitleRow}>
            <h1 className={styles.orgName}>{p.displayName}</h1>
            <span className={`${styles.pill} ${styles[`tone_${partnerStatusTone(p.status)}`]}`}>{t(`admin.partners.statuses.${p.status}`)}</span>
            <span className={styles.pill}>{t(`admin.partners.tiers.${p.tier}`)}</span>
          </div>
          <p className={styles.orgMeta}>
            <span className={styles.mono}>{p.code}</span> · <span className={styles.mono}>{partnerLink(p.code)}</span> · {p.userName} · {p.userEmail}
          </p>
        </div>
        <div className={styles.orgActions}>
          {statusActions(p.status).map((action) => (
            <AppButton
              key={action}
              size="sm"
              variant={action === 'approve' || action === 'reactivate' ? 'primary' : 'secondary'}
              fullWidth={false}
              onClick={() => open({ kind: 'status', action })}
            >
              {t(`admin.partners.actions.${action}`)}
            </AppButton>
          ))}
        </div>
      </header>

      {p.refundAlerts.length > 0 && (
        <section className={ps.alerts} aria-label={t('admin.partners.alerts.title')}>
          {p.refundAlerts.map((a) => (
            <div key={a.id} className={ps.alert} role="status">
              <p className={ps.alertText}>
                <AlertTriangle size={14} aria-hidden="true" />{' '}
                {t('admin.partners.alerts.text', { n: a.invoiceNumber ?? '—', org: a.organizationName, amount: usd(a.amountRefundedUsd) })}
              </p>
              <div className={ps.alertActions}>
                {(() => {
                  const c = p.commissions.find((x) => x.kind === 'commission' && x.invoiceNumber === a.invoiceNumber && x.organizationId === a.organizationId && (x.status === 'pending' || x.status === 'approved'));
                  return c ? (
                    <button type="button" className={styles.ghostBtn} onClick={() => open({ kind: 'void', commission: c })}>{t('admin.partners.alerts.void')}</button>
                  ) : null;
                })()}
                <button
                  type="button"
                  className={styles.ghostBtn}
                  onClick={() => open({ kind: 'adjust', note: t('admin.partners.alerts.adjustNote', { n: a.invoiceNumber ?? '—', org: a.organizationName }) })}
                >
                  {t('admin.partners.alerts.adjust')}
                </button>
                <button type="button" className={styles.ghostBtn} onClick={() => void review(a)}>
                  <Check size={14} aria-hidden="true" /> {t('admin.partners.alerts.review')}
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      <div className={styles.kpis}>
        {(['clicks', 'signups', 'payingCustomers'] as const).map((k) => (
          <div key={k} className={styles.kpi}>
            <span className={styles.kpiLabel}>{t(`admin.partners.kpi.${k}`)}</span>
            <span className={styles.kpiValue}>{n(p.stats[k])}</span>
          </div>
        ))}
        {(['pending', 'approved', 'paid'] as const).map((k) => (
          <div key={k} className={styles.kpi}>
            <span className={styles.kpiLabel}>{t(`admin.partners.totals.${k}`)}</span>
            <span className={`${styles.kpiValue} ${p.totals[k] < 0 ? ps.negative : ''}`}>{usd(p.totals[k])}</span>
          </div>
        ))}
      </div>

      <div className={styles.twoCol}>
        <section className={styles.card} aria-labelledby="partner-app">
          <h2 id="partner-app" className={styles.cardTitle}>{t('admin.partners.application.title')}</h2>
          <dl className={styles.dl}>
            <dt>{t('admin.partners.application.user')}</dt>
            <dd>{p.userName} · {p.userEmail}</dd>
            <dt>{t('admin.partners.application.org')}</dt>
            <dd>
              {p.organizationId ? (
                <Link href={`/admin/organizations/${p.organizationId}`} className={styles.link}>
                  {p.organizationName} · {planLabel(p.organizationPlan ?? '', t)}
                </Link>
              ) : '—'}
            </dd>
            <dt>{t('admin.partners.application.country')}</dt>
            <dd>{partnerCountryLabel(p.country, language === 'en' ? 'en' : 'es')}</dd>
            <dt>{t('admin.partners.application.website')}</dt>
            <dd>
              {p.website ? (
                <a className={styles.extLink} href={p.website} target="_blank" rel="noopener noreferrer">
                  {p.website} <ExternalLink size={12} aria-hidden="true" />
                </a>
              ) : '—'}
            </dd>
            <dt>{t('admin.partners.application.promotion')}</dt>
            <dd className={ps.preWrap}>{p.promotionPlan}</dd>
            <dt>{t('admin.partners.application.language')}</dt>
            <dd>{p.language.toUpperCase()}</dd>
            <dt>{t('admin.partners.application.source')}</dt>
            <dd>{t(p.signupFromPartners ? 'admin.partners.application.fromSite' : 'admin.partners.application.fromApp')}</dd>
            <dt>{t('admin.partners.application.terms')}</dt>
            <dd>{t('admin.partners.application.termsValue', { version: p.termsVersion, date: date(p.termsAcceptedAt) })}</dd>
            <dt>{t('admin.partners.application.applied')}</dt>
            <dd>{date(p.createdAt)}</dd>
            {p.statusReason && (
              <>
                <dt>{t('admin.partners.application.reason')}</dt>
                <dd>{p.statusReason}</dd>
              </>
            )}
          </dl>
        </section>

        <div className={styles.stack}>
          <section className={styles.card} aria-labelledby="partner-terms">
            <h2 id="partner-terms" className={styles.cardTitle}>{t('admin.partners.terms.title')}</h2>
            <dl className={styles.dl}>
              <dt>{t('admin.partners.terms.tier')}</dt>
              <dd>{t(`admin.partners.tiers.${p.tier}`)}</dd>
              <dt>{t('admin.partners.terms.percent')}</dt>
              <dd>{p.effectiveTerms.percent} % {p.commissionPercent === null && <span className={styles.muted}>· {t('admin.partners.terms.program')}</span>}</dd>
              <dt>{t('admin.partners.terms.invoices')}</dt>
              <dd>{p.effectiveTerms.invoices} {p.commissionInvoices === null && <span className={styles.muted}>· {t('admin.partners.terms.program')}</span>}</dd>
            </dl>
            <div className={ps.actions}>
              <AppButton size="sm" variant="secondary" fullWidth={false} onClick={() => open({ kind: 'terms' })}>{t('admin.partners.terms.edit')}</AppButton>
            </div>
          </section>
          <section className={styles.card} aria-labelledby="partner-extra">
            <h2 id="partner-extra" className={styles.cardTitle}>{t('admin.partners.extra.title')}</h2>
            <dl className={styles.dl}>
              <dt>{t('admin.partners.extra.directory')}</dt>
              <dd>
                <Link className={styles.link} href={p.directoryProfileId ? `/admin/partners/directory/${p.directoryProfileId}` : `/admin/partners/directory/new?partner=${p.id}`}>
                  {t(p.directoryProfileId ? 'admin.partners.extra.editProfile' : 'admin.partners.extra.createProfile')}
                </Link>
              </dd>
              <dt>{t('admin.partners.extra.demo')}</dt>
              <dd>
                {p.demoAgent ? (
                  <>
                    {p.demoAgent.name} · <span className={styles.pill}>{t('agents.demoTag')}</span>{' '}
                    {p.demoAgent.status === 'draft' && <span className={styles.muted}>{t('admin.partners.extra.demoPaused')}</span>}
                  </>
                ) : (
                  <span className={styles.muted}>{t('admin.partners.extra.noDemo')}</span>
                )}
              </dd>
            </dl>
          </section>
        </div>
      </div>

      <section className={`${styles.card} ${styles.cardFlush}`} aria-labelledby="partner-referred">
        <div className={`${styles.cardHead} ${ps.flushHead}`}>
          <h2 id="partner-referred" className={styles.cardTitle}>{t('admin.partners.referred.title', { count: p.referred.length })}</h2>
        </div>
        {p.referred.length === 0 ? (
          <p className={styles.empty}>{t('admin.partners.referred.empty')}</p>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">{t('admin.partners.referred.org')}</th>
                  <th scope="col">{t('admin.partners.referred.plan')}</th>
                  <th scope="col">{t('admin.partners.referred.status')}</th>
                  <th scope="col" className={styles.num}>{t('admin.partners.referred.invoices')}</th>
                </tr>
              </thead>
              <tbody>
                {p.referred.map((o) => (
                  <tr key={o.id}>
                    <td><Link className={styles.rowLink} href={`/admin/organizations/${o.id}`}>{o.name}</Link></td>
                    <td><span className={styles.pill}>{planLabel(o.plan, t)}</span></td>
                    <td>{o.isSuspended ? t('admin.status.suspended') : (o.subscriptionStatus ?? '—')}</td>
                    <td className={styles.num}>{n(o.paidInvoices)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={`${styles.card} ${styles.cardFlush}`} aria-labelledby="partner-commissions">
        <div className={`${styles.cardHead} ${ps.flushHead}`}>
          <h2 id="partner-commissions" className={styles.cardTitle}>{t('admin.partners.commissions.title')}</h2>
          <AppButton size="sm" variant="secondary" fullWidth={false} onClick={() => open({ kind: 'adjust' })}>{t('admin.partners.commissions.adjust')}</AppButton>
        </div>
        {p.commissions.length === 0 ? (
          <p className={styles.empty}>{t('admin.partners.commissions.empty')}</p>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">{t('admin.partners.commissions.date')}</th>
                  <th scope="col">{t('admin.partners.commissions.concept')}</th>
                  <th scope="col">{t('admin.partners.commissions.customer')}</th>
                  <th scope="col" className={styles.num}>{t('admin.partners.commissions.amount')}</th>
                  <th scope="col">{t('admin.partners.commissions.status')}</th>
                  <th scope="col"><span className="gsSr">{t('admin.partners.commissions.actions')}</span></th>
                </tr>
              </thead>
              <tbody>
                {p.commissions.map((c) => (
                  <tr key={c.id}>
                    <td className={styles.muted}>{date(c.createdAt)}</td>
                    <td>
                      {c.invoiceNumber === null
                        ? t('admin.partners.commissions.kinds.manual')
                        : t(`admin.partners.commissions.kinds.${c.kind}`, { n: c.invoiceNumber, percent: c.percent ?? '' })}
                      {c.note && <span className={styles.sub}>{c.note}</span>}
                      {alertForCommission(c) && <span className={styles.sub}><AlertTriangle size={12} aria-hidden="true" /> {t('admin.partners.commissions.partialRefund')}</span>}
                    </td>
                    <td>{c.organizationId ? <Link className={styles.rowLink} href={`/admin/organizations/${c.organizationId}`}>{c.organizationName}</Link> : (c.organizationName || '—')}</td>
                    <td className={`${styles.num} ${c.amountUsd < 0 ? ps.negative : ''}`}>{usd(c.amountUsd)}</td>
                    <td>
                      <span className={`${styles.pill} ${styles[`tone_${commissionTone(c.status)}`]}`}>
                        {t(`admin.partners.commissions.states.${c.status}`)}
                        {c.status === 'pending' && ` · ${date(c.holdUntil)}`}
                      </span>
                      {c.voidReason && <span className={styles.sub}>{t(`admin.partners.commissions.voidReasons.${c.voidReason}`)}</span>}
                    </td>
                    <td>
                      {(c.status === 'pending' || c.status === 'approved') && (
                        <button type="button" className={styles.ghostBtn} onClick={() => open({ kind: 'void', commission: c })}>
                          {t('admin.partners.commissions.void')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <AdminPartnerPayoutSetup partnerId={p.id} date={date} />

      <section className={`${styles.card} ${styles.cardFlush}`} aria-labelledby="partner-payouts">
        <div className={`${styles.cardHead} ${ps.flushHead}`}>
          <h2 id="partner-payouts" className={styles.cardTitle}>{t('admin.partners.payouts.title')}</h2>
          <Link className={styles.link} href="/admin/partners/payouts">{t('admin.partners.payouts.goToCut')}</Link>
        </div>
        {p.payouts.length === 0 ? (
          <p className={styles.empty}>{t('admin.partners.payouts.empty')}</p>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">{t('admin.partners.payouts.date')}</th>
                  <th scope="col">{t('admin.partners.payouts.reference')}</th>
                  <th scope="col">{t('admin.partners.payouts.method')}</th>
                  <th scope="col">{t('admin.partners.payouts.note')}</th>
                  <th scope="col" className={styles.num}>{t('admin.partners.payouts.amount')}</th>
                </tr>
              </thead>
              <tbody>
                {p.payouts.map((x) => (
                  <tr key={x.id}>
                    <td>{day(x.paidAt)}</td>
                    <td className={styles.mono}>{x.reference}</td>
                    <td>{x.method ? t(`admin.partners.payoutMethods.${x.method}`) : '—'}</td>
                    <td className={styles.muted}>{x.note ?? '—'}</td>
                    <td className={styles.num}>{usd(x.amountUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {dialog?.kind === 'status' && (
        <InboxDialog
          title={t(`admin.partners.dialogs.${dialog.action}.title`, { name: p.displayName })}
          role={dialog.action === 'approve' || dialog.action === 'reactivate' ? 'dialog' : 'alertdialog'}
          onClose={() => setDialog(null)}
          footer={
            <div className={styles.footer}>
              <AppButton size="sm" variant="secondary" fullWidth={false} onClick={() => setDialog(null)} disabled={busy}>{t('admin.common.cancel')}</AppButton>
              <AppButton
                size="sm"
                fullWidth={false}
                loading={busy}
                disabled={busy}
                onClick={() =>
                  void run(
                    () => api.post(`/api/admin/partners/${id}/status`, { action: dialog.action, reason }),
                    t(`admin.partners.dialogs.${dialog.action}.done`)
                  )
                }
              >
                {t(`admin.partners.actions.${dialog.action}`)}
              </AppButton>
            </div>
          }
        >
          <p className={styles.dialogText}>{t(`admin.partners.dialogs.${dialog.action}.text`)}</p>
          {dialog.action === 'reject' && (
            <label className={ps.label}>
              {t('admin.partners.dialogs.reject.reason')}
              <textarea className={ps.textarea} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
              <span className={ps.hint}>{t('admin.partners.dialogs.reject.reasonHint', { lang: p.language.toUpperCase() })}</span>
            </label>
          )}
          {error && <p className={ps.error} role="alert">{error}</p>}
        </InboxDialog>
      )}

      {dialog?.kind === 'terms' && (
        <InboxDialog
          title={t('admin.partners.terms.dialogTitle')}
          onClose={() => setDialog(null)}
          footer={
            <div className={styles.footer}>
              <AppButton size="sm" variant="secondary" fullWidth={false} onClick={() => setDialog(null)} disabled={busy}>{t('admin.common.cancel')}</AppButton>
              <AppButton
                size="sm"
                fullWidth={false}
                loading={busy}
                disabled={busy || parsedPercent === undefined || parsedInvoices === undefined}
                onClick={() =>
                  void run(
                    () => api.put(`/api/admin/partners/${id}/terms`, { tier, commissionPercent: parsedPercent ?? null, commissionInvoices: parsedInvoices ?? null }),
                    t('admin.partners.terms.saved')
                  )
                }
              >
                {t('admin.common.save')}
              </AppButton>
            </div>
          }
        >
          <div className={ps.formGrid}>
            <label className={ps.label}>
              {t('admin.partners.terms.tier')}
              <select className={styles.select} value={tier} onChange={(e) => setTier(e.target.value as PartnerTier)}>
                {PARTNER_TIERS.map((x) => <option key={x} value={x}>{t(`admin.partners.tiers.${x}`)}</option>)}
              </select>
            </label>
            <label className={ps.label}>
              {t('admin.partners.terms.percent')}
              <input className={styles.input} inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} placeholder={String(p.effectiveTerms.percent)} />
              <span className={ps.hint}>{t('admin.partners.terms.emptyHint')}</span>
              {parsedPercent === undefined && <span className={ps.error}>{t('admin.partners.terms.percentError')}</span>}
            </label>
            <label className={ps.label}>
              {t('admin.partners.terms.invoices')}
              <input className={styles.input} inputMode="numeric" value={invoices} onChange={(e) => setInvoices(e.target.value)} placeholder={String(p.effectiveTerms.invoices)} />
              <span className={ps.hint}>{t('admin.partners.terms.emptyHint')}</span>
              {parsedInvoices === undefined && <span className={ps.error}>{t('admin.partners.terms.invoicesError')}</span>}
            </label>
            <p className={styles.warnBox}>{t('admin.partners.terms.onlyNew')}</p>
          </div>
          {error && <p className={ps.error} role="alert">{error}</p>}
        </InboxDialog>
      )}

      {dialog?.kind === 'void' && (
        <InboxDialog
          title={t('admin.partners.void.title')}
          role="alertdialog"
          onClose={() => setDialog(null)}
          footer={
            <div className={styles.footer}>
              <AppButton size="sm" variant="secondary" fullWidth={false} onClick={() => setDialog(null)} disabled={busy}>{t('admin.common.cancel')}</AppButton>
              <AppButton
                size="sm"
                fullWidth={false}
                loading={busy}
                disabled={busy || reason.trim().length < 3}
                onClick={() => void run(() => api.post(`/api/admin/partners/${id}/commissions/${dialog.commission.id}/void`, { note: reason.trim() }), t('admin.partners.void.done'))}
              >
                {t('admin.partners.commissions.void')}
              </AppButton>
            </div>
          }
        >
          <p className={styles.dialogText}>
            {t('admin.partners.void.text', { amount: usd(dialog.commission.amountUsd), org: dialog.commission.organizationName || '—' })}
          </p>
          <label className={ps.label}>
            {t('admin.partners.void.reason')}
            <textarea className={ps.textarea} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
          </label>
          {error && <p className={ps.error} role="alert">{error}</p>}
        </InboxDialog>
      )}

      {dialog?.kind === 'adjust' && (
        <InboxDialog
          title={t('admin.partners.adjust.title')}
          onClose={() => setDialog(null)}
          footer={
            <div className={styles.footer}>
              <AppButton size="sm" variant="secondary" fullWidth={false} onClick={() => setDialog(null)} disabled={busy}>{t('admin.common.cancel')}</AppButton>
              <AppButton
                size="sm"
                fullWidth={false}
                loading={busy}
                disabled={busy || parsedAmount === null || parsedAmount === 0 || reason.trim().length < 3}
                onClick={() => void run(() => api.post(`/api/admin/partners/${id}/adjustments`, { amountUsd: parsedAmount, note: reason.trim() }), t('admin.partners.adjust.done'))}
              >
                {t('admin.partners.adjust.save')}
              </AppButton>
            </div>
          }
        >
          <p className={styles.dialogText}>{t('admin.partners.adjust.text')}</p>
          <div className={ps.formGrid}>
            <label className={ps.label}>
              {t('admin.partners.adjust.amount')}
              <input className={styles.input} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="-12.50" />
              {amount && parsedAmount === null && <span className={ps.error}>{t('admin.partners.adjust.amountError')}</span>}
            </label>
            <label className={ps.label}>
              {t('admin.partners.adjust.reason')}
              <textarea className={ps.textarea} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
            </label>
          </div>
          {error && <p className={ps.error} role="alert">{error}</p>}
        </InboxDialog>
      )}
    </div>
  );
}
