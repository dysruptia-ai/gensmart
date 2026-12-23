'use client';

import React from 'react';
import { ArrowLeft, XCircle } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import InboxDialog from '../Inbox/InboxDialog';
import f from '../AgentEditor/editorForm.module.css';
import styles from './AppointmentDialog.module.css';

export interface CancelAppointmentDialogProps {
  /** Para quién es la cita; null si no se sabe. */
  name: string | null;
  /** Al cancelarla se le escribirá al cliente con otros horarios. */
  willOffer: boolean;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onBack: () => void;
}

/** web-105: confirmar antes de cancelar una cita, y si se le va a escribir al cliente. */
export default function CancelAppointmentDialog({ name, willOffer, busy, error, onConfirm, onBack }: CancelAppointmentDialogProps) {
  const { t } = useTranslation();
  const ta = (key: string, values?: Record<string, string | number>) => t(`agenda.appointment.${key}`, values);

  return (
    <InboxDialog
      title={name ? ta('confirmCancel', { name }) : ta('confirmCancelNoName')}
      onClose={onBack}
      footer={
        <div className={styles.footer}>
          <span className={styles.spacer} />
          <InboxButton icon={ArrowLeft} disabled={busy} onClick={onBack}>
            {ta('back')}
          </InboxButton>
          <InboxButton variant="danger" icon={XCircle} loading={busy} disabled={busy} onClick={onConfirm}>
            {ta('cancel')}
          </InboxButton>
        </div>
      }
    >
      <div className={f.stack}>
        {error && (
          <p className={f.error} role="alert">
            {error}
          </p>
        )}
        {willOffer && <p className={f.note}>{ta('confirmCancelOffer')}</p>}
      </div>
    </InboxDialog>
  );
}
