'use client';

import React, { useState } from 'react';
import { Download, Printer } from 'lucide-react';
import {
  PARTNER_COMMISSION_STATUSES,
  type PartnerCommissionStatus,
  type PartnerMovementView,
  type PartnerMovementsResponse,
} from '@gensmart/shared';
import { useTranslation } from '@/hooks/useTranslation';
import { formatPercent } from '@/lib/formatters';
import { AppButton, Notice } from '..';
import { useApiData } from '../useApiData';
import { downloadCsv, filterQuery, formatPartnerUsd } from './partnersFormat';
import { PayoutRule } from './PartnerPayouts';
import table from './PartnerCommissions.module.css';
import styles from './PartnerPanel.module.css';

const TONE: Record<PartnerCommissionStatus, string> = {
  pending: table.pending ?? '',
  approved: table.approved ?? '',
  paid: table.paid ?? '',
  voided: table.voided ?? '',
};

interface PartnerMovementsProps {
  code: string;
  formatDate: (iso: string) => string;
  /** Un día AAAA-MM-DD sin zona. */
  formatDay: (day: string) => string;
}

/** "diciembre de 2026" / "December 2026" de un AAAA-MM. */
function monthLabel(ym: string, language: string): string {
  const [y, m] = ym.split('-').map(Number);
  return new Intl.DateTimeFormat(language === 'es' ? 'es' : 'en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, 15))
  );
}

/**
 * web-85: pestaña Comisiones. Tarjetas (listo para cobrar, pendiente con la próxima liberación, pagado y el
 * próximo día de pago), movimientos con filtros, CSV del servidor y PDF con la impresión del navegador (el
 * repo no tiene librería de PDF), e historial de pagos.
 */
export default function PartnerMovements({ code, formatDate, formatDay }: PartnerMovementsProps) {
  const { t, language } = useTranslation();
  const [month, setMonth] = useState('');
  const [status, setStatus] = useState<PartnerCommissionStatus | ''>('');
  const [exporting, setExporting] = useState(false);
  const filters = { month, status };
  const { data, error, reload } = useApiData<PartnerMovementsResponse>(`/api/partners/me/commissions${filterQuery(filters)}`);
  const usd = (n: number) => formatPartnerUsd(n, language);
  const lang = language === 'es' ? 'es' : 'en';

  const concept = (m: PartnerMovementView) => {
    const type = t(`partners.movements.types.${m.type}`);
    if (m.invoiceNumber === null) return m.type === 'adjustment' ? t('partners.movements.manual') : type;
    return `${type} · ${t('partners.movements.invoice', { n: m.invoiceNumber })}`;
  };

  if (!data) {
    return error ? (
      <Notice kind="error" action={<AppButton size="sm" variant="secondary" onClick={reload}>{t('partners.movements.retry')}</AppButton>}>
        {t('partners.movements.loadError')}
      </Notice>
    ) : (
      <div className={table.empty} aria-busy="true" />
    );
  }

  const s = data.summary;
  const filtered = !!(month || status);

  return (
    <div className={`${styles.stack} ${styles.printArea}`}>
      <h2 className={styles.printTitle}>{t('partners.movements.printTitle', { code })}</h2>
      <div className={styles.noPrint}>
        <PayoutRule />
      </div>
      <dl className={styles.cards}>
        <div className={styles.stat}>
          <dt>{t('partners.movements.ready')}</dt>
          <dd>
            <span className={styles.statValue}>{usd(s.readyUsd)}</span>
            <span className={styles.statHint}>{t('partners.movements.readyHint')}</span>
          </dd>
        </div>
        <div className={styles.stat}>
          <dt>{t('partners.movements.pending')}</dt>
          <dd>
            <span className={styles.statValue}>{usd(s.pendingUsd)}</span>
            <span className={styles.statHint}>
              {s.nextReleaseAt ? t('partners.movements.pendingHint', { date: formatDate(s.nextReleaseAt) }) : t('partners.movements.pendingNone')}
            </span>
          </dd>
        </div>
        <div className={styles.stat}>
          <dt>{t('partners.movements.paid')}</dt>
          <dd>
            <span className={styles.statValue}>{usd(s.paidUsd)}</span>
          </dd>
        </div>
        <div className={styles.stat}>
          <dt>{t('partners.movements.payday')}</dt>
          <dd>
            <span className={styles.statValue}>{formatDay(s.nextPayoutDay)}</span>
            <span className={styles.statHint}>{t('partners.movements.paydayHint')}</span>
          </dd>
        </div>
      </dl>

      <section className={styles.card} aria-labelledby="partners-movements-title">
        <h2 id="partners-movements-title" className={styles.title}>{t('partners.movements.title')}</h2>
        <div className={`${styles.toolbar} ${styles.noPrint}`}>
          <div className={styles.filters}>
            <label className={styles.field}>
              {t('partners.movements.month')}
              <select className={styles.select} value={month} onChange={(e) => setMonth(e.target.value)}>
                <option value="">{t('partners.movements.allMonths')}</option>
                {data.months.map((m) => (
                  <option key={m} value={m}>{monthLabel(m, language)}</option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              {t('partners.movements.status')}
              <select className={styles.select} value={status} onChange={(e) => setStatus(e.target.value as PartnerCommissionStatus | '')}>
                <option value="">{t('partners.movements.allStatuses')}</option>
                {PARTNER_COMMISSION_STATUSES.map((st) => (
                  <option key={st} value={st}>{t(`partners.movements.statuses.${st}`)}</option>
                ))}
              </select>
            </label>
          </div>
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.pill}
              disabled={exporting || data.movements.length === 0}
              onClick={() => {
                setExporting(true);
                void downloadCsv(`/api/partners/me/commissions.csv${filterQuery(filters)}`, 'gensmart-partner-commissions.csv').finally(() =>
                  setExporting(false)
                );
              }}
            >
              <Download size={14} aria-hidden="true" />
              {t('partners.movements.exportCsv')}
            </button>
            <button type="button" className={styles.pill} disabled={data.movements.length === 0} onClick={() => window.print()}>
              <Printer size={14} aria-hidden="true" />
              {t('partners.movements.exportPdf')}
            </button>
          </div>
        </div>

        {data.movements.length === 0 ? (
          <p className={table.empty}>{t(filtered ? 'partners.movements.emptyFiltered' : 'partners.movements.empty')}</p>
        ) : (
          <div className={table.scroll}>
            <table className={table.table}>
              <thead>
                <tr>
                  <th scope="col">{t('partners.movements.date')}</th>
                  <th scope="col">{t('partners.movements.customer')}</th>
                  <th scope="col">{t('partners.movements.type')}</th>
                  <th scope="col" className={table.num}>{t('partners.movements.base')}</th>
                  <th scope="col" className={table.num}>{t('partners.movements.rate')}</th>
                  <th scope="col" className={table.num}>{t('partners.movements.amount')}</th>
                  <th scope="col">{t('partners.movements.statusCol')}</th>
                  <th scope="col">{t('partners.movements.release')}</th>
                </tr>
              </thead>
              <tbody>
                {data.movements.map((m) => {
                  const voided = m.status === 'voided';
                  return (
                    <tr key={m.id}>
                      <td>{formatDate(m.createdAt)}</td>
                      <td className={table.customer}>{m.customer || t('partners.movements.none')}</td>
                      <td>
                        {concept(m)}
                        {m.note && <span className={styles.sub}>{m.note}</span>}
                      </td>
                      <td className={table.num}>{m.baseUsd === null ? t('partners.movements.none') : usd(m.baseUsd)}</td>
                      <td className={table.num}>{m.percent === null ? t('partners.movements.none') : formatPercent(m.percent, lang)}</td>
                      <td className={`${table.num} ${m.amountUsd < 0 ? table.negative : ''} ${voided ? styles.struck : ''}`}>{usd(m.amountUsd)}</td>
                      <td className={table.status}>
                        <span className={`${table.badge} ${TONE[m.status]}`}>{t(`partners.movements.statuses.${m.status}`)}</span>
                        {voided && m.voidReason && (
                          <span className={styles.sub}>{t(`partners.movements.voidReasons.${m.voidReason === 'refunded' ? 'refunded' : 'admin'}`)}</span>
                        )}
                      </td>
                      <td>{m.type === 'adjustment' || voided ? t('partners.movements.none') : formatDate(m.holdUntil)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={styles.card} aria-labelledby="partners-payouts-title">
        <h2 id="partners-payouts-title" className={styles.title}>{t('partners.payouts.title')}</h2>
        {data.payouts.length === 0 ? (
          <p className={table.empty}>{t('partners.payouts.empty')}</p>
        ) : (
          <div className={table.scroll}>
            <table className={table.table}>
              <thead>
                <tr>
                  <th scope="col">{t('partners.payouts.date')}</th>
                  <th scope="col" className={table.num}>{t('partners.payouts.amount')}</th>
                  <th scope="col">{t('partners.payouts.method')}</th>
                  <th scope="col">{t('partners.payouts.reference')}</th>
                  <th scope="col">{t('partners.payouts.status')}</th>
                </tr>
              </thead>
              <tbody>
                {data.payouts.map((p) => (
                  <tr key={p.id}>
                    <td>{formatDay(p.paidAt)}</td>
                    <td className={table.num}>{usd(p.amountUsd)}</td>
                    <td>{t(`partners.payouts.methods.${p.method}`)}</td>
                    <td className={table.customer}>{p.reference}</td>
                    <td>
                      <span className={`${table.badge} ${table.paid}`}>{t(`partners.payouts.statuses.${p.status}`)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
