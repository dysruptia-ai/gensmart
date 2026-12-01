'use client';

import React, { useId, useRef, useState } from 'react';
import { Globe } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import InboxDialog from '../Inbox/InboxDialog';
import InboxButton from '../Inbox/InboxButton';
import styles from './KnowledgeScreen.module.css';

export interface AddPageDialogProps {
  agentId: string;
  agentName: string;
  onClose: () => void;
  onAdded: () => void;
}

/** Agregar página (web-49): la URL va a POST /api/agents/:id/knowledge/web, con sus validaciones de hoy. */
export default function AddPageDialog({ agentId, agentName, onClose, onAdded }: AddPageDialogProps) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const value = url.trim();
    if (!/^https:\/\/\S+\.\S+/i.test(value)) {
      setError(t('knowledge.page.invalid'));
      inputRef.current?.focus();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api.post(`/api/agents/${agentId}/knowledge/web`, { url: value });
      onAdded();
    } catch (err) {
      const code = err instanceof ApiError ? err.code : undefined;
      setError(
        code === 'INVALID_URL'
          ? t('knowledge.page.notAllowed')
          : code === 'PLAN_LIMIT_REACHED'
            ? t('knowledge.limitReached')
            : t('knowledge.page.error')
      );
      inputRef.current?.focus();
    } finally {
      setSaving(false);
    }
  }

  return (
    <InboxDialog
      title={t('knowledge.page.title')}
      onClose={() => !saving && onClose()}
      initialFocusRef={inputRef}
      footer={
        <>
          <InboxButton onClick={onClose} disabled={saving}>
            {t('knowledge.page.cancel')}
          </InboxButton>
          <InboxButton variant="primary" type="submit" form="knowledge-add-page" loading={saving} icon={Globe}>
            {t('knowledge.page.submit')}
          </InboxButton>
        </>
      }
    >
      <form id="knowledge-add-page" className={styles.pageForm} onSubmit={(e) => void submit(e)} noValidate>
        <p className={styles.pageHint}>{t('knowledge.page.hint', { agent: agentName })}</p>
        <label className={styles.fieldLabel} htmlFor="knowledge-page-url">
          {t('knowledge.page.label')}
        </label>
        <input
          ref={inputRef}
          id="knowledge-page-url"
          className={styles.field}
          type="url"
          inputMode="url"
          autoComplete="url"
          placeholder="https://tu-sitio.com/pagina"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          aria-invalid={!!error || undefined}
          aria-describedby={error ? errorId : undefined}
        />
        {error && (
          <p id={errorId} className={styles.fieldError} role="alert">
            {error}
          </p>
        )}
      </form>
    </InboxDialog>
  );
}
