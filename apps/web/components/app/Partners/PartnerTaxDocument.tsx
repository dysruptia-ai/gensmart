'use client';

import React, { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import {
  IRS_FORM_LINKS,
  partnerTaxFormFor,
  type PartnerDocumentStatus,
  type PartnerDocumentView,
  type PartnerEntityType,
} from '@gensmart/shared';
import { useTranslation } from '@/hooks/useTranslation';
import { Notice } from '..';
import PartnerDocumentUpload from './PartnerDocumentUpload';
import { formatFileSize } from './payoutFormat';
import panel from './PartnerPanel.module.css';
import styles from './PartnerPayouts.module.css';

interface PartnerTaxDocumentProps {
  status: PartnerDocumentStatus;
  document: PartnerDocumentView | null;
  available: boolean;
  formatDate: (iso: string) => string;
  onChanged: () => void;
}

export function DocumentBadge({ status }: { status: PartnerDocumentStatus }) {
  const { t } = useTranslation();
  return <span className={`${styles.badge} ${styles[status] ?? ''}`}>{t(`partners.payout.docs.statuses.${status}`)}</span>;
}

/**
 * web-86: formulario fiscal del IRS. Asistente de dos preguntas → W-9, W-8BEN o W-8BEN-E, con el enlace al
 * formulario oficial y la nota de que no es asesoría fiscal; después, subir el PDF firmado.
 */
export default function PartnerTaxDocument({ status, document, available, formatDate, onChanged }: PartnerTaxDocumentProps) {
  const { t, language } = useTranslation();
  const [entity, setEntity] = useState<PartnerEntityType | null>(document?.entityType ?? null);
  const [usPerson, setUsPerson] = useState<boolean | null>(document?.usPerson ?? null);
  const [replacing, setReplacing] = useState(false);
  const form = entity && usPerson !== null ? partnerTaxFormFor(entity, usPerson) : null;
  const showWizard = !document || status === 'rejected' || replacing;

  return (
    <section className={panel.card} aria-labelledby="partners-tax-title">
      <div className={styles.headRow}>
        <h2 id="partners-tax-title" className={panel.title}>{t('partners.payout.tax.title')}</h2>
        <DocumentBadge status={status} />
      </div>
      <p className={panel.lead}>{t('partners.payout.tax.lead')}</p>

      {!available && <Notice kind="warning">{t('partners.payout.unavailable')}</Notice>}

      {document && (
        <dl className={styles.facts}>
          <dt>{t('partners.payout.tax.form')}</dt>
          <dd>{document.formType}</dd>
          <dt>{t('partners.payout.docs.uploadedAt')}</dt>
          <dd>{formatDate(document.uploadedAt)} · {formatFileSize(document.sizeBytes, language)}</dd>
        </dl>
      )}
      {status === 'in_review' && <Notice kind="info">{t('partners.payout.tax.inReview')}</Notice>}
      {status === 'approved' && <Notice kind="success">{t('partners.payout.tax.approved')}</Notice>}
      {status === 'rejected' && (
        <Notice kind="warning">
          <strong>{t('partners.payout.tax.rejected')}</strong>{' '}
          {document?.rejectionReason ? t('partners.payout.tax.reason', { reason: document.rejectionReason }) : null}
        </Notice>
      )}

      {available && document && !showWizard && (
        <div className={panel.actions}>
          <button type="button" className={panel.pill} onClick={() => setReplacing(true)}>{t('partners.payout.tax.replace')}</button>
        </div>
      )}

      {available && showWizard && (
        <>
          <fieldset className={styles.question}>
            <legend>{t('partners.payout.tax.q1')}</legend>
            <div className={styles.options}>
              {(['person', 'company'] as const).map((v) => (
                <label key={v} className={styles.option}>
                  <input type="radio" name="tax-entity" value={v} checked={entity === v} onChange={() => setEntity(v)} />
                  {t(`partners.payout.tax.entity.${v}`)}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className={styles.question}>
            <legend>{entity === 'company' ? t('partners.payout.tax.q2Company') : t('partners.payout.tax.q2Person')}</legend>
            <div className={styles.options}>
              {([true, false] as const).map((v) => (
                <label key={String(v)} className={styles.option}>
                  <input type="radio" name="tax-us" value={String(v)} checked={usPerson === v} onChange={() => setUsPerson(v)} />
                  {t(v ? 'partners.payout.tax.yes' : 'partners.payout.tax.no')}
                </label>
              ))}
            </div>
          </fieldset>

          {form && (
            <div className={styles.result} aria-live="polite">
              <p className={styles.resultTitle}>{t('partners.payout.tax.yourForm', { form })}</p>
              <p className={panel.lead}>{t(`partners.payout.tax.explain.${form}`)}</p>
              <div className={styles.links}>
                <a className={panel.pill} href={IRS_FORM_LINKS[form].pdf} target="_blank" rel="noopener noreferrer">
                  <ExternalLink size={14} aria-hidden="true" />
                  {t('partners.payout.tax.download', { form })}
                </a>
                <a className={panel.pill} href={IRS_FORM_LINKS[form].about} target="_blank" rel="noopener noreferrer">
                  <ExternalLink size={14} aria-hidden="true" />
                  {t('partners.payout.tax.instructions')}
                </a>
              </div>
              <p className={styles.small}>{t('partners.payout.tax.disclaimer')}</p>
              <PartnerDocumentUpload
                kind="tax_form"
                fields={{ entityType: entity ?? 'person', usPerson: String(usPerson), formType: form }}
                label={t('partners.payout.tax.choose', { form })}
                onUploaded={() => {
                  setReplacing(false);
                  onChanged();
                }}
              />
            </div>
          )}
          {replacing && (
            <div className={panel.actions}>
              <button type="button" className={panel.pill} onClick={() => setReplacing(false)}>{t('partners.payout.cancel')}</button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
