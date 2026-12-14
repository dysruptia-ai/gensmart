'use client';

import React, { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import Notice from '../Notice/Notice';
import AddPageDialog from '../Knowledge/AddPageDialog';
import KnowledgeManager from '../AgentEditor/tools/KnowledgeManager';
import KnowledgeTable from '../Knowledge/KnowledgeTable';
import { useNow } from '../Inbox/useInboxEnv';
import { useOrgInfo } from '../useOrgInfo';
import type { KnowledgeSource } from '../Knowledge/knowledgeFormat';
import type { PlanKey } from '../AgentEditor/editorFormat';
import type { FaqPair } from './wizardPrompt';
import f from '../AgentEditor/editorForm.module.css';
import s from './AgentWizard.module.css';

export interface KnowledgeStepProps {
  agentId: string;
  agentName: string;
  plan: PlanKey;
  readOnly: boolean;
  notify: (text: string) => void;
  /** null = todavía no se sabe. */
  sourcesCount: number | null;
  /** web-85: las fuentes cargadas (nombre o URL, tipo y estado), no solo cuántas. */
  sources: KnowledgeSource[] | null;
  onSourcesChanged: () => void;
  faq: FaqPair[];
  onFaqChange: (pairs: FaqPair[]) => void;
  /** Índices de pares incompletos (al intentar continuar). */
  faqInvalid: number[];
  faqLoadFailed: boolean;
}

type Panel = 'document' | 'faq' | null;

/** Paso 3: sitio web, documentos (el gestor de web-51c) y preguntas frecuentes (un .md al continuar). Todo opcional. */
export default function KnowledgeStep({
  agentId,
  agentName,
  plan,
  readOnly,
  notify,
  sourcesCount,
  sources,
  onSourcesChanged,
  faq,
  onFaqChange,
  faqInvalid,
  faqLoadFailed,
}: KnowledgeStepProps) {
  const { t } = useTranslation();
  const tk = (k: string, v?: Record<string, string | number>) => t(`agentWizard.knowledge.${k}`, v);
  const [panel, setPanel] = useState<Panel>(faq.length > 0 ? 'faq' : null);
  const [pageOpen, setPageOpen] = useState(false);
  const org = useOrgInfo();
  const now = useNow(60000);

  const toggle = (p: Exclude<Panel, null>) => {
    setPanel((cur) => (cur === p ? null : p));
    if (p === 'faq' && faq.length === 0) onFaqChange([{ question: '', answer: '' }]);
  };
  const setPair = (i: number, patch: Partial<FaqPair>) => onFaqChange(faq.map((p, j) => (j === i ? { ...p, ...patch } : p)));

  return (
    <>
      <div className={s.know}>
        <button type="button" className={s.kOpt} disabled={readOnly} onClick={() => setPageOpen(true)}>
          <b>{tk('website')}</b>
          <span>{tk('websiteDesc')}</span>
          <em>+ {tk('add')}</em>
        </button>
        <button type="button" className={s.kOpt} aria-expanded={panel === 'document'} aria-controls="wz-k-document" onClick={() => toggle('document')}>
          <b>{tk('document')}</b>
          <span>{tk('documentDesc')}</span>
          <em>+ {tk('add')}</em>
        </button>
        <button type="button" className={s.kOpt} aria-expanded={panel === 'faq'} aria-controls="wz-k-faq" onClick={() => toggle('faq')}>
          <b>{tk('faq')}</b>
          <span>{tk('faqDesc')}</span>
          <em>+ {tk('add')}</em>
        </button>
      </div>

      {panel === 'document' && (
        <div id="wz-k-document" className={s.panel}>
          <KnowledgeManager
            agentId={agentId}
            agentName={agentName}
            plan={plan}
            readOnly={readOnly}
            notify={(text) => {
              notify(text);
              onSourcesChanged();
            }}
          />
        </div>
      )}

      {panel === 'faq' && (
        <div id="wz-k-faq" className={s.panel}>
          {faqLoadFailed && <Notice kind="warning">{tk('faqLoadFailed')}</Notice>}
          <p className={f.help}>{tk('faqHelp')}</p>
          {faq.map((p, i) => {
            const invalid = faqInvalid.includes(i);
            return (
              <div key={i} className={s.faqRow}>
                <input
                  className={f.input}
                  value={p.question}
                  maxLength={300}
                  aria-label={tk('faqQuestion', { n: i + 1 })}
                  placeholder={tk('faqQuestion', { n: i + 1 })}
                  aria-invalid={(invalid && !p.question.trim()) || undefined}
                  onChange={(e) => setPair(i, { question: e.target.value })}
                />
                <textarea
                  className={f.textarea}
                  rows={2}
                  value={p.answer}
                  maxLength={3000}
                  aria-label={tk('faqAnswer', { n: i + 1 })}
                  placeholder={tk('faqAnswer', { n: i + 1 })}
                  aria-invalid={(invalid && !p.answer.trim()) || undefined}
                  onChange={(e) => setPair(i, { answer: e.target.value })}
                />
                <InboxButton variant="icon" icon={X} iconOnly aria-label={tk('faqRemove', { n: i + 1 })} onClick={() => onFaqChange(faq.filter((_, j) => j !== i))}>
                  {tk('faqRemove', { n: i + 1 })}
                </InboxButton>
              </div>
            );
          })}
          {faqInvalid.length > 0 && (
            <p className={f.error} role="alert">
              {tk('faqIncomplete')}
            </p>
          )}
          <InboxButton icon={Plus} disabled={faq.length >= 50} onClick={() => onFaqChange([...faq, { question: '', answer: '' }])}>
            {tk('faqAdd')}
          </InboxButton>
        </div>
      )}

      <p className={s.count} role="status">
        {sourcesCount === null ? '' : sourcesCount > 0 ? tk('sources', { count: sourcesCount }) : tk('none')}
      </p>
      {/* Con «Documento» abierto el gestor ya muestra la misma tabla (con acciones) */}
      {panel !== 'document' && sources && sources.length > 0 && (
        <KnowledgeTable
          sources={sources}
          canEdit={false}
          timeZone={org?.timeZone}
          now={now}
          showAgent={false}
          onReprocess={() => undefined}
          onDelete={() => undefined}
        />
      )}

      {pageOpen && (
        <AddPageDialog
          agentId={agentId}
          agentName={agentName}
          onClose={() => setPageOpen(false)}
          onAdded={() => {
            setPageOpen(false);
            notify(t('knowledge.page.added'));
            onSourcesChanged();
          }}
        />
      )}
    </>
  );
}
