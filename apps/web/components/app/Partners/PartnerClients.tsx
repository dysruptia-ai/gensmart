'use client';

import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { PARTNER_CLIENT_STATUSES, type PartnerClientStatus, type PartnerClientView, type PartnerClientsResponse } from '@gensmart/shared';
import { useTranslation } from '@/hooks/useTranslation';
import { AppButton, Notice } from '..';
import { useApiData } from '../useApiData';
import { planLabel } from '../Billing/billingFormat';
import { downloadCsv, filterQuery, formatPartnerUsd, pageCount } from './partnersFormat';
import table from './PartnerCommissions.module.css';
import styles from './PartnerPanel.module.css';

const TONE: Record<PartnerClientStatus, string> = {
  trial: styles.trial ?? '',
  month1: table.approved ?? '',
  active: table.paid ?? '',
  canceled: table.voided ?? '',
  flagged: styles.flagged ?? '',
};

/**
 * web-85: pestaña Clientes. Negocio, correo del dueño enmascarado POR LA API, plan, registro, estado,
 * facturas con comisión, comisión generada y la próxima estimada. Sin datos de uso ni teléfonos.
 */
export default function PartnerClients({ formatDate }: { formatDate: (iso: string) => string }) {
  const { t, language } = useTranslation();
  const [status, setStatus] = useState<PartnerClientStatus | ''>('');
  const [plan, setPlan] = useState('');
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const filters = { status, plan };
  const { data, error, reload } = useApiData<PartnerClientsResponse>(`/api/partners/me/clients${filterQuery({ ...filters, page })}`);
  const usd = (n: number) => formatPartnerUsd(n, language);
  const planName = (p: string | null) => (p ? planLabel(p) : t('partners.clients.none'));

  const statusText = (c: PartnerClientView) => {
    if (c.status === 'trial') {
      return c.trialDaysLeft ? t('partners.clients.trialLeft', { count: c.trialDaysLeft }) : t('partners.clients.trialEnded');
    }
    if (c.status === 'canceled' && c.cancelAt) return t('partners.clients.canceledOn', { date: formatDate(c.cancelAt) });
    return t(`partners.clients.statuses.${c.status}`);
  };

  const pages = data ? pageCount(data.total, data.pageSize) : 1;
  const filtered = !!(status || plan);

  return (
    <section className={styles.card} aria-labelledby="partners-clients-title">
      <h2 id="partners-clients-title" className={styles.title}>{t('partners.clients.title')}</h2>
      <p className={styles.lead}>{t('partners.clients.lead')}</p>

      <div className={styles.toolbar}>
        <div className={styles.filters} role="group" aria-label={t('partners.clients.filters')}>
          <label className={styles.field}>
            {t('partners.clients.status')}
            <select
              className={styles.select}
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as PartnerClientStatus | '');
                setPage(1);
              }}
            >
              <option value="">{t('partners.clients.all')}</option>
              {PARTNER_CLIENT_STATUSES.map((s) => (
                <option key={s} value={s}>{t(`partners.clients.statuses.${s}`)}</option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            {t('partners.clients.plan')}
            <select
              className={styles.select}
              value={plan}
              onChange={(e) => {
                setPlan(e.target.value);
                setPage(1);
              }}
            >
              <option value="">{t('partners.clients.allPlans')}</option>
              {(data?.plans ?? []).map((p) => (
                <option key={p} value={p}>{planName(p)}</option>
              ))}
            </select>
          </label>
        </div>
        <button
          type="button"
          className={styles.pill}
          disabled={exporting || !data || data.total === 0}
          onClick={() => {
            setExporting(true);
            void downloadCsv(`/api/partners/me/clients.csv${filterQuery(filters)}`, 'gensmart-partner-clients.csv').finally(() => setExporting(false));
          }}
        >
          <Download size={14} aria-hidden="true" />
          {t('partners.clients.exportCsv')}
        </button>
      </div>

      {error && !data && (
        <Notice kind="error" action={<AppButton size="sm" variant="secondary" onClick={reload}>{t('partners.clients.retry')}</AppButton>}>
          {t('partners.clients.loadError')}
        </Notice>
      )}
      {!data && !error && <div className={table.empty} aria-busy="true" />}

      {data && data.total === 0 && <p className={table.empty}>{t(filtered ? 'partners.clients.emptyFiltered' : 'partners.clients.empty')}</p>}

      {data && data.total > 0 && (
        <>
          <p className={styles.count}>{t('partners.clients.count', { count: data.total })}</p>
          <div className={table.scroll}>
            <table className={table.table}>
              <thead>
                <tr>
                  <th scope="col">{t('partners.clients.business')}</th>
                  <th scope="col">{t('partners.clients.planCol')}</th>
                  <th scope="col">{t('partners.clients.signedUp')}</th>
                  <th scope="col">{t('partners.clients.statusCol')}</th>
                  <th scope="col" className={table.num}>{t('partners.clients.invoices')}</th>
                  <th scope="col" className={table.num}>{t('partners.clients.earned')}</th>
                  <th scope="col">{t('partners.clients.next')}</th>
                </tr>
              </thead>
              <tbody>
                {data.clients.map((c) => (
                  <tr key={c.id}>
                    <td className={table.customer}>
                      {c.business}
                      <span className={styles.sub}>{c.ownerEmail}</span>
                    </td>
                    <td>
                      {planName(c.plan)}
                      {c.interval && <span className={styles.sub}>{t(`partners.clients.intervals.${c.interval}`)}</span>}
                    </td>
                    <td>{formatDate(c.signedUpAt)}</td>
                    <td className={table.status}>
                      <span className={`${table.badge} ${TONE[c.status]}`}>{statusText(c)}</span>
                      {c.status === 'flagged' && <span className={styles.sub}>{t('partners.clients.flaggedHint')}</span>}
                    </td>
                    <td className={table.num}>{t('partners.clients.invoicesValue', { count: c.commissionInvoices, max: c.commissionInvoicesMax })}</td>
                    <td className={table.num}>{usd(c.earnedUsd)}</td>
                    <td>
                      {c.next ? (
                        <>
                          {t('partners.clients.nextValue', { amount: usd(c.next.amountUsd), date: formatDate(c.next.date) })}
                          {c.next.includesBonus && <span className={styles.sub}>{t('partners.clients.nextBonus')}</span>}
                        </>
                      ) : (
                        t('partners.clients.none')
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pages > 1 && (
            <div className={styles.pager}>
              <button type="button" className={styles.pill} disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                {t('partners.clients.prev')}
              </button>
              <span>{t('partners.clients.page', { page, pages })}</span>
              <button type="button" className={styles.pill} disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
                {t('partners.clients.nextPage')}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
