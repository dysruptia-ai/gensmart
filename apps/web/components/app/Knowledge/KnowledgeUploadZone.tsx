'use client';

import React, { useRef, useState } from 'react';
import Link from 'next/link';
import { UploadCloud } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { UPLOAD_ACCEPT } from './knowledgeFormat';
import styles from './KnowledgeScreen.module.css';

export interface KnowledgeUploadZoneProps {
  disabled: boolean;
  uploading: boolean;
  /** Por qué no se puede subir (o null: se muestran los formatos). */
  reason: string | null;
  /** Al límite del plan: el enlace a mejorar el plan. */
  showUpgrade: boolean;
  showCreateAgent?: boolean;
  onFiles: (files: File[]) => void;
  /** La columna de la derecha (agente, contador, Agregar página). */
  side: React.ReactNode;
}

/** Zona para arrastrar o elegir archivos (varios a la vez), compartida por Conocimiento y el editor (web-51c). */
export default function KnowledgeUploadZone({ disabled, uploading, reason, showUpgrade, showCreateAgent, onFiles, side }: KnowledgeUploadZoneProps) {
  const { t } = useTranslation();
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <section className={styles.uploadRow} aria-label={t('knowledge.upload.region')}>
      <div
        className={`${styles.drop} ${dragOver ? styles.dropOver : ''} ${disabled && !uploading ? styles.dropOff : ''}`}
        onDragOver={(e) => {
          if (disabled) return;
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (!disabled) onFiles(Array.from(e.dataTransfer.files));
        }}
      >
        <span className={styles.dropIcon} aria-hidden="true">
          <UploadCloud size={20} />
        </span>
        <span className={styles.dropText}>
          <b>
            {t('knowledge.upload.drag')}{' '}
            <button
              type="button"
              className={styles.inlineButton}
              disabled={disabled}
              aria-busy={uploading || undefined}
              onClick={() => fileRef.current?.click()}
            >
              {uploading ? t('knowledge.upload.uploading') : t('knowledge.upload.choose')}
            </button>
          </b>
          <span>{reason ?? t('knowledge.upload.formats')}</span>
          {showUpgrade && (
            <Link className={styles.link} href="/dashboard/billing">
              {t('knowledge.upgrade')}
            </Link>
          )}
          {showCreateAgent && (
            <Link className={styles.link} href="/dashboard/agents/new">
              {t('knowledge.createAgent')}
            </Link>
          )}
        </span>
        <input
          ref={fileRef}
          type="file"
          multiple
          accept={UPLOAD_ACCEPT}
          className={styles.srOnly}
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            // Copiar antes de limpiar el input (limpiarlo vacía su FileList)
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            onFiles(files);
          }}
        />
      </div>
      <div className={styles.side}>{side}</div>
    </section>
  );
}
