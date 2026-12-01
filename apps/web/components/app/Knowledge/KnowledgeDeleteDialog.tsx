'use client';

import React from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import InboxDialog from '../Inbox/InboxDialog';
import type { KnowledgeSource } from './knowledgeFormat';

export interface KnowledgeDeleteDialogProps {
  source: KnowledgeSource;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Confirmación para borrar una fuente (Conocimiento y el editor). */
export default function KnowledgeDeleteDialog({ source, deleting, onCancel, onConfirm }: KnowledgeDeleteDialogProps) {
  const { t } = useTranslation();
  return (
    <InboxDialog
      title={t('knowledge.deleteDialog.title')}
      role="alertdialog"
      describedBy="knowledge-delete-text"
      onClose={() => !deleting && onCancel()}
      footer={
        <>
          <InboxButton onClick={onCancel} disabled={deleting} data-autofocus>
            {t('knowledge.deleteDialog.cancel')}
          </InboxButton>
          <InboxButton variant="danger" loading={deleting} onClick={onConfirm}>
            {t('knowledge.deleteDialog.confirm')}
          </InboxButton>
        </>
      }
    >
      <p id="knowledge-delete-text">{t('knowledge.deleteDialog.text', { name: source.name, agent: source.agentName })}</p>
    </InboxDialog>
  );
}
