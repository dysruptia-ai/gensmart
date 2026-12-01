'use client';

import React, { useId, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from './InboxButton';
import InboxDialog from './InboxDialog';
import { templateLabel, type InboxTemplate } from './whatsappTemplates';
import styles from './WhatsAppTemplates.module.css';

export interface TemplateDeleteDialogProps {
  template: InboxTemplate;
  onClose: () => void;
  onDeleted: (template: InboxTemplate) => void;
}

/** "¿Borrar «…»?" (web-48c): igual desde la lista o desde el detalle. Solo owner y admin. */
export default function TemplateDeleteDialog({ template: tpl, onClose, onDeleted }: TemplateDeleteDialogProps) {
  const { t } = useTranslation();
  const textId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const label = templateLabel(tpl);

  async function remove() {
    setBusy(true);
    setProblem(null);
    try {
      await api.delete(`/api/whatsapp/templates/${tpl.id}`);
      onDeleted(tpl);
    } catch (err) {
      setProblem(
        err instanceof ApiError && err.code === 'META_REJECTED'
          ? t('inbox.waTemplates.deleteDialog.error', { message: err.message })
          : t('inbox.waTemplates.deleteDialog.errorGeneric'),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <InboxDialog
      title={t('inbox.waTemplates.deleteDialog.title', { name: label })}
      role="alertdialog"
      describedBy={textId}
      onClose={onClose}
      initialFocusRef={cancelRef}
      footer={
        <>
          <InboxButton ref={cancelRef} onClick={onClose}>
            {t('inbox.waTemplates.deleteDialog.cancel')}
          </InboxButton>
          <InboxButton variant="danger" icon={Trash2} onClick={() => void remove()} loading={busy}>
            {t('inbox.waTemplates.deleteDialog.confirm')}
          </InboxButton>
        </>
      }
    >
      <div id={textId} className={styles.deleteText}>
        <p>{t('inbox.waTemplates.deleteDialog.text1')}</p>
        <p>{t('inbox.waTemplates.deleteDialog.text2')}</p>
      </div>
      {problem && (
        <p className={styles.error} role="alert">
          {problem}
        </p>
      )}
    </InboxDialog>
  );
}
