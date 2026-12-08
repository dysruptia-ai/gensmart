'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Play, Plus, X } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import TextButton from '../../TextButton/TextButton';
import InboxButton from '../../Inbox/InboxButton';
import ParamsTable from './ParamsTable';
import { clampTimeout, type AuthType, type FormError, type ToolForm } from './toolFormat';
import f from '../editorForm.module.css';
import styles from './Tools.module.css';

export interface CustomFunctionFieldsProps {
  agentId: string;
  form: ToolForm;
  set: (patch: Partial<ToolForm>) => void;
  errors: FormError[];
  /** Id de la herramienta guardada (la prueba usa lo guardado). */
  savedId: string | null;
  /** Hay cambios sin guardar: la prueba avisa que usa la versión guardada. */
  dirty: boolean;
  focusTest: boolean;
  notify: (text: string) => void;
}

interface TestResult {
  status: number;
  latencyMs: number;
  data: unknown;
}

const MAX_RESULT = 4000;

/** Función personalizada: nombre y URL van en el formulario; aquí parámetros, autenticación, avanzado y prueba. */
export default function CustomFunctionFields({ agentId, form, set, errors, savedId, dirty, focusTest, notify }: CustomFunctionFieldsProps) {
  const { t } = useTranslation();
  const tf = (key: string, values?: Record<string, string | number>) => t(`agentEditor.tools.cf.${key}`, values);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);
  const testRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (focusTest) {
      testRef.current?.scrollIntoView({ block: 'center' });
      testRef.current?.querySelector<HTMLElement>('input, button')?.focus();
    }
  }, [focusTest]);

  async function runTest() {
    if (!savedId) return;
    setRunning(true);
    setResult(null);
    try {
      setResult(await api.post<TestResult>(`/api/agents/${agentId}/tools/${savedId}/test`, { params: inputs }));
    } catch (err) {
      notify(err instanceof ApiError && err.status !== 0 ? err.message : tf('testFailed'));
    } finally {
      setRunning(false);
    }
  }

  const showBody = ['POST', 'PUT', 'PATCH'].includes(form.httpMethod);
  const secretLabel = form.authType === 'bearer' ? tf('token') : tf('key');
  const resultText = result ? JSON.stringify(result.data, null, 2) ?? '' : '';

  return (
    <>
      <ParamsTable label={tf('params')} rows={form.params} blank={{ name: '', type: 'string', required: false }} onChange={(params) => set({ params })} />

      <div className={`${f.row} ${styles.pair}`}>
        <label className={f.field}>
          <span className={f.label}>{tf('auth')}</span>
          <select className={f.select} value={form.authType} onChange={(e) => set({ authType: e.target.value as AuthType })}>
            <option value="none">{tf('authNone')}</option>
            <option value="bearer">{tf('authBearer')}</option>
            <option value="api_key_header">{tf('authHeader')}</option>
            <option value="api_key_query">{tf('authQuery')}</option>
          </select>
        </label>
        {form.authType === 'api_key_header' && (
          <label className={f.field}>
            <span className={f.label}>{tf('headerName')}</span>
            <input
              className={f.input}
              value={form.authHeaderName}
              placeholder="X-API-Key"
              aria-invalid={errors.includes('authHeaderName') || undefined}
              onChange={(e) => set({ authHeaderName: e.target.value })}
            />
            {errors.includes('authHeaderName') && <span className={f.error}>{tf('required')}</span>}
          </label>
        )}
        {form.authType === 'api_key_query' && (
          <label className={f.field}>
            <span className={f.label}>{tf('queryName')}</span>
            <input
              className={f.input}
              value={form.authQueryParam}
              placeholder="api_key"
              aria-invalid={errors.includes('authQueryParam') || undefined}
              onChange={(e) => set({ authQueryParam: e.target.value })}
            />
            {errors.includes('authQueryParam') && <span className={f.error}>{tf('required')}</span>}
          </label>
        )}
      </div>
      {form.authType !== 'none' && (
        <label className={f.field}>
          <span className={f.label}>{secretLabel}</span>
          <input
            className={f.input}
            type="password"
            autoComplete="off"
            value={form.authSecret}
            placeholder={form.authSecretStored ? tf('keepCurrent') : ''}
            aria-invalid={errors.includes('authSecret') || undefined}
            onChange={(e) => set({ authSecret: e.target.value })}
          />
          <span className={f.help}>{form.authSecretStored ? tf('secretKept') : tf('secretHint')}</span>
          {errors.includes('authSecret') && <span className={f.error}>{tf('required')}</span>}
        </label>
      )}

      <details className={styles.disclosure}>
        <summary>{tf('advanced')}</summary>
        <div className={styles.disclosureBody}>
          <div className={f.field}>
            <span className={f.label}>{tf('headers')}</span>
            {form.headers.map((h, i) => (
              <span key={i} className={styles.inlineRow}>
                <input
                  className={f.input}
                  value={h.key}
                  placeholder={tf('headerKey')}
                  aria-label={tf('headerKeyOf', { n: i + 1 })}
                  onChange={(e) => set({ headers: form.headers.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)) })}
                />
                <input
                  className={f.input}
                  value={h.value}
                  placeholder={tf('headerValue')}
                  aria-label={tf('headerValueOf', { n: i + 1 })}
                  onChange={(e) => set({ headers: form.headers.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })}
                />
                <button
                  type="button"
                  className={styles.iconBtn}
                  aria-label={tf('removeHeader', { name: h.key || String(i + 1) })}
                  onClick={() => set({ headers: form.headers.filter((_, j) => j !== i) })}
                >
                  <X size={15} aria-hidden="true" />
                </button>
              </span>
            ))}
            <TextButton className={styles.addLink} onClick={() => set({ headers: [...form.headers, { key: '', value: '' }] })}>
              <Plus size={13} aria-hidden="true" /> {tf('addHeader')}
            </TextButton>
          </div>
          {showBody && (
            <label className={f.field}>
              <span className={f.label}>{tf('body')}</span>
              <textarea
                className={`${f.textarea} ${f.mono}`}
                rows={5}
                value={form.bodyTemplate}
                placeholder={'{\n  "producto": "{{producto}}"\n}'}
                onChange={(e) => set({ bodyTemplate: e.target.value })}
              />
              <span className={f.help}>{tf('bodyHint')}</span>
            </label>
          )}
          <div className={`${f.row} ${styles.pair}`}>
            <label className={f.field}>
              <span className={f.label}>{tf('responsePath')}</span>
              <input className={`${f.input} ${f.mono}`} value={form.responsePath} placeholder="data.result" onChange={(e) => set({ responsePath: e.target.value })} />
            </label>
            <label className={f.field}>
              <span className={f.label}>{tf('responseFormat')}</span>
              <input className={f.input} value={form.responseFormat} placeholder="Stock: {{unidades}}" onChange={(e) => set({ responseFormat: e.target.value })} />
            </label>
          </div>
          <span className={f.help}>{tf('responseHint')}</span>
          <label className={f.field}>
            <span className={f.label}>{tf('timeout')}</span>
            <span className={f.inline}>
              <input
                className={f.input}
                type="number"
                min={1}
                max={30}
                value={form.timeoutSeconds}
                onChange={(e) => set({ timeoutSeconds: clampTimeout(Number(e.target.value)) })}
              />
              <span className={f.suffix}>{tf('seconds')}</span>
            </span>
          </label>
        </div>
      </details>

      <section className={styles.box} ref={testRef} aria-labelledby="cf-test-title">
        <div className={styles.boxHead}>
          <h3 id="cf-test-title" className={styles.boxTitle}>
            {tf('testTitle')}
          </h3>
          <InboxButton icon={Play} loading={running} disabled={!savedId} onClick={() => void runTest()}>
            {tf('test')}
          </InboxButton>
        </div>
        {!savedId ? (
          <p className={f.help}>{tf('saveFirst')}</p>
        ) : (
          <>
            {dirty && <p className={f.help}>{tf('testsSaved')}</p>}
            {form.params
              .filter((p) => p.name.trim())
              .map((p) => (
                <label key={p.name} className={f.field}>
                  <span className={f.label}>
                    {p.name}
                    {p.required ? ' *' : ''}
                  </span>
                  <input className={f.input} value={inputs[p.name] ?? ''} onChange={(e) => setInputs((prev) => ({ ...prev, [p.name]: e.target.value }))} />
                </label>
              ))}
          </>
        )}
        {result && (
          <div className={styles.result} role="status">
            <span className={`${styles.resultChip} ${result.status >= 200 && result.status < 300 ? styles.resultOk : styles.resultBad}`}>
              {tf('resultMeta', { status: result.status, ms: result.latencyMs })}
            </span>
            <pre className={styles.pre} tabIndex={0} aria-label={tf('resultBody')}>
              {resultText.length > MAX_RESULT ? `${resultText.slice(0, MAX_RESULT)}\n…` : resultText}
            </pre>
          </div>
        )}
      </section>
    </>
  );
}
