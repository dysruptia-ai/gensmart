'use client';

import React from 'react';
import type { PartnerPayoutSetupResponse } from '@gensmart/shared';
import { useTranslation } from '@/hooks/useTranslation';
import { AppButton, Notice } from '..';
import PartnerTaxDocument, { DocumentBadge } from './PartnerTaxDocument';
import PartnerDocumentUpload from './PartnerDocumentUpload';
import PartnerPayoutMethodForm from './PartnerPayoutMethodForm';
import { formatFileSize } from './payoutFormat';
import panel from './PartnerPanel.module.css';
import styles from './PartnerPayouts.module.css';

interface PartnerPayoutsProps {
  setup: PartnerPayoutSetupResponse | null;
  error: boolean;
  reload: () => void;
  formatDate: (iso: string) => string;
}

/** web-86: la regla que se repite en Pagos y en Comisiones. */
export function PayoutRule() {
  const { t } = useTranslation();
  return <Notice kind="info">{t('partners.payout.rule')}</Notice>;
}

/**
 * web-86: pestaña Pagos. Documento fiscal (asistente + PDF), cuenta de cobro opcional, método de pago
 * cifrado e historial de cambios (enmascarado).
 */
export default function PartnerPayouts({ setup, error, reload, formatDate }: PartnerPayoutsProps) {
  const { t, language } = useTranslation();

  if (!setup) {
    return error ? (
      <Notice kind="error" action={<AppButton size="sm" variant="secondary" onClick={reload}>{t('partners.retry')}</AppButton>}>
        {t('partners.payout.loadError')}
      </Notice>
    ) : (
      <div className={panel.card} aria-busy="true" />
    );
  }

  const invoice = setup.invoiceDocument;

  return (
    <div className={panel.stack}>
      <PayoutRule />
      {setup.blockers.length > 0 && (
        <Notice kind="warning">
          <strong>{t('partners.payout.missingTitle')}</strong>
          <ul className={styles.blockers}>
            {setup.blockers.map((b) => (
              <li key={b}>{t(`partners.payout.blockers.${b}`)}</li>
            ))}
          </ul>
        </Notice>
      )}
      <div className={styles.layout}>
        <div className={styles.col}>
          <PartnerTaxDocument
            status={setup.taxStatus}
            document={setup.taxDocument}
            available={setup.available.documents}
            formatDate={formatDate}
            onChanged={reload}
          />
          <section className={panel.card} aria-labelledby="partners-invoice-title">
            <div className={styles.headRow}>
              <h2 id="partners-invoice-title" className={panel.title}>{t('partners.payout.invoice.title')}</h2>
              <span className={panel.soonBadge}>{t('partners.payout.invoice.optional')}</span>
            </div>
            <p className={panel.lead}>{t('partners.payout.invoice.lead')}</p>
            <p className={styles.small}>{t('partners.payout.invoice.withholding')}</p>
            {invoice && (
              <>
                <dl className={styles.facts}>
                  <dt>{t('partners.payout.docs.status')}</dt>
                  <dd><DocumentBadge status={invoice.status} /></dd>
                  <dt>{t('partners.payout.docs.uploadedAt')}</dt>
                  <dd>{formatDate(invoice.uploadedAt)} · {formatFileSize(invoice.sizeBytes, language)}</dd>
                </dl>
                {invoice.status === 'rejected' && invoice.rejectionReason && (
                  <Notice kind="warning">{t('partners.payout.tax.reason', { reason: invoice.rejectionReason })}</Notice>
                )}
              </>
            )}
            {setup.available.documents ? (
              <PartnerDocumentUpload kind="invoice" label={t(invoice ? 'partners.payout.invoice.replace' : 'partners.payout.invoice.choose')} onUploaded={reload} />
            ) : (
              <Notice kind="warning">{t('partners.payout.unavailable')}</Notice>
            )}
          </section>
        </div>
        <div className={styles.col}>
          <PartnerPayoutMethodForm method={setup.method} available={setup.available.method} formatDate={formatDate} onSaved={reload} />
          {setup.history.length > 1 && (
            <section className={panel.card} aria-labelledby="partners-method-history">
              <h2 id="partners-method-history" className={panel.title}>{t('partners.payout.history.title')}</h2>
              <ul className={styles.history}>
                {setup.history.map((h) => (
                  <li key={h.createdAt} className={styles.historyItem}>
                    <span>
                      {t(`partners.payout.method.methods.${h.method}`)} · <span className={styles.masked}>{h.masked}</span>
                    </span>
                    <span className={styles.historyMeta}>
                      {h.replacedAt
                        ? t('partners.payout.history.range', { from: formatDate(h.createdAt), to: formatDate(h.replacedAt) })
                        : t('partners.payout.history.current', { from: formatDate(h.createdAt) })}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
