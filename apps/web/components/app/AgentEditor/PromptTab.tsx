'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Braces, GraduationCap, Sparkles, Wand2 } from 'lucide-react';
import { findUnknownPromptVariables, type ConfigVariableSchema } from '@gensmart/shared';
import { api } from '@/lib/api';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import { relativeTime } from '../Inbox/inboxFormat';
import { formatInt, modelLabel } from './editorFormat';
import { editSegment, hasMarkers, showTextSegment, splitPrompt } from './promptSegments';
import { configVariableItems, contactVariableItems, insertVariable, type ConfigVariableItem, type PromptCursor } from './promptVariables';
import PromptVariablesPanel from './PromptVariablesPanel';
import form from './editorForm.module.css';
import vars from './PromptVariablesPanel.module.css';
import styles from './PromptTab.module.css';

export interface PromptTabProps {
  value: string;
  onChange: (value: string) => void;
  model: string;
  savedAt: string | null;
  /** null = publicado sin historial de versiones: no se dice ni "publicado" ni "sin publicar". */
  published: boolean | null;
  now: number;
  readOnly: boolean;
  onGenerate: () => void;
  /** web-77: para el panel de variables (`{{config.*}}` del agente). */
  agentId: string;
  onOpenConfiguration: () => void;
}

/** Clave de cada cuadro de texto: el índice del segmento, o 'plain' sin marcas. */
type BoxKey = number | 'plain';

/** Pestaña Prompt (web-50, `Prompt.dc.html`): las instrucciones del agente. */
export default function PromptTab({
  value,
  onChange,
  model,
  savedAt,
  published,
  now,
  readOnly,
  onGenerate,
  agentId,
  onOpenConfiguration,
}: PromptTabProps) {
  const { t, language } = useTranslation();
  const ids = useId();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [config, setConfig] = useState<{ items: ConfigVariableItem[]; keys: string[] } | null>(null);
  const boxes = useRef(new Map<BoxKey, HTMLTextAreaElement>());
  const cursor = useRef<PromptCursor | null>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const pendingCaret = useRef<{ key: BoxKey; caret: number } | null>(null);

  // El esquema efectivo (plantilla + propias) y los valores; se vuelve a leer al entrar en la pestaña.
  useEffect(() => {
    let cancelled = false;
    api
      .get<{ schema: ConfigVariableSchema[]; values: Record<string, unknown> }>(`/api/agents/${agentId}/config-schema`)
      .then((d) => {
        if (cancelled) return;
        setConfig({ items: configVariableItems(d.schema, d.values ?? {}, language), keys: d.schema.map((x) => x.key) });
      })
      .catch(() => {
        if (!cancelled) setConfig({ items: [], keys: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, language]);

  // Después de insertar: el foco y el cursor vuelven al bloque, justo después de la variable.
  useEffect(() => {
    const p = pendingCaret.current;
    if (!p) return;
    pendingCaret.current = null;
    const el = boxes.current.get(p.key);
    if (!el) return;
    el.focus();
    el.setSelectionRange(p.caret, p.caret);
    cursor.current = { segment: p.key === 'plain' ? null : p.key, start: p.caret, end: p.caret };
  }, [value]);

  // Clic fuera cierra el panel
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const register = useCallback((key: BoxKey) => (el: HTMLTextAreaElement | null) => {
    if (el) boxes.current.set(key, el);
    else boxes.current.delete(key);
  }, []);

  const track = useCallback(
    (key: BoxKey) => (e: React.SyntheticEvent<HTMLTextAreaElement>) => {
      const el = e.currentTarget;
      cursor.current = { segment: key === 'plain' ? null : key, start: el.selectionStart, end: el.selectionEnd };
    },
    []
  );

  function focusEditor() {
    const c = cursor.current;
    const key: BoxKey | undefined = c ? (c.segment === null ? 'plain' : c.segment) : undefined;
    const el = (key !== undefined && boxes.current.get(key)) || boxes.current.values().next().value;
    el?.focus();
  }

  function closePanel() {
    setOpen(false);
    requestAnimationFrame(focusEditor);
  }

  function insert(token: string) {
    if (readOnly) return;
    const r = insertVariable(value, cursor.current, token);
    pendingCaret.current = { key: r.segment === null ? 'plain' : r.segment, caret: r.caret };
    setOpen(false);
    onChange(r.prompt);
  }

  function copy(token: string) {
    void navigator.clipboard?.writeText(token).then(
      () => {
        setCopied(token);
        window.setTimeout(() => setCopied((c) => (c === token ? null : c)), 2000);
      },
      () => undefined
    );
  }

  const unknown = findUnknownPromptVariables(value, config ? config.keys : null);
  const panelId = `${ids}-vars`;
  const boxProps = (key: BoxKey) => ({
    ref: register(key),
    onSelect: track(key),
    onKeyUp: track(key),
    onClick: track(key),
    onFocus: track(key),
  });

  return (
    <div className={styles.wrap}>
      <div className={form.sectionHead}>
        <span className={form.sectionText}>
          <h2 className={form.sectionTitle} id={`${ids}-t`}>
            {t('agentEditor.prompt.title')}
          </h2>
          <p className={form.sectionDesc} id={`${ids}-d`}>
            {t('agentEditor.prompt.description')}
          </p>
        </span>
        <div className={vars.anchor} ref={anchorRef}>
          <InboxButton
            icon={Braces}
            variant="ghost"
            onClick={() => (open ? closePanel() : setOpen(true))}
            aria-expanded={open}
            aria-controls={open ? panelId : undefined}
            aria-haspopup="dialog"
          >
            {t('agentEditor.prompt.vars.button')}
          </InboxButton>
          {open && (
            <PromptVariablesPanel
              id={panelId}
              t={t}
              contact={contactVariableItems(language)}
              config={config ? config.items : null}
              readOnly={readOnly}
              copied={copied}
              onInsert={insert}
              onCopy={copy}
              onClose={closePanel}
              onOpenConfiguration={() => {
                setOpen(false);
                onOpenConfiguration();
              }}
            />
          )}
        </div>
        {!readOnly && (
          <InboxButton icon={Sparkles} onClick={onGenerate}>
            {t('agentEditor.prompt.generate')}
          </InboxButton>
        )}
      </div>
      {hasMarkers(value) ? (
        <SegmentedPrompt
          value={value}
          onChange={onChange}
          readOnly={readOnly}
          labelledBy={`${ids}-t`}
          describedBy={`${ids}-d ${ids}-m`}
          boxProps={boxProps}
        />
      ) : (
        <textarea
          className={`${form.textarea} ${styles.textarea}`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={t('agentEditor.prompt.placeholder')}
          spellCheck={false}
          readOnly={readOnly}
          aria-labelledby={`${ids}-t`}
          aria-describedby={`${ids}-d ${ids}-m`}
          {...boxProps('plain')}
        />
      )}
      {unknown.length > 0 && (
        <ul className={vars.warn} aria-live="polite">
          {unknown.map((u) => (
            <li key={u}>
              <AlertTriangle size={14} aria-hidden="true" />
              <span>
                {t('agentEditor.prompt.vars.unknown')} <code>{u}</code>
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className={styles.meta} id={`${ids}-m`}>
        <span>{t('agentEditor.prompt.characters', { count: value.length, formatted: formatInt(value.length, language) })}</span>
        <span>{t('agentEditor.prompt.model', { model: modelLabel(model) })}</span>
        <span className={styles.grow} />
        {savedAt && (
          <span>
            {t('agentEditor.prompt.saved', { when: relativeTime(savedAt, language, now) })}
            {published !== null && ` · ${published ? t('agentEditor.prompt.published') : t('agentEditor.prompt.unpublished')}`}
          </span>
        )}
      </div>
    </div>
  );
}

interface SegmentedPromptProps {
  value: string;
  onChange: (value: string) => void;
  readOnly: boolean;
  labelledBy: string;
  describedBy: string;
  boxProps: (key: number) => React.TextareaHTMLAttributes<HTMLTextAreaElement> & { ref: (el: HTMLTextAreaElement | null) => void };
}

/**
 * web-76: el prompt con secciones del asistente o de Entrenamiento. Las marcas técnicas no se ven ni se
 * editan: cada sección lleva una etiqueta y su texto va en su propio cuadro. Al escribir se vuelve a unir
 * el prompt completo, con las marcas intactas.
 */
function SegmentedPrompt({ value, onChange, readOnly, labelledBy, describedBy, boxProps }: SegmentedPromptProps) {
  const { t } = useTranslation();
  const segments = splitPrompt(value);
  return (
    <div className={styles.segments} role="group" aria-labelledby={labelledBy} aria-describedby={describedBy}>
      {segments.map((seg, i) => {
        if (seg.kind === 'marker') {
          if (seg.edge === 'close') return <hr key={i} className={styles.sectionEnd} />;
          const Icon = seg.section === 'wizard' ? Wand2 : GraduationCap;
          return (
            <span key={i} className={styles.sectionLabel}>
              <Icon size={14} aria-hidden="true" />
              {t(`agentEditor.prompt.section.${seg.section}`)}
            </span>
          );
        }
        if (!showTextSegment(segments, i)) return null;
        const lines = seg.text.split('\n').length;
        return (
          <textarea
            key={i}
            className={`${form.textarea} ${styles.segment}`}
            value={seg.text}
            rows={Math.max(3, Math.min(lines + 1, 24))}
            onChange={(e) => onChange(editSegment(segments, i, e.target.value))}
            spellCheck={false}
            readOnly={readOnly}
            aria-label={seg.section ? t(`agentEditor.prompt.section.${seg.section}`) : t('agentEditor.prompt.title')}
            {...boxProps(i)}
          />
        );
      })}
    </div>
  );
}
