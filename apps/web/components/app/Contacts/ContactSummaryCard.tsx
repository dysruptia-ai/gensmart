'use client';

import { knownService } from '@gensmart/shared';
import React, { useState } from 'react';
import { RefreshCw, Sparkles } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import styles from './DetailCard.module.css';

export interface ContactSummaryCardProps {
  summary: string | null;
  service: string | null;
  onReanalyze: () => Promise<boolean>;
}

/** Resumen de IA con el servicio detectado y "Volver a analizar" (`POST /analyze`, como producción). */
export default function ContactSummaryCard({ summary, service: rawService, onReanalyze }: ContactSummaryCardProps) {
  // web-76: 'unknown' no se muestra
  const service = knownService(rawService);
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [queued, setQueued] = useState(false);
  return (
    <section className={styles.card} aria-labelledby="contact-summary-title">
      <div className={styles.head}>
        <span className={styles.headIcon} aria-hidden="true">
          <Sparkles size={16} />
        </span>
        <h2 id="contact-summary-title" className={styles.title}>
          {t('contactDetail.summary.title')}
        </h2>
        <InboxButton
          icon={RefreshCw}
          loading={busy}
          onClick={async () => {
            setBusy(true);
            setQueued(false);
            try {
              setQueued(await onReanalyze());
            } finally {
              setBusy(false);
            }
          }}
        >
          {queued ? t('contactDetail.summary.queued') : t('contactDetail.summary.reanalyze')}
        </InboxButton>
      </div>
      {summary ? <p className={styles.text}>{summary}</p> : <p className={styles.muted}>{t('contactDetail.summary.none')}</p>}
      {service && (
        <div className={styles.kv}>
          <span>{t('contactDetail.summary.service')}</span>
          <b>{service}</b>
        </div>
      )}
    </section>
  );
}
