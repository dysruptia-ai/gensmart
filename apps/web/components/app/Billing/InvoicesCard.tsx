'use client';

import React from 'react';
import { Download, ExternalLink } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { formatInvoiceAmount, invoiceShownAmount, invoiceStatus } from './billingFormat';
import type { Invoice } from './types';
import styles from './InvoicesCard.module.css';

interface Props {
  invoices: Invoice[];
  loading: boolean;
  /** Solo owner y admin: la API responde 403 a los miembros. */
  canSee: boolean;
  timeZone: string | undefined;
}

const TONE: Record<string, string | undefined> = {
  paid: styles.ok,
  open: styles.warn,
  void: styles.bad,
  uncollectible: styles.bad,
};

/** Facturas (web-57): las últimas 20 de Stripe, con estado traducido y montos en el idioma del usuario. */
export default function InvoicesCard({ invoices, loading, canSee, timeZone }: Props) {
  const { t, language } = useTranslation();
  const dateFmt = new Intl.DateTimeFormat(language === 'es' ? 'es-CO' : 'en-US', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(timeZone ? { timeZone } : {}),
  });

  let body: React.ReactNode;
  if (!canSee) body = <p className={styles.empty}>{t('billing.invoices.membersHidden')}</p>;
  else if (loading) body = <p className={styles.empty}>{t('billing.invoices.loading')}</p>;
  else if (invoices.length === 0) body = <p className={styles.empty}>{t('billing.invoices.noneYet')}</p>;
  else
    body = (
      <div className={styles.scroll}>
        <table className={styles.table}>
          <caption className={styles.srOnly}>{t('billing.invoices.title')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('billing.invoices.date')}</th>
              <th scope="col">{t('billing.invoices.invoice')}</th>
              <th scope="col" className={styles.num}>
                {t('billing.invoices.amount')}
              </th>
              <th scope="col">{t('billing.invoices.status')}</th>
              <th scope="col">
                <span className={styles.srOnly}>{t('billing.invoices.download')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {invoices.map((inv) => {
              const status = invoiceStatus(inv.status);
              return (
                <tr key={inv.id}>
                  <td>{dateFmt.format(new Date(inv.created * 1000))}</td>
                  <td className={styles.muted}>{inv.number ?? '—'}</td>
                  <td className={styles.num}>{formatInvoiceAmount(invoiceShownAmount(inv), inv.currency, language)}</td>
                  <td>
                    <span className={`${styles.badge} ${TONE[status] ?? styles.neutral}`}>{t(`billing.invoices.statuses.${status}`)}</span>
                  </td>
                  <td>
                    {inv.pdfUrl ? (
                      <a href={inv.pdfUrl} target="_blank" rel="noopener noreferrer" className={styles.link}>
                        <Download size={13} aria-hidden="true" />
                        {t('billing.invoices.pdf')}
                      </a>
                    ) : inv.hostedUrl ? (
                      <a href={inv.hostedUrl} target="_blank" rel="noopener noreferrer" className={styles.link}>
                        <ExternalLink size={13} aria-hidden="true" />
                        {t('billing.invoices.view')}
                      </a>
                    ) : (
                      <span className={styles.muted}>—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );

  return (
    <section className={styles.card} aria-labelledby="billing-invoices-title" aria-busy={(canSee && loading) || undefined}>
      <h2 id="billing-invoices-title" className={styles.title}>
        {t('billing.invoices.title')}
      </h2>
      {body}
    </section>
  );
}
