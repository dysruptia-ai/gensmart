'use client';

import { useId, useState } from 'react';
import { AlertTriangle, Sparkles } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '@/components/app/Inbox/InboxButton';
import InboxDialog from '@/components/app/Inbox/InboxDialog';
import form from '@/components/app/AgentEditor/editorForm.module.css';
import styles from './PromptGenerator.module.css';

interface SuggestedVariable {
  name: string;
  type: string;
  required?: boolean;
  description?: string;
  options?: string[];
}

interface GenerateResult {
  systemPrompt: string;
  suggestedVariables: SuggestedVariable[];
  suggestedTools: string[];
}

interface PromptGeneratorProps {
  isOpen: boolean;
  onClose: () => void;
  onApply: (result: { prompt: string; variables: SuggestedVariable[]; tools: string[] }) => void;
  currentPrompt?: string;
}

const DESCRIPTION_MIN = 10;
const DESCRIPTION_MAX = 1000;
type ApplyKind = 'prompt' | 'variables' | 'all';

/**
 * "Generar con IA" (web-50): descripción → instrucciones, datos y herramientas sugeridas.
 * Reemplazar unas instrucciones que ya existen se confirma dentro del diálogo (nunca `confirm()`).
 */
export function PromptGenerator({ isOpen, onClose, onApply, currentPrompt }: PromptGeneratorProps) {
  const { t, language: uiLanguage } = useTranslation();
  const ids = useId();
  const [description, setDescription] = useState('');
  const [language, setLanguage] = useState<'es' | 'en'>(uiLanguage === 'es' ? 'es' : 'en');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<GenerateResult | null>(null);
  const [confirming, setConfirming] = useState<ApplyKind | null>(null);

  if (!isOpen) return null;

  const hasExistingPrompt = !!(currentPrompt && currentPrompt.trim().length > 0);

  async function generate() {
    const trimmed = description.trim();
    if (trimmed.length < DESCRIPTION_MIN) {
      setError(t('agentEditor.generator.tooShort', { min: DESCRIPTION_MIN }));
      return;
    }
    setError('');
    setLoading(true);
    setConfirming(null);
    try {
      setResult(await api.post<GenerateResult>('/api/agents/generate-prompt', { description: trimmed, language }));
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : t('agentEditor.generator.failed'));
    } finally {
      setLoading(false);
    }
  }

  function close() {
    setDescription('');
    setError('');
    setResult(null);
    setConfirming(null);
    onClose();
  }

  function apply(kind: ApplyKind, confirmed = false) {
    if (!result) return;
    if (kind !== 'variables' && hasExistingPrompt && !confirmed) {
      setConfirming(kind);
      return;
    }
    onApply({
      prompt: kind === 'variables' ? '' : result.systemPrompt,
      variables: kind === 'prompt' ? [] : result.suggestedVariables,
      tools: kind === 'all' ? result.suggestedTools : [],
    });
    close();
  }

  const footer = result ? (
    confirming ? (
      <>
        <InboxButton onClick={() => setConfirming(null)}>{t('common.cancel')}</InboxButton>
        <InboxButton variant="primary" onClick={() => apply(confirming, true)} data-autofocus>
          {t('agentEditor.generator.replace')}
        </InboxButton>
      </>
    ) : (
      <>
        <InboxButton onClick={() => apply('prompt')}>{t('agentEditor.generator.applyPrompt')}</InboxButton>
        {result.suggestedVariables.length > 0 && (
          <InboxButton onClick={() => apply('variables')}>{t('agentEditor.generator.applyData')}</InboxButton>
        )}
        <InboxButton variant="primary" onClick={() => apply('all')}>
          {t('agentEditor.generator.applyAll')}
        </InboxButton>
      </>
    )
  ) : (
    <>
      <InboxButton onClick={close}>{t('common.cancel')}</InboxButton>
      <InboxButton
        variant="primary"
        icon={Sparkles}
        loading={loading}
        onClick={() => void generate()}
        disabled={description.trim().length < DESCRIPTION_MIN}
      >
        {loading ? t('agentEditor.generator.generating') : t('agentEditor.generator.generate')}
      </InboxButton>
    </>
  );

  return (
    <InboxDialog title={t('agentEditor.generator.title')} onClose={close} xl fullOnMobile footer={footer}>
      <div className={styles.body}>
        <fieldset className={styles.langs}>
          <legend className={form.label}>{t('agentEditor.generator.language')}</legend>
          {(['es', 'en'] as const).map((code) => (
            <label key={code} className={styles.lang}>
              <input type="radio" name={`${ids}-lang`} checked={language === code} onChange={() => setLanguage(code)} />
              {t(`agentEditor.generator.languages.${code}`)}
            </label>
          ))}
        </fieldset>

        <div className={form.field}>
          <div className={form.labelRow}>
            <label className={form.label} htmlFor={`${ids}-desc`}>
              {t('agentEditor.generator.describe')}
            </label>
            <span className={form.help}>
              {description.length}/{DESCRIPTION_MAX}
            </span>
          </div>
          <textarea
            id={`${ids}-desc`}
            className={`${form.textarea} ${styles.description}`}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t('agentEditor.generator.placeholder')}
            maxLength={DESCRIPTION_MAX}
            aria-invalid={!!error}
            aria-describedby={error ? `${ids}-err` : undefined}
            data-autofocus
          />
          {error && (
            <span id={`${ids}-err`} className={form.error} role="alert">
              {error}
            </span>
          )}
        </div>

        {result && (
          <div className={styles.result}>
            {confirming && (
              <p className={styles.warning} role="alert">
                <AlertTriangle size={15} aria-hidden="true" />
                {t('agentEditor.generator.replaceWarning')}
              </p>
            )}
            <span className={form.label}>{t('agentEditor.generator.resultTitle')}</span>
            <pre className={styles.prompt}>{result.systemPrompt}</pre>
            <div className={form.field}>
              <span className={form.label}>{t('agentEditor.generator.suggestedData', { count: result.suggestedVariables.length })}</span>
              {result.suggestedVariables.length > 0 ? (
                <span className={form.chips}>
                  {result.suggestedVariables.map((v) => (
                    <span key={v.name} className={`${form.chip} ${form.mono}`}>
                      {v.name}
                      {v.required ? ' *' : ''}
                    </span>
                  ))}
                </span>
              ) : (
                <span className={form.help}>{t('agentEditor.generator.noData')}</span>
              )}
            </div>
            <div className={form.field}>
              <span className={form.label}>{t('agentEditor.generator.suggestedTools', { count: result.suggestedTools.length })}</span>
              {result.suggestedTools.length > 0 ? (
                <span className={form.chips}>
                  {result.suggestedTools.map((tool) => (
                    <span key={tool} className={form.chip}>
                      {tool}
                    </span>
                  ))}
                </span>
              ) : (
                <span className={form.help}>{t('agentEditor.generator.noTools')}</span>
              )}
            </div>
          </div>
        )}
      </div>
    </InboxDialog>
  );
}
