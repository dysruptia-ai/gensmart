'use client';

import React, { useState } from 'react';
import { Wand2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import Notice from '../Notice/Notice';
import { TONES, type Tone } from './wizardPrompt';
import f from '../AgentEditor/editorForm.module.css';
import s from './AgentWizard.module.css';

export interface IdentityValue {
  name: string;
  goal: string;
  tone: Tone;
  /** Instrucciones escritas con IA y aceptadas (solo «Desde cero»); null = la base corta. */
  aiBase: string | null;
}

export interface IdentityStepProps {
  value: IdentityValue;
  onChange: (patch: Partial<IdentityValue>) => void;
  /** Grupo del ejemplo de objetivo (`agentWizard.identity.examples.<grupo>`). */
  exampleGroup: string;
  /** «Desde cero» y sin borrador con el prompt tocado a mano: se ofrece escribir las instrucciones con IA. */
  canUseAi: boolean;
  /** El prompt se editó a mano en el editor: el asistente ya no lo reescribe. */
  manualPrompt: boolean;
  nameError: boolean;
  error: string | null;
}

/** Paso 2: nombre, qué debe lograr y tono. Al continuar se crea (o actualiza) el borrador. */
export default function IdentityStep({ value, onChange, exampleGroup, canUseAi, manualPrompt, nameError, error }: IdentityStepProps) {
  const { t, language } = useTranslation();
  const ti = (k: string) => t(`agentWizard.identity.${k}`);
  const [generating, setGenerating] = useState(false);
  const [aiDraft, setAiDraft] = useState<string | null>(null);
  const [aiError, setAiError] = useState(false);

  async function generate() {
    setGenerating(true);
    setAiError(false);
    try {
      const data = await api.post<{ systemPrompt?: string }>('/api/agents/generate-prompt', { description: value.goal.trim(), language });
      if (data.systemPrompt?.trim()) setAiDraft(data.systemPrompt.trim());
      else setAiError(true);
    } catch {
      setAiError(true);
    } finally {
      setGenerating(false);
    }
  }

  return (
    <>
      {error && <Notice kind="error">{error}</Notice>}
      {manualPrompt && <Notice kind="info">{ti('manual')}</Notice>}
      <label className={f.field}>
        <span className={f.label}>{ti('name')}</span>
        <input
          className={f.input}
          value={value.name}
          maxLength={255}
          required
          aria-invalid={nameError || undefined}
          aria-describedby={nameError ? 'wz-name-err' : undefined}
          onChange={(e) => onChange({ name: e.target.value })}
        />
        {nameError && (
          <span id="wz-name-err" className={f.error}>
            {ti('nameRequired')}
          </span>
        )}
      </label>
      <label className={f.field}>
        <span className={f.label}>{ti('goal')}</span>
        <textarea
          className={f.textarea}
          rows={4}
          value={value.goal}
          maxLength={2000}
          placeholder={t(`agentWizard.identity.examples.${exampleGroup}`)}
          aria-describedby="wz-goal-help"
          onChange={(e) => onChange({ goal: e.target.value })}
        />
        <span id="wz-goal-help" className={f.help}>
          {ti('goalHelp')}
        </span>
      </label>

      {canUseAi && (
        <div className={s.aiBox}>
          {value.aiBase !== null && aiDraft === null ? (
            <div className={s.row}>
              <span className={f.help}>{ti('aiUsing')}</span>
              <InboxButton variant="ghost" onClick={() => setAiDraft(value.aiBase)}>
                {ti('aiResult')}
              </InboxButton>
            </div>
          ) : aiDraft === null ? (
            <div className={s.row}>
              <InboxButton icon={Wand2} loading={generating} disabled={value.goal.trim().length < 10} onClick={() => void generate()}>
                {ti('ai')}
              </InboxButton>
              <span className={f.help}>{ti('aiHint')}</span>
            </div>
          ) : (
            <label className={f.field}>
              <span className={f.label}>{ti('aiResult')}</span>
              <textarea className={f.textarea} rows={10} value={aiDraft} onChange={(e) => setAiDraft(e.target.value)} />
              <span className={f.help}>{ti('aiResultHelp')}</span>
              <span className={s.row}>
                <InboxButton
                  variant="primary"
                  disabled={!aiDraft.trim()}
                  onClick={() => {
                    onChange({ aiBase: aiDraft.trim() });
                    setAiDraft(null);
                  }}
                >
                  {ti('aiUse')}
                </InboxButton>
                <InboxButton
                  onClick={() => {
                    setAiDraft(null);
                    onChange({ aiBase: null });
                  }}
                >
                  {ti('aiDiscard')}
                </InboxButton>
              </span>
            </label>
          )}
          {aiError && <Notice kind="warning">{ti('aiFailed')}</Notice>}
        </div>
      )}

      <fieldset className={s.tones}>
        <legend>{ti('tone')}</legend>
        {TONES.map((tone) => (
          <button key={tone} type="button" className={s.chip} aria-pressed={value.tone === tone} onClick={() => onChange({ tone })}>
            {t(`agentWizard.identity.tones.${tone}`)}
          </button>
        ))}
      </fieldset>
    </>
  );
}
