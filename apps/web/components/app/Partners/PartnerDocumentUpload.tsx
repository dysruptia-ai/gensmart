'use client';

import React, { useId, useRef, useState } from 'react';
import { FileUp, Upload } from 'lucide-react';
import { PARTNER_DOCUMENT_MAX_BYTES, type PartnerDocumentKind } from '@gensmart/shared';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import { AppButton } from '..';
import panel from './PartnerPanel.module.css';
import styles from './PartnerPayouts.module.css';

interface PartnerDocumentUploadProps {
  kind: PartnerDocumentKind;
  /** Campos extra del formulario (las respuestas del asistente para el formulario fiscal). */
  fields?: Record<string, string>;
  label: string;
  onUploaded: () => void;
}

/** ¿Empieza como un PDF? Solo para avisar antes de subir: la API vuelve a revisar los bytes. */
async function looksLikePdf(file: File): Promise<boolean> {
  const head = await file.slice(0, 5).arrayBuffer();
  return new TextDecoder('latin1').decode(head) === '%PDF-';
}

/** web-86: elegir un PDF (máx. 5 MB) y subirlo. El archivo va a la API, que lo guarda en S3 privado. */
export default function PartnerDocumentUpload({ kind, fields, label, onUploaded }: PartnerDocumentUploadProps) {
  const { t } = useTranslation();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const chosen = e.target.files?.[0] ?? null;
    setError('');
    setFile(null);
    if (!chosen) return;
    if (chosen.size > PARTNER_DOCUMENT_MAX_BYTES) {
      setError(t('partners.payout.docs.errors.FILE_TOO_LARGE'));
      e.target.value = '';
      return;
    }
    if (!(await looksLikePdf(chosen))) {
      setError(t('partners.payout.docs.errors.INVALID_PDF'));
      e.target.value = '';
      return;
    }
    setFile(chosen);
  }

  async function upload() {
    if (!file) return;
    setBusy(true);
    setError('');
    const form = new FormData();
    for (const [k, v] of Object.entries(fields ?? {})) form.append(k, v);
    form.append('file', file);
    try {
      await api.upload(`/api/partners/me/documents/${kind}`, form);
      setFile(null);
      if (inputRef.current) inputRef.current.value = '';
      onUploaded();
    } catch (err) {
      const code = err instanceof ApiError ? (err.status === 429 ? 'RATE_LIMIT_EXCEEDED' : err.code) : undefined;
      const known = ['FILE_TOO_LARGE', 'INVALID_PDF', 'PARTNER_DOCS_UNAVAILABLE', 'RATE_LIMIT_EXCEEDED'];
      setError(t(`partners.payout.docs.errors.${code && known.includes(code) ? code : 'generic'}`));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={panel.form}>
      <div className={styles.fileRow}>
        <input
          ref={inputRef}
          id={inputId}
          className={styles.fileInput}
          type="file"
          accept="application/pdf,.pdf"
          onChange={(e) => void pick(e)}
          aria-describedby={`${inputId}-hint`}
        />
        <label htmlFor={inputId} className={panel.pill}>
          <FileUp size={14} aria-hidden="true" />
          {label}
        </label>
        {file && <span className={styles.fileName}>{file.name}</span>}
      </div>
      <p id={`${inputId}-hint`} className={styles.small}>{t('partners.payout.docs.fileHint')}</p>
      {error && <p className={panel.error} role="alert">{error}</p>}
      {file && (
        <div className={panel.actions}>
          <AppButton type="button" size="sm" fullWidth={false} loading={busy} onClick={() => void upload()}>
            <Upload size={14} aria-hidden="true" />
            {busy ? t('partners.payout.docs.uploading') : t('partners.payout.docs.upload')}
          </AppButton>
        </div>
      )}
    </div>
  );
}
