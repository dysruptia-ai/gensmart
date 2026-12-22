'use client';

import React, { useState } from 'react';
import { Lightbulb } from 'lucide-react';
import type { ProactiveSuggestion, ProactiveSuggestions as Suggestions, SuggestionChange } from '@gensmart/shared';
import { useTranslation } from '@/hooks/useTranslation';
import { api } from '@/lib/api';
import AppButton from '@/components/app/AppButton/AppButton';
import { suggestionText } from './proactiveFormat';
import form from './editorForm.module.css';
import tab from './ProactiveTab.module.css';

const T = 'agentEditor.proactive.suggestions';

export interface ProactiveSuggestionsProps {
  agentId: string;
  suggestions: Suggestions;
  /** Carga el cambio en el formulario, sin guardar. */
  onApply: (change: SuggestionChange) => void;
  /** Ya se descartó en la API: hay que volver a pedir los datos. */
  onDismissed: () => void;
  notify: (text: string) => void;
}

/** web-103: hasta 2 sugerencias de tiempos con los datos del propio agente (reglas fijas, sin IA). */
export default function ProactiveSuggestions({ agentId, suggestions, onApply, onDismissed, notify }: ProactiveSuggestionsProps) {
  const { t, language } = useTranslation();
  const [dismissing, setDismissing] = useState<ProactiveSuggestion['id'] | null>(null);

  async function dismiss(id: ProactiveSuggestion['id']) {
    setDismissing(id);
    try {
      await api.post(`/api/agents/${agentId}/proactive/suggestions/${id}/dismiss`);
      onDismissed();
    } catch {
      notify(t(`${T}.dismissError`));
    } finally {
      setDismissing(null);
    }
  }

  return (
    <section className={form.section} aria-labelledby="proactive-suggestions-title">
      <div className={form.sectionText}>
        <h2 id="proactive-suggestions-title" className={form.sectionTitle}>
          {t(`${T}.title`)}
        </h2>
        <p className={form.sectionDesc}>{t(`${T}.reading`)}</p>
      </div>
      {suggestions.sent < suggestions.needed ? (
        <p className={form.help}>{t(`${T}.notEnough`, { sent: suggestions.sent, needed: suggestions.needed })}</p>
      ) : suggestions.items.length === 0 ? (
        <p className={form.help}>{t(`${T}.none`)}</p>
      ) : (
        suggestions.items.map((s) => {
          const { evidence, advice } = suggestionText(s, t, language);
          return (
            <div key={s.id} className={tab.suggestion}>
              <p className={tab.suggestionText}>
                <Lightbulb size={14} aria-hidden="true" /> {evidence}
                {advice && <strong> {advice}</strong>}
              </p>
              <div className={form.inline}>
                {s.change && (
                  <AppButton size="sm" fullWidth={false} onClick={() => onApply(s.change!)}>
                    {t(`${T}.apply`)}
                  </AppButton>
                )}
                <AppButton size="sm" variant="secondary" fullWidth={false} loading={dismissing === s.id} onClick={() => void dismiss(s.id)}>
                  {t('agentEditor.proactive.dismiss')}
                </AppButton>
              </div>
            </div>
          );
        })
      )}
    </section>
  );
}
