'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import form from '@/components/app/AgentEditor/editorForm.module.css';
import ConfigVariableField from './ConfigVariableField';
import ConfigVariableOverridesEditor from './ConfigVariableOverridesEditor';
import {
  type ConfigVariableSchema,
  type ConfigVariableValue,
  type ConfigVariableValues,
} from './types';
import styles from './ConfigVariablesEditor.module.css';

interface Props {
  agentId: string;
  templateName?: string | null;
  onMissingCountChange?: (count: number) => void;
  /** Aviso de error (el editor lo muestra con su propio aviso). */
  onError: (message: string) => void;
  /** Miembros: solo lectura. */
  readOnly?: boolean;
}

export default function ConfigVariablesEditor({
  agentId,
  templateName,
  onMissingCountChange,
  onError: toastError,
  readOnly,
}: Props) {
  const { t, language } = useTranslation();

  const [loading, setLoading] = useState(true);
  const [schema, setSchema] = useState<ConfigVariableSchema[]>([]);
  const [values, setValues] = useState<ConfigVariableValues>({});
  const [overrides, setOverrides] = useState<ConfigVariableSchema[]>([]);
  const [templateKeys, setTemplateKeys] = useState<string[]>([]);
  const [savingKeys, setSavingKeys] = useState<Set<string>>(new Set());
  const [savingOverrides, setSavingOverrides] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [advancedOpen, setAdvancedOpen] = useState(false);
  // Tracks the last server-confirmed values so onBlur can decide whether a
  // PATCH is necessary. We cannot compare against `values` because
  // handleChange updates it on every keystroke — the guard would always read
  // its own write and skip the PATCH.
  const lastSavedRef = useRef<ConfigVariableValues>({});

  const reportMissing = useCallback(
    (s: ConfigVariableSchema[], v: ConfigVariableValues) => {
      if (!onMissingCountChange) return;
      const n = s.filter(
        (entry) =>
          entry.required &&
          (v[entry.key] === undefined || v[entry.key] === null || v[entry.key] === ''),
      ).length;
      onMissingCountChange(n);
    },
    [onMissingCountChange],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.get<{
        schema: ConfigVariableSchema[];
        values: ConfigVariableValues;
        templateId: string | null;
      }>(`/api/agents/${agentId}/config-schema`);
      // To compute templateKeys (= keys defined only by the template), we need
      // to know which keys came from the override array. The agent endpoint
      // gives us the merged schema, but we also fetch the agent row to read
      // the raw overrides list.
      const agentResp = await api.get<{
        agent: { configVariablesSchemaOverrides?: ConfigVariableSchema[] };
      }>(`/api/agents/${agentId}`);
      const rawOverrides = Array.isArray(agentResp.agent.configVariablesSchemaOverrides)
        ? agentResp.agent.configVariablesSchemaOverrides
        : [];
      setOverrides(rawOverrides);
      const overrideKeys = new Set(rawOverrides.map((o) => o.key));
      setTemplateKeys(data.schema.filter((s) => !overrideKeys.has(s.key)).map((s) => s.key));
      setSchema(data.schema);
      setValues(data.values);
      lastSavedRef.current = data.values;
      reportMissing(data.schema, data.values);
    } catch (err) {
      toastError(err instanceof ApiError ? err.message : t('agentEditor.config.loadFailed'));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- t y onError cambian de identidad, no de sentido
  }, [agentId, reportMissing]);

  useEffect(() => {
    load();
  }, [load]);

  const handleChange = (key: string, value: ConfigVariableValue) => {
    setValues((prev) => {
      const next = { ...prev, [key]: value };
      reportMissing(schema, next);
      return next;
    });
    if (errors[key]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleCommit = async (key: string, value: ConfigVariableValue) => {
    // Compare against the last *server-confirmed* value, not against `values`.
    // `values` is mutated by handleChange on every keystroke, so reading from
    // it here would always see our own write and skip the PATCH.
    const lastSaved = lastSavedRef.current[key];
    const lastSavedNormalized =
      lastSaved === null || lastSaved === undefined ? '' : lastSaved;
    const valueNormalized = value === null || value === undefined ? '' : value;
    if (lastSavedNormalized === valueNormalized) return;
    setSavingKeys((s) => new Set(s).add(key));
    try {
      const resp = await api.patch<{ values: ConfigVariableValues }>(
        `/api/agents/${agentId}/config-values`,
        { values: { [key]: value } },
      );
      setValues(resp.values);
      lastSavedRef.current = resp.values;
      reportMissing(schema, resp.values);
      setErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    } catch (err) {
      if (err instanceof ApiError && err.details && err.details['errors']) {
        const e = err.details['errors'] as Record<string, string>;
        setErrors((prev) => ({ ...prev, ...e }));
      } else {
        toastError(err instanceof ApiError ? err.message : t('agentEditor.config.saveFailed'));
      }
    } finally {
      setSavingKeys((s) => {
        const next = new Set(s);
        next.delete(key);
        return next;
      });
    }
  };

  const handleSaveOverrides = async (next: ConfigVariableSchema[]) => {
    setSavingOverrides(true);
    try {
      const resp = await api.put<{
        overrides: ConfigVariableSchema[];
        schema: ConfigVariableSchema[];
        values: ConfigVariableValues;
      }>(`/api/agents/${agentId}/config-overrides`, { overrides: next });
      setOverrides(resp.overrides);
      setSchema(resp.schema);
      // Backend cleans orphan values when an override key is removed; sync the
      // local state + last-saved ref so the next onBlur compares against fresh
      // server truth instead of stale ghost values.
      setValues(resp.values);
      lastSavedRef.current = resp.values;
      const overrideKeys = new Set(resp.overrides.map((o) => o.key));
      setTemplateKeys(resp.schema.filter((s) => !overrideKeys.has(s.key)).map((s) => s.key));
      reportMissing(resp.schema, resp.values);
    } catch (err) {
      toastError(err instanceof ApiError ? err.message : t('agentEditor.config.saveFailed'));
    } finally {
      setSavingOverrides(false);
    }
  };

  if (loading) {
    return (
      <div className={form.spinnerRow}>
        <span className={form.spinner} role="status" aria-label={t('agentEditor.loading')} />
      </div>
    );
  }

  return (
    <div className={form.stack}>
      <section className={form.section}>
        <div className={form.sectionText}>
          <h2 className={form.sectionTitle}>{t('agents.configVariables.title')}</h2>
          <p className={form.sectionDesc}>{t('agents.configVariables.description')}</p>
          {templateName && (
            <p className={form.sectionDesc}>{t('agents.configVariables.poweredByTemplate', { name: templateName })}</p>
          )}
        </div>
        {schema.length === 0 ? (
          <div className={form.empty}>
            <p className={form.note}>{t('agentEditor.config.empty')}</p>
            <button
              type="button"
              className={styles.emptyAction}
              aria-controls="config-advanced"
              aria-expanded={advancedOpen}
              onClick={() => {
                setAdvancedOpen(true);
                // la sección se abre debajo: se lleva el foco a su título
                requestAnimationFrame(() => {
                  const el = document.getElementById('config-advanced-toggle');
                  el?.focus();
                  el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
                });
              }}
            >
              {readOnly ? t('agentEditor.config.emptyActionReadOnly') : t('agentEditor.config.emptyAction')}
            </button>
          </div>
        ) : (
          <div className={styles.fields}>
            {schema.map((variable) => (
              <ConfigVariableField
                key={variable.key}
                variable={variable}
                value={values[variable.key] ?? null}
                error={errors[variable.key] ? t(errors[variable.key]!) : null}
                language={language}
                saving={savingKeys.has(variable.key)}
                readOnly={readOnly}
                onChange={handleChange}
                onCommit={handleCommit}
              />
            ))}
          </div>
        )}
      </section>

      <section className={form.section}>
        <button
          type="button"
          id="config-advanced-toggle"
          className={styles.sectionToggle}
          onClick={() => setAdvancedOpen((v) => !v)}
          aria-expanded={advancedOpen}
          aria-controls="config-advanced"
        >
          {advancedOpen ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
          {t('agents.configVariables.advancedSection')}
        </button>
        {advancedOpen && (
          <div id="config-advanced" className={styles.advancedBody}>
            <p className={form.sectionDesc}>{t('agents.configVariables.advancedDescription')}</p>
            <ConfigVariableOverridesEditor
              overrides={overrides}
              templateKeys={templateKeys}
              saving={savingOverrides}
              readOnly={readOnly}
              onSave={handleSaveOverrides}
            />
          </div>
        )}
      </section>
    </div>
  );
}
