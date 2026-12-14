'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { Plus, X } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import HandoffConfigurator from '@/components/agents/HandoffConfigurator/HandoffConfigurator';
import InboxButton from '../Inbox/InboxButton';
import InboxSwitch from '../Inbox/InboxSwitch';
import Notice from '../Notice/Notice';
import { hasHandoffErrors, type HandoffErrors, type HandoffForm, type PlanKey } from '../AgentEditor/editorFormat';
import { CUSTOM_RULES_MAX, RULE_MAX_LENGTH } from './wizardFormat';
import f from '../AgentEditor/editorForm.module.css';
import s from './AgentWizard.module.css';

export interface RulesValue {
  on: boolean[];
  custom: string[];
}

export interface RulesStepProps {
  plan: PlanKey;
  handoff: HandoffForm;
  onHandoffChange: (next: HandoffForm) => void;
  handoffErrors: HandoffErrors;
  /** Mostrar el aviso de errores del traspaso (después de intentar continuar). */
  showInvalid: boolean;
  suggestions: string[];
  value: RulesValue;
  onChange: (next: RulesValue) => void;
  readOnly: boolean;
  /** «Lo configuro después»: apaga el traspaso, lo guarda y sigue. */
  onLater: () => void;
  busy: boolean;
}

/**
 * Paso 5: cuándo pide ayuda a una persona. Necesita el traspaso (desde Starter, con al menos un contacto, el mismo
 * formulario de Ajustes) y las reglas se escriben dentro del prompt.
 */
export default function RulesStep({ plan, handoff, onHandoffChange, handoffErrors, showInvalid, suggestions, value, onChange, readOnly, onLater, busy }: RulesStepProps) {
  const { t } = useTranslation();
  const tr = (k: string, v?: Record<string, string | number>) => t(`agentWizard.rules.${k}`, v);
  const phoneMissing = Object.values(handoffErrors.contacts).some((e) => e.phone === 'phoneInvalid');
  // web-53b: al intentar continuar sin un WhatsApp válido, el foco va a ese campo
  useEffect(() => {
    if (showInvalid && phoneMissing) document.getElementById('wz-handoff-phone')?.focus();
  }, [showInvalid, phoneMissing]);

  if (plan === 'solo') {
    return (
      <Notice
        kind="info"
        action={
          <Link className={s.link} href="/dashboard/billing">
            {tr('upgrade')}
          </Link>
        }
      >
        {tr('solo')}
      </Notice>
    );
  }

  const setCustom = (i: number, text: string) => onChange({ ...value, custom: value.custom.map((c, j) => (j === i ? text : c)) });

  return (
    <>
      <p className={f.help}>{tr('channelsNote')}</p>
      <HandoffConfigurator
        value={handoff}
        onChange={onHandoffChange}
        errors={handoffErrors}
        orgPlan={plan}
        readOnly={readOnly}
        showErrors={showInvalid}
        firstPhoneId="wz-handoff-phone"
      />
      {showInvalid && handoff.enabled && hasHandoffErrors(handoffErrors) && (
        <Notice
          kind="error"
          action={
            <InboxButton disabled={busy || readOnly} onClick={onLater}>
              {tr('later')}
            </InboxButton>
          }
        >
          {phoneMissing ? tr('invalidPhone') : tr('invalid')}
        </Notice>
      )}

      {handoff.enabled ? (
        <section className={f.stack} aria-labelledby="wz-rules-list">
          <h3 id="wz-rules-list" className={f.sectionTitle}>
            {tr('list')}
          </h3>
          <ul className={s.ruleList}>
            {suggestions.map((text, i) => (
              <li key={text}>
                <span className={s.ruleText}>{text}</span>
                <InboxSwitch
                  checked={!!value.on[i]}
                  label={text}
                  disabled={readOnly}
                  onChange={(next) => onChange({ ...value, on: suggestions.map((_, j) => (j === i ? next : !!value.on[j])) })}
                />
              </li>
            ))}
            <li>
              <span className={s.ruleText}>
                {tr('always')}
                <small id="wz-rule-always">{tr('alwaysHelp')}</small>
              </span>
              <InboxSwitch checked label={tr('always')} locked describedBy="wz-rule-always" />
            </li>
          </ul>
          {value.custom.map((c, i) => (
            <div key={i} className={s.customRow}>
              <input
                className={f.input}
                value={c}
                maxLength={RULE_MAX_LENGTH}
                aria-label={tr('custom', { n: i + 1 })}
                placeholder={tr('customPlaceholder')}
                disabled={readOnly}
                onChange={(e) => setCustom(i, e.target.value)}
              />
              <InboxButton variant="icon" icon={X} iconOnly disabled={readOnly} onClick={() => onChange({ ...value, custom: value.custom.filter((_, j) => j !== i) })}>
                {tr('remove', { n: i + 1 })}
              </InboxButton>
            </div>
          ))}
          {value.custom.length < CUSTOM_RULES_MAX ? (
            <InboxButton icon={Plus} disabled={readOnly} onClick={() => onChange({ ...value, custom: [...value.custom, ''] })}>
              {tr('add')}
            </InboxButton>
          ) : (
            <p className={f.help}>{tr('customMax', { max: CUSTOM_RULES_MAX })}</p>
          )}
        </section>
      ) : (
        <p className={f.note}>{tr('off')}</p>
      )}
    </>
  );
}
