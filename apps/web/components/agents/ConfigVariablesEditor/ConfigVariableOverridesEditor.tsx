'use client';

import React, { useMemo, useState } from 'react';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import InboxButton from '@/components/app/Inbox/InboxButton';
import InboxDialog from '@/components/app/Inbox/InboxDialog';
import InboxSwitch from '@/components/app/Inbox/InboxSwitch';
import form from '@/components/app/AgentEditor/editorForm.module.css';
import { useTranslation } from '@/hooks/useTranslation';
import {
  isValidKey,
  type ConfigVariableOption,
  type ConfigVariableSchema,
  type ConfigVariableType,
} from './types';
import styles from './ConfigVariablesEditor.module.css';

interface Props {
  overrides: ConfigVariableSchema[];
  templateKeys: string[];
  saving: boolean;
  readOnly?: boolean;
  onSave: (overrides: ConfigVariableSchema[]) => Promise<void>;
}

const TYPES: ConfigVariableType[] = ['string', 'textarea', 'number', 'boolean', 'url', 'enum'];

const blankEntry = (): ConfigVariableSchema => ({
  key: '',
  type: 'string',
  label_en: '',
  label_es: '',
  required: false,
});

export default function ConfigVariableOverridesEditor({
  overrides,
  templateKeys,
  saving,
  readOnly,
  onSave,
}: Props) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<{ index: number | null; entry: ConfigVariableSchema } | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);

  const templateKeySet = useMemo(() => new Set(templateKeys), [templateKeys]);

  // El error de la clave se limpia al abrir el diálogo
  const openCreate = () => {
    setKeyError(null);
    setEditing({ index: null, entry: blankEntry() });
  };
  const openEdit = (idx: number) => {
    setKeyError(null);
    setEditing({ index: idx, entry: { ...overrides[idx]! } });
  };

  const handleDelete = async (idx: number) => {
    const next = overrides.filter((_, i) => i !== idx);
    await onSave(next);
  };

  const handleSaveModal = async () => {
    if (!editing) return;
    const e = editing.entry;
    if (!isValidKey(e.key)) {
      setKeyError(t('agents.configVariables.errors.invalidKey'));
      return;
    }
    const duplicate = overrides.some((o, i) => o.key === e.key && i !== editing.index);
    if (duplicate) {
      setKeyError(t('agents.configVariables.errors.duplicateKey'));
      return;
    }
    if (!e.label_en.trim() || !e.label_es.trim()) {
      setKeyError(t('agents.configVariables.errors.invalidLabel'));
      return;
    }
    if (e.type === 'enum' && (!e.options || e.options.length === 0)) {
      setKeyError(t('agents.configVariables.errors.noOptions'));
      return;
    }
    const cleaned: ConfigVariableSchema = {
      ...e,
      key: e.key.trim(),
      label_en: e.label_en.trim(),
      label_es: e.label_es.trim(),
    };
    const next =
      editing.index === null
        ? [...overrides, cleaned]
        : overrides.map((o, i) => (i === editing.index ? cleaned : o));
    await onSave(next);
    setEditing(null);
  };

  const updateEntry = (patch: Partial<ConfigVariableSchema>) => {
    if (!editing) return;
    setEditing({ index: editing.index, entry: { ...editing.entry, ...patch } });
  };

  const updateOption = (idx: number, patch: Partial<ConfigVariableOption>) => {
    if (!editing) return;
    const opts = [...(editing.entry.options ?? [])];
    opts[idx] = { ...opts[idx]!, ...patch };
    updateEntry({ options: opts });
  };

  const addOption = () => {
    const opts = [...(editing?.entry.options ?? []), { value: '', label_en: '', label_es: '' }];
    updateEntry({ options: opts });
  };

  const removeOption = (idx: number) => {
    const opts = (editing?.entry.options ?? []).filter((_, i) => i !== idx);
    updateEntry({ options: opts });
  };

  return (
    <div className={styles.sectionBody}>
      {overrides.length === 0 && (
        <p className={form.empty}>{t('agentEditor.config.noCustom')}</p>
      )}
      {overrides.map((o, i) => {
        const overrides_template = templateKeySet.has(o.key);
        return (
          <div key={`${o.key}-${i}`} className={styles.overrideRow}>
            <div className={styles.overrideMeta}>
              <span className={styles.overrideName}>{o.label_en}</span>
              <span className={styles.overrideType}>
                {o.key} · {o.type}
                {o.required ? ` · ${t('agentEditor.config.required')}` : ''}
                {overrides_template ? ` · ${t('agentEditor.config.overridesTemplate')}` : ''}
              </span>
            </div>
            {!readOnly && (
              <div className={styles.overrideActions}>
                <InboxButton variant="icon" icon={Pencil} iconOnly onClick={() => openEdit(i)}>
                  {t('agentEditor.config.editCustom', { key: o.key })}
                </InboxButton>
                <InboxButton variant="icon" icon={Trash2} iconOnly disabled={saving} onClick={() => void handleDelete(i)}>
                  {t('agentEditor.config.deleteCustom', { key: o.key })}
                </InboxButton>
              </div>
            )}
          </div>
        );
      })}

      {!readOnly && (
        <div>
          <InboxButton icon={Plus} onClick={openCreate} disabled={saving}>
            {t('agents.configVariables.addCustomVariable')}
          </InboxButton>
        </div>
      )}

      {editing && (
        <InboxDialog
          onClose={() => setEditing(null)}
          title={
            editing.index === null
              ? t('agents.configVariables.addCustomVariable')
              : t('agents.configVariables.editCustomVariable')
          }
          wide
          footer={
            <>
              <InboxButton onClick={() => setEditing(null)}>{t('common.cancel')}</InboxButton>
              <InboxButton variant="primary" onClick={() => void handleSaveModal()} loading={saving}>
                {t('agents.configVariables.saveOverrides')}
              </InboxButton>
            </>
          }
        >
          <div className={styles.modalForm}>
            <div className={styles.modalRow}>
              <label className={styles.modalLabel}>
                {t('agents.configVariables.fields.key')}
                <input
                  className={form.input}
                  type="text"
                  value={editing.entry.key}
                  placeholder="my_variable"
                  onChange={(e) => {
                    setKeyError(null);
                    updateEntry({ key: e.target.value });
                  }}
                />
              </label>
              <label className={styles.modalLabel}>
                {t('agents.configVariables.fields.type')}
                <select
                  className={form.select}
                  value={editing.entry.type}
                  onChange={(e) => updateEntry({ type: e.target.value as ConfigVariableType })}
                >
                  {TYPES.map((tt) => (
                    <option key={tt} value={tt}>
                      {tt}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {keyError && (
              <span className={form.error} role="alert">
                {keyError}
              </span>
            )}

            {templateKeySet.has(editing.entry.key) && editing.index === null && (
              <span className={form.help}>
                {t('agents.configVariables.warnReplacesTemplate')}
              </span>
            )}

            <div className={styles.modalRow}>
              <label className={styles.modalLabel}>
                {t('agents.configVariables.fields.labelEn')}
                <input
                  className={form.input}
                  type="text"
                  value={editing.entry.label_en}
                  onChange={(e) => updateEntry({ label_en: e.target.value })}
                />
              </label>
              <label className={styles.modalLabel}>
                {t('agents.configVariables.fields.labelEs')}
                <input
                  className={form.input}
                  type="text"
                  value={editing.entry.label_es}
                  onChange={(e) => updateEntry({ label_es: e.target.value })}
                />
              </label>
            </div>

            <div className={styles.modalRow}>
              <label className={styles.modalLabel}>
                {t('agents.configVariables.fields.descriptionEn')}
                <input
                  className={form.input}
                  type="text"
                  value={editing.entry.description_en ?? ''}
                  onChange={(e) => updateEntry({ description_en: e.target.value })}
                />
              </label>
              <label className={styles.modalLabel}>
                {t('agents.configVariables.fields.descriptionEs')}
                <input
                  className={form.input}
                  type="text"
                  value={editing.entry.description_es ?? ''}
                  onChange={(e) => updateEntry({ description_es: e.target.value })}
                />
              </label>
            </div>

            <label className={styles.modalLabel}>
              {t('agents.configVariables.fields.defaultValue')}
              {editing.entry.type === 'boolean' ? (
                <InboxSwitch
                  checked={editing.entry.default === true}
                  label={t('agents.configVariables.fields.defaultValue')}
                  onChange={(checked) => updateEntry({ default: checked })}
                />
              ) : (
                <input
                  className={form.input}
                  type={editing.entry.type === 'number' ? 'number' : 'text'}
                  value={editing.entry.default === null || editing.entry.default === undefined ? '' : String(editing.entry.default)}
                  onChange={(e) => {
                    if (e.target.value === '') return updateEntry({ default: null });
                    if (editing.entry.type === 'number') {
                      const n = Number(e.target.value);
                      updateEntry({ default: Number.isNaN(n) ? e.target.value : n });
                    } else {
                      updateEntry({ default: e.target.value });
                    }
                  }}
                />
              )}
            </label>

            <div className={form.switchRow}>
              <span>{t('agents.configVariables.fields.required')}</span>
              <InboxSwitch
                checked={editing.entry.required}
                label={t('agents.configVariables.fields.required')}
                onChange={(checked) => updateEntry({ required: checked })}
              />
            </div>

            {editing.entry.type === 'enum' && (
              <div>
                <span className={styles.modalLabel}>
                  {t('agents.configVariables.fields.options')}
                </span>
                <div className={styles.optionsList}>
                  {(editing.entry.options ?? []).map((opt, i) => (
                    <div key={i} className={styles.optionRow}>
                      <input
                        className={form.input}
                        type="text"
                        aria-label={t('agentEditor.config.option.value', { n: i + 1 })}
                        placeholder="value"
                        value={opt.value}
                        onChange={(e) => updateOption(i, { value: e.target.value })}
                      />
                      <input
                        className={form.input}
                        type="text"
                        aria-label={t('agentEditor.config.option.labelEn', { n: i + 1 })}
                        placeholder="Label (EN)"
                        value={opt.label_en}
                        onChange={(e) => updateOption(i, { label_en: e.target.value })}
                      />
                      <input
                        className={form.input}
                        type="text"
                        aria-label={t('agentEditor.config.option.labelEs', { n: i + 1 })}
                        placeholder="Etiqueta (ES)"
                        value={opt.label_es}
                        onChange={(e) => updateOption(i, { label_es: e.target.value })}
                      />
                      <InboxButton variant="icon" icon={Trash2} iconOnly onClick={() => removeOption(i)}>
                        {t('agentEditor.config.option.remove', { n: i + 1 })}
                      </InboxButton>
                    </div>
                  ))}
                  <InboxButton icon={Plus} onClick={addOption}>
                    {t('agents.configVariables.fields.addOption')}
                  </InboxButton>
                </div>
              </div>
            )}
          </div>
        </InboxDialog>
      )}
    </div>
  );
}
