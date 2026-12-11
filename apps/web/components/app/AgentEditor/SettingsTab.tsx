'use client';

import React, { useId } from 'react';
import Link from 'next/link';
import { PLAN_LIMITS } from '@gensmart/shared';
import { useTranslation } from '@/hooks/useTranslation';
import HandoffConfigurator from '@/components/agents/HandoffConfigurator/HandoffConfigurator';
import {
  ALL_MODELS,
  LLM_PROVIDERS,
  allowedModels,
  clamp,
  firstModelFor,
  formatDecimal,
  formatInt,
  modelLabel,
  planForModel,
  type EditorForm,
  type HandoffErrors,
  type PlanKey,
} from './editorFormat';
import form from './editorForm.module.css';

/** "Espera antes de responder": 0–20 s (si un agente viejo tiene más, el tope sube hasta su valor). */
const BUFFER_MAX = 20;

export interface SettingsTabProps {
  /** web-54: el enlace a Entrenamiento lleva el agente. */
  agentId?: string;
  value: EditorForm;
  onChange: (patch: Partial<EditorForm>) => void;
  plan: PlanKey;
  handoffErrors: HandoffErrors;
  /** web-53b: se intentó guardar con errores en el traspaso (se muestran todos). */
  showHandoffErrors?: boolean;
  readOnly: boolean;
}

/** Ajustes (web-50, `Ajustes.dc.html`): modelo, conversación y pasar a una persona. */
export default function SettingsTab({ agentId, value, onChange, plan, handoffErrors, showHandoffErrors, readOnly }: SettingsTabProps) {
  const { t, language } = useTranslation();
  const ids = useId();
  const limits = PLAN_LIMITS[plan];
  const allowed = allowedModels(plan);
  const providerModels = ALL_MODELS.filter((m) => m.provider === value.llmProvider);
  const currentAllowed = allowed.includes(value.llmModel);
  const planName = (p: PlanKey) => t(`agentEditor.plans.${p}`);
  const bufferMax = Math.max(BUFFER_MAX, value.bufferSeconds);

  return (
    <div className={form.stack}>
      <div className={form.grid2}>
        <section className={form.section} aria-labelledby={`${ids}-model`}>
          <div className={form.sectionText}>
            <h2 id={`${ids}-model`} className={form.sectionTitle}>
              {t('agentEditor.settings.model.title')}
            </h2>
            <p className={form.sectionDesc}>{t('agentEditor.settings.model.description')}</p>
          </div>
          <div className={form.row}>
            <label className={form.field}>
              <span className={form.label}>{t('agentEditor.settings.model.provider')}</span>
              <select
                className={form.select}
                value={value.llmProvider}
                disabled={readOnly}
                onChange={(e) => onChange({ llmProvider: e.target.value, llmModel: firstModelFor(e.target.value, plan) })}
              >
                {LLM_PROVIDERS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <div className={form.field}>
              <label className={form.label} htmlFor={`${ids}-m`}>
                {t('agentEditor.settings.model.model')}
              </label>
              <select
                id={`${ids}-m`}
                className={form.select}
                value={value.llmModel}
                disabled={readOnly}
                aria-describedby={currentAllowed ? undefined : `${ids}-mh`}
                aria-invalid={currentAllowed ? undefined : true}
                onChange={(e) => onChange({ llmModel: e.target.value })}
              >
                {!providerModels.some((m) => m.value === value.llmModel) && <option value={value.llmModel}>{modelLabel(value.llmModel)}</option>}
                {providerModels.map((m) => {
                  const ok = allowed.includes(m.value);
                  // web-78: el bloqueo va en cada opción ("· Desde Starter"), no en una nota aparte.
                  const from = ok ? null : planForModel(m.value, plan);
                  return (
                    <option key={m.value} value={m.value} disabled={!ok}>
                      {ok
                        ? m.label
                        : from
                          ? t('agentEditor.settings.model.lockedFrom', { model: m.label, plan: planName(from) })
                          : t('agentEditor.settings.model.lockedOption', { model: m.label })}
                    </option>
                  );
                })}
              </select>
              {/* web-78: la nota solo aparece si el modelo ELEGIDO no está en el plan (cuenta que bajó de plan). */}
              {!currentAllowed && (
                <span id={`${ids}-mh`} className={form.error}>
                  {t('agentEditor.settings.model.notInPlan')}{' '}
                  <Link href="/dashboard/billing" className={form.link}>
                    {t('agentEditor.settings.model.upgrade')}
                  </Link>
                </span>
              )}
            </div>
          </div>

          <div className={form.field}>
            <div className={form.labelRow}>
              <label className={form.label} htmlFor={`${ids}-temp`}>
                {t('agentEditor.settings.model.creativity')}
              </label>
              <span className={form.value}>{formatDecimal(value.temperature, language)}</span>
            </div>
            <input
              id={`${ids}-temp`}
              type="range"
              className={form.range}
              min={0}
              max={2}
              step={0.1}
              value={value.temperature}
              disabled={readOnly}
              aria-valuetext={formatDecimal(value.temperature, language)}
              aria-describedby={`${ids}-temph`}
              onChange={(e) => onChange({ temperature: Math.round(parseFloat(e.target.value) * 10) / 10 })}
            />
            <span className={form.rangeEnds} aria-hidden="true">
              <span>{t('agentEditor.settings.model.precise')}</span>
              <span>{t('agentEditor.settings.model.creative')}</span>
            </span>
            <span id={`${ids}-temph`} className={form.help}>
              {t('agentEditor.settings.model.creativityHelp')}
            </span>
          </div>

          <div className={form.field}>
            <label className={form.label} htmlFor={`${ids}-tok`}>
              {t('agentEditor.settings.model.maxTokens')}
            </label>
            <span className={form.inline}>
              <input
                id={`${ids}-tok`}
                className={form.input}
                type="number"
                min={1}
                max={limits.maxTokensPerResponse}
                value={value.maxTokens}
                disabled={readOnly}
                aria-describedby={`${ids}-tokh`}
                onChange={(e) => onChange({ maxTokens: clamp(parseInt(e.target.value, 10) || 1, 1, limits.maxTokensPerResponse) })}
              />
              <span id={`${ids}-tokh`} className={form.suffix}>
                {t('agentEditor.settings.model.maxTokensHelp', { max: formatInt(limits.maxTokensPerResponse, language) })}
              </span>
            </span>
          </div>
        </section>

        <section className={form.section} aria-labelledby={`${ids}-conv`}>
          <div className={form.sectionText}>
            <h2 id={`${ids}-conv`} className={form.sectionTitle}>
              {t('agentEditor.settings.conversation.title')}
            </h2>
            <p className={form.sectionDesc}>{t('agentEditor.settings.conversation.description')}</p>
          </div>
          <div className={form.field}>
            <div className={form.labelRow}>
              <label className={form.label} htmlFor={`${ids}-ctx`}>
                {t('agentEditor.settings.conversation.memory')}
              </label>
              <span className={form.value}>{value.contextWindow}</span>
            </div>
            <input
              id={`${ids}-ctx`}
              type="range"
              className={form.range}
              min={1}
              max={limits.contextWindowMessages}
              step={1}
              value={value.contextWindow}
              disabled={readOnly}
              onChange={(e) => onChange({ contextWindow: parseInt(e.target.value, 10) })}
            />
            <span className={form.rangeEnds} aria-hidden="true">
              <span>1</span>
              <span>{t('agentEditor.settings.conversation.memoryMax', { max: limits.contextWindowMessages })}</span>
            </span>
          </div>
          <div className={form.field}>
            <div className={form.labelRow}>
              <label className={form.label} htmlFor={`${ids}-buf`}>
                {t('agentEditor.settings.conversation.wait')}
              </label>
              <span className={form.value}>{t('agentEditor.settings.conversation.seconds', { count: value.bufferSeconds })}</span>
            </div>
            <input
              id={`${ids}-buf`}
              type="range"
              className={form.range}
              min={0}
              max={bufferMax}
              step={1}
              value={value.bufferSeconds}
              disabled={readOnly}
              aria-valuetext={t('agentEditor.settings.conversation.seconds', { count: value.bufferSeconds })}
              aria-describedby={`${ids}-bufh`}
              onChange={(e) => onChange({ bufferSeconds: parseInt(e.target.value, 10) })}
            />
            <span className={form.rangeEnds} aria-hidden="true">
              <span>{t('agentEditor.settings.conversation.seconds', { count: 0 })}</span>
              <span>{t('agentEditor.settings.conversation.seconds', { count: bufferMax })}</span>
            </span>
            <span id={`${ids}-bufh`} className={form.help}>
              {t('agentEditor.settings.conversation.waitHelp')}
            </span>
          </div>
        </section>
      </div>

      <HandoffConfigurator
        value={value.handoff}
        onChange={(handoff) => onChange({ handoff })}
        errors={handoffErrors}
        showErrors={showHandoffErrors}
        orgPlan={plan}
        readOnly={readOnly}
        agentId={agentId}
      />
    </div>
  );
}
