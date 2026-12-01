'use client';

import React, { useId } from 'react';
import { Sparkles } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import { relativeTime } from '../Inbox/inboxFormat';
import { formatInt, modelLabel } from './editorFormat';
import form from './editorForm.module.css';
import styles from './PromptTab.module.css';

export interface PromptTabProps {
  value: string;
  onChange: (value: string) => void;
  model: string;
  savedAt: string | null;
  /** null = publicado sin historial de versiones: no se dice ni "publicado" ni "sin publicar". */
  published: boolean | null;
  now: number;
  readOnly: boolean;
  onGenerate: () => void;
}

/** Pestaña Prompt (web-50, `Prompt.dc.html`): las instrucciones del agente. */
export default function PromptTab({ value, onChange, model, savedAt, published, now, readOnly, onGenerate }: PromptTabProps) {
  const { t, language } = useTranslation();
  const ids = useId();
  return (
    <div className={styles.wrap}>
      <div className={form.sectionHead}>
        <span className={form.sectionText}>
          <h2 className={form.sectionTitle} id={`${ids}-t`}>
            {t('agentEditor.prompt.title')}
          </h2>
          <p className={form.sectionDesc} id={`${ids}-d`}>
            {t('agentEditor.prompt.description')}
          </p>
        </span>
        {!readOnly && (
          <InboxButton icon={Sparkles} onClick={onGenerate}>
            {t('agentEditor.prompt.generate')}
          </InboxButton>
        )}
      </div>
      <textarea
        className={`${form.textarea} ${styles.textarea}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t('agentEditor.prompt.placeholder')}
        spellCheck={false}
        readOnly={readOnly}
        aria-labelledby={`${ids}-t`}
        aria-describedby={`${ids}-d ${ids}-m`}
      />
      <div className={styles.meta} id={`${ids}-m`}>
        <span>{t('agentEditor.prompt.characters', { count: value.length, formatted: formatInt(value.length, language) })}</span>
        <span>{t('agentEditor.prompt.model', { model: modelLabel(model) })}</span>
        <span className={styles.grow} />
        {savedAt && (
          <span>
            {t('agentEditor.prompt.saved', { when: relativeTime(savedAt, language, now) })}
            {published !== null && ` · ${published ? t('agentEditor.prompt.published') : t('agentEditor.prompt.unpublished')}`}
          </span>
        )}
      </div>
    </div>
  );
}
