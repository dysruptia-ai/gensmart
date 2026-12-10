'use client';

import React, { useId } from 'react';
import { GraduationCap, Sparkles, Wand2 } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import { relativeTime } from '../Inbox/inboxFormat';
import { formatInt, modelLabel } from './editorFormat';
import { editSegment, hasMarkers, showTextSegment, splitPrompt } from './promptSegments';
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
      {hasMarkers(value) ? (
        <SegmentedPrompt value={value} onChange={onChange} readOnly={readOnly} labelledBy={`${ids}-t`} describedBy={`${ids}-d ${ids}-m`} />
      ) : (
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
      )}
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

interface SegmentedPromptProps {
  value: string;
  onChange: (value: string) => void;
  readOnly: boolean;
  labelledBy: string;
  describedBy: string;
}

/**
 * web-76: el prompt con secciones del asistente o de Entrenamiento. Las marcas técnicas no se ven ni se
 * editan: cada sección lleva una etiqueta y su texto va en su propio cuadro. Al escribir se vuelve a unir
 * el prompt completo, con las marcas intactas.
 */
function SegmentedPrompt({ value, onChange, readOnly, labelledBy, describedBy }: SegmentedPromptProps) {
  const { t } = useTranslation();
  const segments = splitPrompt(value);
  return (
    <div className={styles.segments} role="group" aria-labelledby={labelledBy} aria-describedby={describedBy}>
      {segments.map((seg, i) => {
        if (seg.kind === 'marker') {
          if (seg.edge === 'close') return <hr key={i} className={styles.sectionEnd} />;
          const Icon = seg.section === 'wizard' ? Wand2 : GraduationCap;
          return (
            <span key={i} className={styles.sectionLabel}>
              <Icon size={14} aria-hidden="true" />
              {t(`agentEditor.prompt.section.${seg.section}`)}
            </span>
          );
        }
        if (!showTextSegment(segments, i)) return null;
        const lines = seg.text.split('\n').length;
        return (
          <textarea
            key={i}
            className={`${form.textarea} ${styles.segment}`}
            value={seg.text}
            rows={Math.max(3, Math.min(lines + 1, 24))}
            onChange={(e) => onChange(editSegment(segments, i, e.target.value))}
            spellCheck={false}
            readOnly={readOnly}
            aria-label={seg.section ? t(`agentEditor.prompt.section.${seg.section}`) : t('agentEditor.prompt.title')}
          />
        );
      })}
    </div>
  );
}
