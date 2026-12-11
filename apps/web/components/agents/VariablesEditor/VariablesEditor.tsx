'use client';

import React, { useId, useState } from 'react';
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, UserPlus, X } from 'lucide-react';
import { missingContactFields, withDefaultContactVariables } from '@gensmart/shared';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '@/components/app/Inbox/InboxButton';
import InboxDialog from '@/components/app/Inbox/InboxDialog';
import InboxSwitch from '@/components/app/Inbox/InboxSwitch';
import {
  VARIABLE_TYPES,
  injectionPreview,
  moveItem,
  variableName,
  type AgentVariable,
} from '@/components/app/AgentEditor/editorFormat';
import form from '@/components/app/AgentEditor/editorForm.module.css';
import styles from './VariablesEditor.module.css';

const CRM_FIELDS = ['name', 'email', 'phone'] as const;

interface VariablesEditorProps {
  variables: AgentVariable[];
  onChange: (variables: AgentVariable[]) => void;
  /** Miembros: solo lectura. */
  readOnly?: boolean;
}

interface Draft {
  index: number | null;
  value: AgentVariable;
}

/**
 * Datos a capturar (web-50, `Datos.dc.html`): lo que el agente pide y guarda en la ficha del contacto.
 * Cada dato se edita en un diálogo; el orden, con flechas. Los cambios se guardan con el editor.
 */
export default function VariablesEditor({ variables, onChange, readOnly }: VariablesEditorProps) {
  const { t, language } = useTranslation();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [newOption, setNewOption] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const ids = useId();
  const preview = injectionPreview(variables);
  // web-78: si falta nombre, correo o teléfono, se sugiere agregarlos (los agentes existentes no se tocan solos).
  const missingContact = readOnly ? [] : missingContactFields(variables);

  function addContactDefaults() {
    onChange(withDefaultContactVariables(variables, language) as AgentVariable[]);
  }

  function openNew() {
    setNameError(null);
    setNewOption('');
    setDraft({ index: null, value: { name: '', type: 'string', required: false, description: '' } });
  }

  function openEdit(index: number) {
    setNameError(null);
    setNewOption('');
    setDraft({ index, value: { ...variables[index]! } });
  }

  function patch(p: Partial<AgentVariable>) {
    setDraft((d) => (d ? { ...d, value: { ...d.value, ...p } } : d));
  }

  function addOption() {
    const opt = newOption.trim();
    if (!opt || !draft) return;
    const current = draft.value.options ?? [];
    if (!current.includes(opt)) patch({ options: [...current, opt] });
    setNewOption('');
  }

  function applyDraft() {
    if (!draft) return;
    const name = variableName(draft.value.name.trim());
    if (!name) {
      setNameError(t('agentEditor.data.errors.nameRequired'));
      return;
    }
    if (variables.some((v, i) => v.name === name && i !== draft.index)) {
      setNameError(t('agentEditor.data.errors.nameDuplicate'));
      return;
    }
    const value: AgentVariable = { ...draft.value, name, description: draft.value.description.trim() };
    if (value.type !== 'enum') delete value.options;
    onChange(draft.index === null ? [...variables, value] : variables.map((v, i) => (i === draft.index ? value : v)));
    setDraft(null);
  }

  return (
    <div className={form.stack}>
      <div className={form.sectionHead}>
        <span className={form.sectionText}>
          <h2 className={form.sectionTitle}>{t('agentEditor.data.title')}</h2>
          <p className={form.sectionDesc}>{t('agentEditor.data.description')}</p>
        </span>
        {!readOnly && (
          <InboxButton icon={Plus} onClick={openNew}>
            {t('agentEditor.data.add')}
          </InboxButton>
        )}
      </div>

      {missingContact.length > 0 && (
        <div className={styles.suggest}>
          <p className={form.note}>
            {t('agentEditor.data.suggest.text', {
              fields: new Intl.ListFormat(language === 'es' ? 'es' : 'en', { type: 'conjunction' }).format(
                missingContact.map((f) => t(`agentEditor.data.suggest.fields.${f}`))
              ),
            })}
          </p>
          <InboxButton icon={UserPlus} onClick={addContactDefaults}>
            {t('agentEditor.data.suggest.add')}
          </InboxButton>
        </div>
      )}

      {variables.length === 0 ? (
        <p className={form.empty}>{t(readOnly ? 'agentEditor.data.emptyMember' : 'agentEditor.data.empty')}</p>
      ) : (
        <ul className={styles.list}>
          {variables.map((v, idx) => (
            <li key={`${v.name}-${idx}`} className={styles.row}>
              {!readOnly && (
                <span className={styles.move}>
                  <button
                    type="button"
                    className={styles.iconBtn}
                    onClick={() => onChange(moveItem(variables, idx, idx - 1))}
                    disabled={idx === 0}
                    aria-label={t('agentEditor.data.moveUp', { name: v.name })}
                  >
                    <ArrowUp size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={styles.iconBtn}
                    onClick={() => onChange(moveItem(variables, idx, idx + 1))}
                    disabled={idx === variables.length - 1}
                    aria-label={t('agentEditor.data.moveDown', { name: v.name })}
                  >
                    <ArrowDown size={14} aria-hidden="true" />
                  </button>
                </span>
              )}
              <span className={styles.body}>
                <span className={styles.line}>
                  <code className={styles.name}>{v.name || t('agentEditor.data.unnamed')}</code>
                  <span className={form.chip}>{t(`agentEditor.data.types.${v.type}`)}</span>
                  {v.required && <span className={`${form.chip} ${form.chipWarn}`}>{t('agentEditor.data.required')}</span>}
                  {v.mapsTo && v.mapsTo !== 'none' && (
                    <span className={`${form.chip} ${form.chipOk}`}>{t('agentEditor.data.mapsTo', { field: t(`agentEditor.data.crm.${v.mapsTo}`) })}</span>
                  )}
                </span>
                {v.description && <span className={styles.desc}>{v.description}</span>}
                {v.type === 'enum' && (v.options ?? []).length > 0 && (
                  <span className={form.chips}>
                    {(v.options ?? []).map((o) => (
                      <span key={o} className={form.chip}>
                        {o}
                      </span>
                    ))}
                  </span>
                )}
              </span>
              {!readOnly && (
                <span className={styles.actions}>
                  <button type="button" className={styles.iconBtn} onClick={() => openEdit(idx)} aria-label={t('agentEditor.data.edit', { name: v.name })}>
                    <Pencil size={15} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={styles.iconBtn}
                    onClick={() => onChange(variables.filter((_, i) => i !== idx))}
                    aria-label={t('agentEditor.data.remove', { name: v.name })}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {preview && (
        <section className={styles.preview} aria-labelledby={`${ids}-pv`}>
          <span id={`${ids}-pv`} className={styles.previewTitle}>
            {t('agentEditor.data.preview')}
          </span>
          <pre className={styles.previewCode}>{preview}</pre>
        </section>
      )}

      {draft && (
        <InboxDialog
          title={draft.index === null ? t('agentEditor.data.addTitle') : t('agentEditor.data.editTitle')}
          onClose={() => setDraft(null)}
          wide
          footer={
            <>
              <InboxButton onClick={() => setDraft(null)}>{t('common.cancel')}</InboxButton>
              <InboxButton variant="primary" onClick={applyDraft}>
                {draft.index === null ? t('agentEditor.data.addConfirm') : t('agentEditor.data.apply')}
              </InboxButton>
            </>
          }
        >
          <div className={styles.dialogBody}>
            <div className={form.row}>
              <label className={form.field}>
                <span className={form.label}>{t('agentEditor.data.fields.name')}</span>
                <input
                  className={`${form.input} ${form.mono}`}
                  value={draft.value.name}
                  onChange={(e) => {
                    setNameError(null);
                    patch({ name: variableName(e.target.value) });
                  }}
                  placeholder="nombre_completo"
                  aria-invalid={!!nameError}
                  aria-describedby={`${ids}-nh`}
                  data-autofocus
                />
                <span id={`${ids}-nh`} className={nameError ? form.error : form.help}>
                  {nameError ?? t('agentEditor.data.fields.nameHelp')}
                </span>
              </label>
              <label className={form.field}>
                <span className={form.label}>{t('agentEditor.data.fields.type')}</span>
                <select className={form.select} value={draft.value.type} onChange={(e) => patch({ type: e.target.value as AgentVariable['type'] })}>
                  {VARIABLE_TYPES.map((tp) => (
                    <option key={tp} value={tp}>
                      {t(`agentEditor.data.types.${tp}`)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className={form.field}>
              <span className={form.label}>{t('agentEditor.data.fields.description')}</span>
              <input
                className={form.input}
                value={draft.value.description}
                onChange={(e) => patch({ description: e.target.value })}
                placeholder={t('agentEditor.data.fields.descriptionPlaceholder')}
              />
              <span className={form.help}>{t('agentEditor.data.fields.descriptionHelp')}</span>
            </label>
            <div className={form.switchRow}>
              <span id={`${ids}-req`}>{t('agentEditor.data.fields.required')}</span>
              <InboxSwitch
                checked={draft.value.required}
                onChange={(required) => patch({ required })}
                label={t('agentEditor.data.fields.required')}
              />
            </div>
            {draft.value.type === 'enum' && (
              <div className={form.field}>
                <span className={form.label}>{t('agentEditor.data.fields.options')}</span>
                {(draft.value.options ?? []).length > 0 && (
                  <span className={form.chips}>
                    {(draft.value.options ?? []).map((o) => (
                      <span key={o} className={form.chip}>
                        {o}
                        <button
                          type="button"
                          className={form.chipRemove}
                          onClick={() => patch({ options: (draft.value.options ?? []).filter((x) => x !== o) })}
                          aria-label={t('agentEditor.data.fields.removeOption', { option: o })}
                        >
                          <X size={11} aria-hidden="true" />
                        </button>
                      </span>
                    ))}
                  </span>
                )}
                <span className={form.inline}>
                  <input
                    className={`${form.input} ${styles.optionInput}`}
                    value={newOption}
                    onChange={(e) => setNewOption(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addOption();
                      }
                    }}
                    placeholder={t('agentEditor.data.fields.optionPlaceholder')}
                    aria-label={t('agentEditor.data.fields.newOption')}
                  />
                  <InboxButton onClick={addOption} disabled={!newOption.trim()}>
                    {t('agentEditor.data.fields.addOption')}
                  </InboxButton>
                </span>
              </div>
            )}
            <label className={form.field}>
              <span className={form.label}>{t('agentEditor.data.fields.crm')}</span>
              <select
                className={form.select}
                value={draft.value.mapsTo ?? 'none'}
                onChange={(e) => patch({ mapsTo: e.target.value === 'none' ? undefined : e.target.value })}
              >
                <option value="none">{t('agentEditor.data.crm.none')}</option>
                {CRM_FIELDS.map((f) => {
                  const taken = variables.some((o, i) => i !== draft.index && o.mapsTo === f);
                  return (
                    <option key={f} value={f} disabled={taken}>
                      {taken ? t('agentEditor.data.crm.taken', { field: t(`agentEditor.data.crm.${f}`) }) : t(`agentEditor.data.crm.${f}`)}
                    </option>
                  );
                })}
              </select>
              <span className={form.help}>{t('agentEditor.data.fields.crmHelp')}</span>
            </label>
          </div>
        </InboxDialog>
      )}
    </div>
  );
}
