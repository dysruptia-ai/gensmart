'use client';

import React, { useState } from 'react';
import { Eraser } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import { useNow } from '../Inbox/useInboxEnv';
import { AppButton, Notice } from '..';
import InboxDialog from '../Inbox/InboxDialog';
import { demoResetAvailableAt } from './partnersFormat';
import styles from './PartnerDemoCard.module.css';

interface DemoResetButtonProps {
  agentId: string;
  agentName: string;
  /** Última vez que se limpiaron los datos (ISO), para el "una vez al día". */
  resetAt: string | null;
  formatDate: (iso: string) => string;
  onDone: () => void;
  disabled?: boolean;
}

/**
 * web-65: "Limpiar datos de la demo" con su confirmación (nunca `confirm()`). Lo usan Socios y el editor
 * del agente de demo. Una vez al día: si ya se limpió, el botón se ve deshabilitado con la fecha.
 */
export default function DemoResetButton({ agentId, agentName, resetAt, formatDate, onDone, disabled = false }: DemoResetButtonProps) {
  const now = useNow(60000);
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const nextAt = demoResetAvailableAt(resetAt, now);

  async function reset() {
    setBusy(true);
    setError('');
    try {
      await api.post(`/api/partners/demo/${encodeURIComponent(agentId)}/reset`, {});
      setOpen(false);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'DEMO_RESET_TOO_SOON' ? t('partners.demo.resetTooSoon') : t('partners.demo.resetError'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <AppButton
        type="button"
        size="sm"
        variant="secondary"
        fullWidth={false}
        disabled={disabled || !!nextAt}
        title={nextAt ? t('partners.demo.resetNext', { date: formatDate(nextAt) }) : undefined}
        onClick={() => {
          setError('');
          setOpen(true);
        }}
      >
        <Eraser size={15} aria-hidden="true" />
        {t('partners.demo.reset')}
      </AppButton>
      {open && (
        <InboxDialog
          title={t('partners.demo.confirmTitle')}
          role="alertdialog"
          describedBy={`demo-reset-${agentId}`}
          onClose={() => setOpen(false)}
          footer={
            <>
              <AppButton type="button" variant="secondary" size="sm" fullWidth={false} onClick={() => setOpen(false)} disabled={busy}>
                {t('partners.demo.cancel')}
              </AppButton>
              <AppButton type="button" size="sm" fullWidth={false} loading={busy} disabled={busy} onClick={() => void reset()}>
                {t('partners.demo.confirm')}
              </AppButton>
            </>
          }
        >
          <p id={`demo-reset-${agentId}`} className={styles.dialogText}>{t('partners.demo.confirmText', { name: agentName })}</p>
          {error && <Notice kind="error">{error}</Notice>}
        </InboxDialog>
      )}
    </>
  );
}
